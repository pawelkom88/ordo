import {
  ALARM_NAMES,
  DEFAULT_SETTINGS,
  FOCUSED_DELAY_MS,
  MESSAGE_TYPES,
  NOTIFICATION_IDS,
  NUDGE_STYLES,
  REVIEW_ACTIONS
} from "./shared/constants.js";
import {
  ensureStorageDefaults,
  getSavedTabs,
  getSettings,
  getState,
  getTabMeta,
  pushActionLog,
  removeTabMeta,
  setSavedTabs,
  updateSettings,
  updateState,
  upsertTabMeta
} from "./shared/storage.js";
import { getDomain } from "./shared/time.js";

const reviewSessions = new Map();
const createdAtByTabId = new Map();
let _breachEvalLock = Promise.resolve();

chrome.runtime.onInstalled.addListener(async () => {
  await boot();
  console.log("ORDO installed");
});

chrome.runtime.onStartup.addListener(async () => {
  await boot();
});

chrome.tabs.onCreated.addListener(async (tab) => {
  if (typeof tab.id === "number" && !tab.incognito) {
    const now = Date.now();
    createdAtByTabId.set(tab.id, now);
    await upsertTabMeta(tab.id, { createdAt: now, lastActivatedAt: now });
  }
  await evaluateTabBreach({ source: "tabCreated" });
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  createdAtByTabId.delete(tabId);
  await removeTabMeta(tabId);
  await evaluateTabBreach({ source: "tabRemoved" });
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  await upsertTabMeta(tabId, { lastActivatedAt: Date.now() });
  const settings = await getSettings();
  const state = await getState();
  if (settings.nudgeStyle === NUDGE_STYLES.FOCUSED && state.breachActive && state.snoozedUntil <= Date.now()) {
    scheduleFocusedDelay();
  }
});

chrome.tabs.onUpdated.addListener(async (_tabId, changeInfo, tab) => {
  if (tab.incognito) {
    return;
  }

  // Critical for placeholder-tab logic: empty/new tabs become "real" only after URL changes.
  if (typeof changeInfo.url === "string") {
    await evaluateTabBreach({ source: "tabUpdated" });
  }
});

chrome.notifications.onButtonClicked.addListener(async (notificationId, buttonIndex) => {
  if (notificationId === NOTIFICATION_IDS.BREACH) {
    if (buttonIndex === 0) {
      await startReviewFlow();
      return;
    }
    if (buttonIndex === 1) {
      const settings = await getSettings();
      await snoozeFor(settings.snoozeMinutes);
    }
    return;
  }

  if (notificationId === NOTIFICATION_IDS.SAVED_REMINDER) {
    if (buttonIndex === 0) {
      await openSavedPage();
      return;
    }
    if (buttonIndex === 1) {
      await openSavedBatch(1, true);
    }
  }
});

chrome.notifications.onClicked.addListener(async (notificationId) => {
  if (notificationId === NOTIFICATION_IDS.BREACH) {
    await startReviewFlow();
  }
  if (notificationId === NOTIFICATION_IDS.SAVED_REMINDER) {
    await openSavedPage();
  }
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_NAMES.SNOOZE_END) {
    await updateState({ snoozedUntil: 0 });
    await evaluateTabBreach({ source: "snoozeEnd" });
    return;
  }

  if (alarm.name === ALARM_NAMES.FOCUSED_DELAY) {
    await evaluateTabBreach({ source: "focusedDelay" });
    return;
  }

  if (alarm.name === ALARM_NAMES.SAVED_REMINDER) {
    await maybeSendSavedReminder();
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  handleMessage(message)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((error) => {
      console.error("Message handling failed", error);
      sendResponse({ ok: false, error: error?.message || "Unknown service worker error" });
    });

  return true;
});

async function boot() {
  await ensureStorageDefaults();
  await seedTabMeta();
  await reconcileSavedReminderAlarm();
  await evaluateTabBreach({ source: "boot" });
}

