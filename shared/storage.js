import {
  DEFAULT_SETTINGS,
  DEFAULT_STATE,
  MAX_ACTION_LOG_ITEMS,
  NUDGE_STYLES,
  STORAGE_KEYS
} from "./constants.js";

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function normalizeSavedTab(savedTab) {
  const id =
    savedTab.id ||
    (crypto.randomUUID
      ? crypto.randomUUID()
      : `${savedTab.savedAt || Date.now()}-${Math.random().toString(16).slice(2)}`);

  return {
    id,
    url: savedTab.url || "",
    title: savedTab.title || savedTab.url || "Untitled tab",
    savedAt: Number(savedTab.savedAt) || Date.now(),
    sourceDomain: savedTab.sourceDomain || ""
  };
}

export function sanitizeSettings(rawSettings) {
  const threshold = Number.parseInt(rawSettings.threshold, 10);
  const snoozeMinutes = Number.parseInt(rawSettings.snoozeMinutes, 10);
  const savedReminderDays = Number.parseInt(rawSettings.savedReminderDays, 10);
  const style = String(rawSettings.nudgeStyle || DEFAULT_SETTINGS.nudgeStyle);

  return {
    threshold: Number.isFinite(threshold) ? clamp(threshold, 5, 50) : DEFAULT_SETTINGS.threshold,
    nudgeStyle: Object.values(NUDGE_STYLES).includes(style) ? style : DEFAULT_SETTINGS.nudgeStyle,
    snoozeMinutes: Number.isFinite(snoozeMinutes)
      ? clamp(snoozeMinutes, 5, 24 * 12)
      : DEFAULT_SETTINGS.snoozeMinutes,
    savedReminderEnabled: Boolean(rawSettings.savedReminderEnabled),
    savedReminderDays: Number.isFinite(savedReminderDays)
      ? clamp(savedReminderDays, 1, 30)
      : DEFAULT_SETTINGS.savedReminderDays
  };
}

export async function ensureStorageDefaults() {
  const snapshot = await chrome.storage.local.get([
    STORAGE_KEYS.settings,
    STORAGE_KEYS.state,
    STORAGE_KEYS.savedTabs,
    STORAGE_KEYS.tabMeta,
    STORAGE_KEYS.actionLog
  ]);

  const next = {};
  if (!snapshot[STORAGE_KEYS.settings]) {
    next[STORAGE_KEYS.settings] = DEFAULT_SETTINGS;
  }
  if (!snapshot[STORAGE_KEYS.state]) {
    next[STORAGE_KEYS.state] = DEFAULT_STATE;
  }
  if (!Array.isArray(snapshot[STORAGE_KEYS.savedTabs])) {
    next[STORAGE_KEYS.savedTabs] = [];
  }
  if (!snapshot[STORAGE_KEYS.tabMeta] || typeof snapshot[STORAGE_KEYS.tabMeta] !== "object") {
    next[STORAGE_KEYS.tabMeta] = {};
  }
  if (!Array.isArray(snapshot[STORAGE_KEYS.actionLog])) {
    next[STORAGE_KEYS.actionLog] = [];
  }

  if (Object.keys(next).length > 0) {
    await chrome.storage.local.set(next);
  }
}

export async function getSettings() {
  const data = await chrome.storage.local.get({
    [STORAGE_KEYS.settings]: DEFAULT_SETTINGS
  });
  return sanitizeSettings({ ...DEFAULT_SETTINGS, ...data[STORAGE_KEYS.settings] });
}

export async function updateSettings(partialSettings) {
  const current = await getSettings();
  const next = sanitizeSettings({ ...current, ...partialSettings });
  await chrome.storage.local.set({ [STORAGE_KEYS.settings]: next });
  return next;
}

export async function getState() {
  const data = await chrome.storage.local.get({
    [STORAGE_KEYS.state]: DEFAULT_STATE
  });
  return { ...DEFAULT_STATE, ...data[STORAGE_KEYS.state] };
}

export async function updateState(partialState) {
  const current = await getState();
  const next = { ...current, ...partialState };
  await chrome.storage.local.set({ [STORAGE_KEYS.state]: next });
  return next;
}

export async function getSavedTabs() {
  const data = await chrome.storage.local.get({
    [STORAGE_KEYS.savedTabs]: []
  });
  if (!Array.isArray(data[STORAGE_KEYS.savedTabs])) {
    return [];
  }
  return data[STORAGE_KEYS.savedTabs].map(normalizeSavedTab);
}

export async function setSavedTabs(savedTabs) {
  const normalized = Array.isArray(savedTabs) ? savedTabs.map(normalizeSavedTab) : [];
  await chrome.storage.local.set({ [STORAGE_KEYS.savedTabs]: normalized });
  return normalized;
}

export async function getTabMeta() {
  const data = await chrome.storage.local.get({
    [STORAGE_KEYS.tabMeta]: {}
  });
  const rawMeta = data[STORAGE_KEYS.tabMeta];
  return rawMeta && typeof rawMeta === "object" ? rawMeta : {};
}

export async function setTabMeta(tabMeta) {
  const safe = tabMeta && typeof tabMeta === "object" ? tabMeta : {};
  await chrome.storage.local.set({ [STORAGE_KEYS.tabMeta]: safe });
  return safe;
}

export async function upsertTabMeta(tabId, patch) {
  const current = await getTabMeta();
  const key = String(tabId);
  current[key] = { ...(current[key] || {}), ...patch };
  await setTabMeta(current);
  return current[key];
}

export async function removeTabMeta(tabId) {
  const current = await getTabMeta();
  delete current[String(tabId)];
  await setTabMeta(current);
}

export async function getActionLog() {
  const data = await chrome.storage.local.get({
    [STORAGE_KEYS.actionLog]: []
  });
  if (!Array.isArray(data[STORAGE_KEYS.actionLog])) {
    return [];
  }
  return data[STORAGE_KEYS.actionLog];
}

export async function pushActionLog(entry) {
  const current = await getActionLog();
  const next = [entry, ...current].slice(0, MAX_ACTION_LOG_ITEMS);
  await chrome.storage.local.set({ [STORAGE_KEYS.actionLog]: next });
  return next;
}
