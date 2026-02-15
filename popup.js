import { DEFAULT_SETTINGS, MESSAGE_TYPES, NUDGE_STYLES } from "./shared/constants.js";

const elements = {
  threshold: document.getElementById("threshold"),
  thresholdValue: document.getElementById("threshold-value"),
  snoozeMinutes: document.getElementById("snooze-minutes"),
  savedReminderEnabled: document.getElementById("saved-reminder-enabled"),
  savedReminderDays: document.getElementById("saved-reminder-days"),
  statusLine: document.getElementById("status-line"),
  startReview: document.getElementById("start-review"),
  openSaved: document.getElementById("open-saved"),
  done: document.getElementById("done")
};

let saveTimer = null;

void init();

async function init() {
  const status = await sendMessage(MESSAGE_TYPES.GET_STATUS);
  applySettingsToUI(status.settings || DEFAULT_SETTINGS);
  updateStatusLine(status);
  updateSavedLink(status.savedCount || 0);
  bindListeners();
}

function bindListeners() {
  elements.threshold.addEventListener("input", () => {
    elements.thresholdValue.value = elements.threshold.value;
    queueSettingsSave();
  });

  for (const option of document.querySelectorAll('input[name="nudge-style"]')) {
    option.addEventListener("change", queueSettingsSave);
  }

  elements.snoozeMinutes.addEventListener("change", queueSettingsSave);
  elements.savedReminderEnabled.addEventListener("change", queueSettingsSave);
  elements.savedReminderDays.addEventListener("change", queueSettingsSave);

  elements.startReview.addEventListener("click", async () => {
    await sendMessage(MESSAGE_TYPES.START_REVIEW, { openWindow: true });
    window.close();
  });

  elements.openSaved.addEventListener("click", async () => {
    await sendMessage(MESSAGE_TYPES.OPEN_SAVED);
    window.close();
  });

  elements.done.addEventListener("click", () => {
    window.close();
  });
}

function applySettingsToUI(settings) {
  elements.threshold.value = String(settings.threshold);
  elements.thresholdValue.value = String(settings.threshold);
  elements.snoozeMinutes.value = String(settings.snoozeMinutes);
  elements.savedReminderEnabled.checked = Boolean(settings.savedReminderEnabled);
  elements.savedReminderDays.value = String(settings.savedReminderDays);

  const styleOption = document.querySelector(
    `input[name="nudge-style"][value="${settings.nudgeStyle}"]`
  );
  if (styleOption) {
    styleOption.checked = true;
  } else {
    const fallback = document.querySelector(
      `input[name="nudge-style"][value="${NUDGE_STYLES.STANDARD}"]`
    );
    if (fallback) {
      fallback.checked = true;
    }
  }
}

function collectSettingsFromUI() {
  const selectedStyle =
    document.querySelector('input[name="nudge-style"]:checked')?.value ||
    NUDGE_STYLES.STANDARD;

  return {
    threshold: Number(elements.threshold.value),
    nudgeStyle: selectedStyle,
    snoozeMinutes: Number(elements.snoozeMinutes.value),
    savedReminderEnabled: elements.savedReminderEnabled.checked,
    savedReminderDays: Number(elements.savedReminderDays.value)
  };
}

function queueSettingsSave() {
  if (saveTimer) {
    window.clearTimeout(saveTimer);
  }

  saveTimer = window.setTimeout(async () => {
    const payload = collectSettingsFromUI();
    await sendMessage(MESSAGE_TYPES.UPDATE_SETTINGS, payload);
    const status = await sendMessage(MESSAGE_TYPES.GET_STATUS);
    updateStatusLine(status);
    updateSavedLink(status.savedCount || 0);
  }, 120);
}

function updateStatusLine(status) {
  const { openTabs, settings, state } = status;

  let text = `Tabs open: ${openTabs} (limit ${settings.threshold})`;
  if (state?.snoozedUntil > Date.now()) {
    const until = new Date(state.snoozedUntil).toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit"
    });
    text += ` • Snoozed until ${until}`;
  }
  elements.statusLine.textContent = text;
}

function updateSavedLink(savedCount) {
  elements.openSaved.textContent =
    savedCount > 0 ? `Open saved tabs (${savedCount})` : "Open saved tabs";
}

function sendMessage(type, payload = {}) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type, payload }, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }

      if (!response?.ok) {
        reject(new Error(response?.error || "Request failed"));
        return;
      }

      resolve(response.data);
    });
  });
}