async function seedTabMeta() {
  const tabs = await chrome.tabs.query({});
  const now = Date.now();
  const updates = [];

  for (const tab of tabs) {
    if (typeof tab.id !== "number" || tab.incognito) {
      continue;
    }

    if (!createdAtByTabId.has(tab.id)) {
      createdAtByTabId.set(tab.id, now);
      updates.push(upsertTabMeta(tab.id, { createdAt: now, lastActivatedAt: now }));
    }
  }

  await Promise.all(updates);
}

async function handleMessage(message) {
  const type = message?.type;
  const payload = message?.payload || {};

  switch (type) {
    case MESSAGE_TYPES.GET_STATUS:
      return getStatus();
    case MESSAGE_TYPES.UPDATE_SETTINGS:
      return applySettingsUpdate(payload);
    case MESSAGE_TYPES.START_REVIEW:
      return createReviewSession(payload.openWindow !== false);
    case MESSAGE_TYPES.OPEN_SAVED:
      return openSavedPage();
    case MESSAGE_TYPES.SNOOZE:
      return snoozeFor(payload.minutes);
    case MESSAGE_TYPES.GET_REVIEW_ITEM:
      if (Number.isInteger(payload.targetIndex)) {
        return getReviewItemAtIndex(payload.sessionId, payload.targetIndex);
      }
      if (payload.direction) {
        return navigateReview(payload.sessionId, payload.direction);
      }
      return getCurrentReviewItem(payload.sessionId);
    case MESSAGE_TYPES.REVIEW_NAVIGATE:
    case "REVIEW_NAVIGATE":
      if (Number.isInteger(payload.targetIndex)) {
        return getReviewItemAtIndex(payload.sessionId, payload.targetIndex);
      }
      if (payload.direction) {
        return navigateReview(payload.sessionId, payload.direction);
      }
      return getCurrentReviewItem(payload.sessionId);
    case MESSAGE_TYPES.REVIEW_ACTION:
      return applyReviewAction(payload.sessionId, payload.action);
    case MESSAGE_TYPES.GET_SAVED_TABS:
      return { savedTabs: await getSavedTabs() };
    case MESSAGE_TYPES.REMOVE_SAVED_TAB:
      return removeSavedTab(payload.id);
    case MESSAGE_TYPES.CLEAR_SAVED_TABS:
      return clearSavedTabs();
    case MESSAGE_TYPES.OPEN_SAVED_TAB:
      return openSavedTab(payload.id, Boolean(payload.remove));
    case MESSAGE_TYPES.OPEN_SAVED_BATCH:
      return openSavedBatch(payload.count, Boolean(payload.remove));
    default:
      throw new Error(`Unknown message type: ${String(type)}`);
  }
}

async function getStatus() {
  const [settings, state, savedTabs, openTabs] = await Promise.all([
    getSettings(),
    getState(),
    getSavedTabs(),
    countNormalTabs()
  ]);

  return {
    settings,
    state,
    savedCount: savedTabs.length,
    openTabs,
    isBreached: openTabs > settings.threshold
  };
}

async function applySettingsUpdate(partialSettings) {
  const nextSettings = await updateSettings(partialSettings);
  await reconcileSavedReminderAlarm();
  await evaluateTabBreach({ source: "settingsUpdated" });

  return {
    settings: nextSettings
  };
}

async function countNormalTabs() {
  const tabs = await chrome.tabs.query({});
  return tabs.filter((tab) => !tab.incognito && hasManageableUrl(tab.url)).length;
}

function evaluateTabBreach(opts) {
  // Serialize all calls so concurrent events (onCreated + onUpdated firing
  // at the same time) don't both read stale state and double-notify.
  _breachEvalLock = _breachEvalLock
    .catch(() => { })
    .then(() => _doEvaluateTabBreach(opts));
  return _breachEvalLock;
}

async function _doEvaluateTabBreach({ source } = {}) {
  const [settings, state] = await Promise.all([getSettings(), getState()]);
  const openTabs = await countNormalTabs();
  const breached = openTabs > settings.threshold;
  const now = Date.now();

  console.log(`[ORDO] evaluateTabBreach source=${source} openTabs=${openTabs} threshold=${settings.threshold} breached=${breached} breachActive=${state.breachActive} snoozedUntil=${state.snoozedUntil} nudgeStyle=${settings.nudgeStyle}`);

  if (!breached) {
    if (state.breachActive) {
      await updateState({ breachActive: false, lastNotifiedTabCount: 0, snoozedUntil: 0 });
    }
    await chrome.alarms.clear(ALARM_NAMES.FOCUSED_DELAY);
    await chrome.alarms.clear(ALARM_NAMES.SNOOZE_END);
    await clearBadge();
    await setActionIcon(false);
    return;
  }

  await setActionIcon(true);

  if (settings.nudgeStyle === NUDGE_STYLES.QUIET) {
    await setQuietBadge(openTabs, settings.threshold);
  } else {
    await clearBadge();
  }

  const snoozed = state.snoozedUntil > now;
  if (snoozed) {
    console.log(`[ORDO] Snoozed until ${new Date(state.snoozedUntil).toISOString()}, skipping notification`);
    if (!state.breachActive) {
      await updateState({ breachActive: true });
    }
    return;
  }

  const startedNewBreach = !state.breachActive;
  console.log(`[ORDO] startedNewBreach=${startedNewBreach} lastBreachNotifiedAt=${state.lastBreachNotifiedAt}`);
  if (startedNewBreach) {
    await updateState({ breachActive: true });
  }

  if (settings.nudgeStyle === NUDGE_STYLES.QUIET) {
    return;
  }

  if (settings.nudgeStyle === NUDGE_STYLES.FOCUSED) {
    if (source === "focusedDelay" || source === "snoozeEnd") {
      await sendBreachNotification(openTabs, settings.threshold);
      await updateState({ lastBreachNotifiedAt: now });
      await chrome.alarms.create(ALARM_NAMES.SNOOZE_END, { delayInMinutes: settings.snoozeMinutes });
      return;
    }

    scheduleFocusedDelay();
    return;
  }

  // Standard style: notify once per snooze interval. Use a time-based cooldown
  // (lastBreachNotifiedAt + snoozeMinutes) instead of breachActive so that
  // oscillating around the threshold (close one tab, open another) doesn't
  // trigger repeated notifications.
  const cooldownMs = settings.snoozeMinutes * 60_000;
  const cooldownExpired = (now - (state.lastBreachNotifiedAt || 0)) >= cooldownMs;
  const shouldNotify = source === "snoozeEnd" || cooldownExpired;

  console.log(`[ORDO] cooldownExpired=${cooldownExpired} (${Math.round((now - (state.lastBreachNotifiedAt || 0)) / 1000)}s since last notification, cooldown=${settings.snoozeMinutes}min) shouldNotify=${shouldNotify}`);

  if (shouldNotify) {
    console.log(`[ORDO] Sending breach notification (source=${source})`);
    await sendBreachNotification(openTabs, settings.threshold);
    await updateState({ lastBreachNotifiedAt: now, lastNotifiedTabCount: openTabs });
    await chrome.alarms.create(ALARM_NAMES.SNOOZE_END, { delayInMinutes: settings.snoozeMinutes });
  } else {
    // Make sure the recurring alarm exists (may have been lost on SW restart).
    const existing = await chrome.alarms.get(ALARM_NAMES.SNOOZE_END);
    if (!existing) {
      const remainingMs = cooldownMs - (now - (state.lastBreachNotifiedAt || 0));
      const remainingMin = Math.max(1, Math.ceil(remainingMs / 60_000));
      console.log(`[ORDO] Re-scheduling reminder alarm in ${remainingMin} min`);
      await chrome.alarms.create(ALARM_NAMES.SNOOZE_END, { delayInMinutes: remainingMin });
    }
    console.log(`[ORDO] Skipping notification: cooldown active`);
  }
}

async function setQuietBadge(openTabs, threshold) {
  await chrome.action.setBadgeText({ text: String(openTabs) });
  await chrome.action.setBadgeBackgroundColor({ color: "#5f6368" });
  await chrome.action.setTitle({ title: `Tabs open: ${openTabs} (limit ${threshold})` });
}

async function clearBadge() {
  await chrome.action.setBadgeText({ text: "" });
}

function scheduleFocusedDelay() {
  chrome.alarms.create(ALARM_NAMES.FOCUSED_DELAY, { when: Date.now() + FOCUSED_DELAY_MS });
}

async function sendBreachNotification(openTabs, threshold) {
  console.log(`[ORDO] sendBreachNotification called: ${openTabs} tabs, limit ${threshold}`);
  try {
    await chrome.notifications.clear(NOTIFICATION_IDS.BREACH);
    const notifId = await chrome.notifications.create(NOTIFICATION_IDS.BREACH, {
      type: "basic",
      iconUrl: "assets/icons/icon-128.png",
      title: "Tab limit reached",
      message: `You have ${openTabs} tabs open (limit ${threshold}). Want to decide what stays?`,
      buttons: [{ title: "Decide now" }, { title: "Later" }],
      requireInteraction: true,
      priority: 2
    });
    console.log(`[ORDO] Notification created with id: ${notifId}`);
  } catch (err) {
    console.error("[ORDO] Failed to create breach notification:", err);
  }
}

async function snoozeFor(requestedMinutes) {
  const settings = await getSettings();
  const minutes = Number.isFinite(Number(requestedMinutes))
    ? Number(requestedMinutes)
    : settings.snoozeMinutes;
  const snoozedUntil = Date.now() + minutes * 60_000;

  await updateState({ snoozedUntil });
  await chrome.alarms.create(ALARM_NAMES.SNOOZE_END, { when: snoozedUntil });
  await chrome.alarms.clear(ALARM_NAMES.FOCUSED_DELAY);
  await chrome.notifications.clear(NOTIFICATION_IDS.BREACH);

  return { snoozedUntil };
}

async function createReviewSession(openWindow) {
  const tabs = await chrome.tabs.query({});
  const tabMeta = await getTabMeta();
  const candidates = tabs
    .filter(isReviewCandidate)
    .map((tab) => {
      const createdAt =
        createdAtByTabId.get(tab.id) ||
        tabMeta[String(tab.id)]?.createdAt ||
        Date.now();

      return {
        tabId: tab.id,
        title: tab.title || tab.url || "Untitled tab",
        url: tab.url || "",
        sourceDomain: getDomain(tab.url || ""),
        createdAt
      };
    })
    .sort((a, b) => a.createdAt - b.createdAt);

  const sessionId = crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

  reviewSessions.set(sessionId, {
    queue: candidates,
    index: 0,
    counts: { kept: 0, saved: 0, closed: 0 }
  });

  if (openWindow) {
    await openReviewWindow(sessionId);
  }

  return {
    sessionId,
    queueLength: candidates.length
  };
}

function isReviewCandidate(tab) {
  if (typeof tab.id !== "number") {
    return false;
  }
  if (tab.incognito || tab.pinned) {
    return false;
  }
  if (typeof tab.url !== "string") {
    return false;
  }
  if (!hasManageableUrl(tab.url)) {
    return false;
  }
  return true;
}

function hasManageableUrl(url) {
  if (typeof url !== "string" || url.trim().length === 0) {
    return false;
  }

  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch (_error) {
    return false;
  }
}

async function openReviewWindow(sessionId) {
  await chrome.windows.create({
    url: chrome.runtime.getURL(`review.html?sessionId=${encodeURIComponent(sessionId)}`),
    type: "popup",
    width: 440,
    height: 680,
    focused: true
  });
}

async function getCurrentReviewItem(sessionId) {
  const session = reviewSessions.get(sessionId);
  if (!session) {
    return {
      done: true,
      total: 0,
      counts: { kept: 0, saved: 0, closed: 0 }
    };
  }

  while (session.index < session.queue.length) {
    const item = session.queue[session.index];
    const tab = await getTabSafely(item.tabId);

    if (!tab) {
      session.index += 1;
      continue;
    }

    const currentItem = {
      ...item,
      title: tab.title || item.title,
      url: tab.url || item.url,
      sourceDomain: getDomain(tab.url || item.url),
      createdAt: createdAtByTabId.get(item.tabId) || item.createdAt
    };
    session.queue[session.index] = currentItem;

    return {
      done: false,
      item: currentItem,
      index: session.index + 1,
      total: session.queue.length,
      counts: session.counts
    };
  }

  return {
    done: true,
    total: session.queue.length,
    counts: session.counts
  };
}

async function navigateReview(sessionId, direction) {
  const session = reviewSessions.get(sessionId);
  if (!session) {
    return {
      done: true,
      total: 0,
      counts: { kept: 0, saved: 0, closed: 0 }
    };
  }

  if (direction === "previous") {
    session.index = Math.max(0, session.index - 1);
  } else if (direction === "next") {
    session.index = Math.min(session.queue.length, session.index + 1);
  } else {
    throw new Error(`Unknown review navigation direction: ${String(direction)}`);
  }

  return getCurrentReviewItem(sessionId);
}

async function getReviewItemAtIndex(sessionId, targetIndex) {
  const session = reviewSessions.get(sessionId);
  if (!session) {
    return {
      done: true,
      total: 0,
      counts: { kept: 0, saved: 0, closed: 0 }
    };
  }

  const boundedIndex = Math.min(
    Math.max(0, Number(targetIndex)),
    session.queue.length
  );
  session.index = boundedIndex;
  return getCurrentReviewItem(sessionId);
}

async function applyReviewAction(sessionId, action) {
  const session = reviewSessions.get(sessionId);
  if (!session) {
    return getCurrentReviewItem(sessionId);
  }

  const current = await getCurrentReviewItem(sessionId);
  if (current.done) {
    return current;
  }

  const item = current.item;
  if (action === REVIEW_ACTIONS.KEEP) {
    session.counts.kept += 1;
    session.index += 1;
    return getCurrentReviewItem(sessionId);
  }

  if (action === REVIEW_ACTIONS.SAVE) {
    await saveTabAndClose(item);
    session.counts.saved += 1;
    session.index += 1;
    await evaluateTabBreach({ source: "reviewAction" });
    return getCurrentReviewItem(sessionId);
  }

  if (action === REVIEW_ACTIONS.CLOSE) {
    await closeTabAndLog(item);
    session.counts.closed += 1;
    session.index += 1;
    await evaluateTabBreach({ source: "reviewAction" });
    return getCurrentReviewItem(sessionId);
  }

  throw new Error(`Unknown review action: ${String(action)}`);
}

async function saveTabAndClose(item) {
  const savedTabs = await getSavedTabs();
  const nextSaved = [
    {
      id: crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      url: item.url,
      title: item.title,
      savedAt: Date.now(),
      sourceDomain: item.sourceDomain || getDomain(item.url)
    },
    ...savedTabs
  ];

  await setSavedTabs(nextSaved);
  await reconcileSavedReminderAlarm();
  await closeTab(item.tabId);
  await pushActionLog({
    type: "save",
    url: item.url,
    title: item.title,
    at: Date.now()
  });
}

async function closeTabAndLog(item) {
  await closeTab(item.tabId);
  await pushActionLog({
    type: "close",
    url: item.url,
    title: item.title,
    at: Date.now()
  });
}

async function closeTab(tabId) {
  try {
    await chrome.tabs.remove(tabId);
    createdAtByTabId.delete(tabId);
    await removeTabMeta(tabId);
  } catch (_error) {
    // Tab may be gone already; ignore.
  }
}

async function getTabSafely(tabId) {
  try {
    return await chrome.tabs.get(tabId);
  } catch (_error) {
    return null;
  }
}

async function startReviewFlow() {
  await createReviewSession(true);
  await chrome.notifications.clear(NOTIFICATION_IDS.BREACH);
}

async function openSavedPage() {
  await chrome.tabs.create({ url: chrome.runtime.getURL("saved.html") });
  return { opened: true };
}

async function removeSavedTab(savedTabId) {
  const savedTabs = await getSavedTabs();
  const nextSaved = savedTabs.filter((tab) => tab.id !== savedTabId);
  await setSavedTabs(nextSaved);
  await reconcileSavedReminderAlarm();
  return { savedTabs: nextSaved };
}

async function clearSavedTabs() {
  await setSavedTabs([]);
  await reconcileSavedReminderAlarm();
  return { savedTabs: [] };
}

async function openSavedTab(savedTabId, remove) {
  const savedTabs = await getSavedTabs();
  const target = savedTabs.find((tab) => tab.id === savedTabId);

  if (!target) {
    return { opened: false };
  }

  await chrome.tabs.create({ url: target.url });
  if (remove) {
    const nextSaved = savedTabs.filter((tab) => tab.id !== savedTabId);
    await setSavedTabs(nextSaved);
    await reconcileSavedReminderAlarm();
  }

  return { opened: true };
}

async function openSavedBatch(rawCount, remove) {
  const count = Math.max(1, Number.parseInt(rawCount, 10) || 1);
  const savedTabs = await getSavedTabs();
  const targets = savedTabs.slice(0, count);

  for (const item of targets) {
    await chrome.tabs.create({ url: item.url });
  }

  if (remove && targets.length > 0) {
    const usedIds = new Set(targets.map((tab) => tab.id));
    const remaining = savedTabs.filter((tab) => !usedIds.has(tab.id));
    await setSavedTabs(remaining);
    await reconcileSavedReminderAlarm();
  }

  return { openedCount: targets.length };
}

async function reconcileSavedReminderAlarm() {
  const [settings, savedTabs] = await Promise.all([getSettings(), getSavedTabs()]);
  const shouldRun = settings.savedReminderEnabled && savedTabs.length > 0;

  if (!shouldRun) {
    await chrome.alarms.clear(ALARM_NAMES.SAVED_REMINDER);
    return;
  }

  const periodInMinutes = Math.max(
    60,
    Math.round(settings.savedReminderDays * 24 * 60)
  );

  await chrome.alarms.create(ALARM_NAMES.SAVED_REMINDER, {
    periodInMinutes
  });
}

async function maybeSendSavedReminder() {
  const [settings, savedTabs] = await Promise.all([getSettings(), getSavedTabs()]);

  if (!settings.savedReminderEnabled || savedTabs.length === 0) {
    return;
  }

  await chrome.notifications.clear(NOTIFICATION_IDS.SAVED_REMINDER);
  await chrome.notifications.create(NOTIFICATION_IDS.SAVED_REMINDER, {
    type: "basic",
    iconUrl: "assets/icons/icon-128.png",
    title: "Saved tabs",
    message: `You have ${savedTabs.length} saved tabs waiting. Dismiss to skip for now.`,
    buttons: [{ title: "Open list" }, { title: "Open one" }],
    priority: 0
  });
}

async function setActionIcon(isActive) {
  const path = isActive
    ? {
      "16": "assets/icons/icon-active-16.png",
      "32": "assets/icons/icon-active-32.png"
    }
    : {
      "16": "assets/icons/icon-16.png",
      "32": "assets/icons/icon-32.png"
    };

  await chrome.action.setIcon({ path });
}
