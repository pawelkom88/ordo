import { DEFAULT_SETTINGS, MESSAGE_TYPES, NUDGE_STYLES } from "./shared/constants.js";

const UI_STORAGE_KEYS = {
  helpSeen: "ui.helpSeen.v1"
};

const HELP_TEXT = {
  "nudge-style": "Quiet keeps things subtle with badge updates only. Standard prompts when you pass your limit. Focused waits for a calmer moment before prompting.",
  snooze: "Snooze pauses tab-limit prompts for the selected time. When it ends, prompts can resume if you are still over your limit.",
  "saved-reminder": "Saved tabs reminder sends periodic reminders to review saved tabs, but only when you have saved tabs waiting.",
  "reminder-interval": "Reminder interval sets how many days between saved-tab reminders."
};

const elements = {
  threshold: document.getElementById("threshold"),
  thresholdValue: document.getElementById("threshold-value"),
  snoozeMinutes: document.getElementById("snooze-minutes"),
  savedReminderEnabled: document.getElementById("saved-reminder-enabled"),
  savedReminderDays: document.getElementById("saved-reminder-days"),
  startReview: document.getElementById("start-review"),
  openSaved: document.getElementById("open-saved"),
  closePopup: document.getElementById("close-popup"),
  helpPopover: document.getElementById("help-popover"),
  helpPopoverText: document.getElementById("help-popover-text"),
  helpButtons: Array.from(document.querySelectorAll(".info-button"))
};

let saveTimer = null;
let activeHelpButton = null;
let saveInFlight = null;

void init();

async function init() {
  const status = await sendMessage(MESSAGE_TYPES.GET_STATUS);
  applySettingsToUI(status.settings || DEFAULT_SETTINGS);
  updateCtaState(status);
  bindListeners();
  await maybeHighlightFirstTimeHelp();
}

function bindListeners() {
  if (elements.threshold && elements.thresholdValue) {
    elements.threshold.addEventListener("input", () => {
      elements.thresholdValue.value = elements.threshold.value;
      queueSettingsSave();
    });
  }

  for (const option of document.querySelectorAll('input[name="nudge-style"]')) {
    option.addEventListener("change", queueSettingsSave);
  }

  if (elements.snoozeMinutes) {
    elements.snoozeMinutes.addEventListener("change", () => {
      void saveSettingsNow();
    });
  }
  if (elements.savedReminderEnabled) {
    elements.savedReminderEnabled.addEventListener("change", queueSettingsSave);
  }
  if (elements.savedReminderDays) {
    elements.savedReminderDays.addEventListener("change", queueSettingsSave);
  }

  if (elements.startReview) {
    elements.startReview.addEventListener("click", async () => {
      await flushPendingSettingsSave();
      await sendMessage(MESSAGE_TYPES.START_REVIEW, { openWindow: true });
      window.close();
    });
  }

  if (elements.openSaved) {
    elements.openSaved.addEventListener("click", async () => {
      await flushPendingSettingsSave();
      await sendMessage(MESSAGE_TYPES.OPEN_SAVED);
      window.close();
    });
  }

  if (elements.closePopup) {
    elements.closePopup.addEventListener("click", async () => {
      await flushPendingSettingsSave();
      window.close();
    });
  }

  for (const button of elements.helpButtons) {
    button.setAttribute("aria-expanded", "false");
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const helpKey = button.dataset.helpKey;
      if (!helpKey) {
        return;
      }
      if (activeHelpButton === button) {
        closeHelpPopover();
        return;
      }
      openHelpPopover(helpKey, button);
    });
  }

  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }
    if (target.closest(".help-popover") || target.closest(".info-button")) {
      return;
    }
    closeHelpPopover();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeHelpPopover();
      void closePopupWithSave();
      return;
    }

    if (isTypingTarget(event.target)) {
      return;
    }

    if (event.key === "Enter") {
      if (!elements.startReview) {
        return;
      }
      event.preventDefault();
      void elements.startReview.click();
      return;
    }

    if (event.key === "v" || event.key === "V") {
      if (!elements.openSaved) {
        return;
      }
      if (elements.openSaved.disabled) {
        return;
      }
      event.preventDefault();
      void elements.openSaved.click();
      return;
    }

  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      void flushPendingSettingsSave();
    }
  });
}

function applySettingsToUI(settings) {
  if (elements.threshold) {
    elements.threshold.value = String(settings.threshold);
  }
  if (elements.thresholdValue) {
    elements.thresholdValue.value = String(settings.threshold);
  }
  if (elements.snoozeMinutes) {
    elements.snoozeMinutes.value = String(settings.snoozeMinutes);
  }
  if (elements.savedReminderEnabled) {
    elements.savedReminderEnabled.checked = Boolean(settings.savedReminderEnabled);
  }
  if (elements.savedReminderDays) {
    elements.savedReminderDays.value = String(settings.savedReminderDays);
  }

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
    threshold: Number(elements.threshold?.value ?? DEFAULT_SETTINGS.threshold),
    nudgeStyle: selectedStyle,
    snoozeMinutes: Number(elements.snoozeMinutes?.value ?? DEFAULT_SETTINGS.snoozeMinutes),
    savedReminderEnabled: Boolean(elements.savedReminderEnabled?.checked),
    savedReminderDays: Number(elements.savedReminderDays?.value ?? DEFAULT_SETTINGS.savedReminderDays)
  };
}

function queueSettingsSave() {
  if (saveTimer) {
    window.clearTimeout(saveTimer);
    saveTimer = null;
  }

  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    void saveSettingsNow();
  }, 120);
}

async function saveSettingsNow() {
  if (saveTimer) {
    window.clearTimeout(saveTimer);
    saveTimer = null;
  }

  if (saveInFlight) {
    await saveInFlight;
  }

  const payload = collectSettingsFromUI();
  saveInFlight = (async () => {
    await sendMessage(MESSAGE_TYPES.UPDATE_SETTINGS, payload);
    const status = await sendMessage(MESSAGE_TYPES.GET_STATUS);
    updateCtaState(status);
  })();

  try {
    await saveInFlight;
  } finally {
    saveInFlight = null;
  }
}

async function flushPendingSettingsSave() {
  if (!saveTimer && !saveInFlight) {
    return;
  }
  await saveSettingsNow();
}

async function closePopupWithSave() {
  await flushPendingSettingsSave();
  window.close();
}

function updateCtaState(status) {
  if (!elements.startReview || !elements.openSaved) {
    return;
  }

  const savedCount = status.savedCount || 0;
  const overLimit = status.openTabs > status.settings.threshold;

  const openSavedText = elements.openSaved.querySelector("span");
  if (openSavedText) {
    openSavedText.textContent =
      savedCount > 0 ? `View saved tabs (${savedCount})` : "View saved tabs";
  }
  elements.openSaved.disabled = savedCount === 0;
  elements.openSaved.setAttribute("aria-disabled", String(savedCount === 0));

  elements.startReview.classList.remove("is-emphasized", "is-deemphasized");
  elements.openSaved.classList.remove("is-emphasized", "is-deemphasized");

  if (overLimit) {
    elements.startReview.classList.add("is-emphasized");
    elements.openSaved.classList.add("is-deemphasized");
    return;
  }

  if (savedCount > 0) {
    elements.startReview.classList.add("is-emphasized");
    elements.openSaved.classList.add("is-deemphasized");
    return;
  }

  elements.startReview.classList.add("is-emphasized");
  elements.openSaved.classList.add("is-deemphasized");
}

function openHelpPopover(helpKey, button) {
  if (!elements.helpPopover || !elements.helpPopoverText) {
    return;
  }

  const text = HELP_TEXT[helpKey];
  if (!text) {
    return;
  }

  elements.helpPopoverText.textContent = text;
  elements.helpPopover.classList.remove("hidden");
  elements.helpPopover.setAttribute("aria-hidden", "false");
  positionHelpPopover(button);

  if (activeHelpButton) {
    activeHelpButton.setAttribute("aria-expanded", "false");
  }
  activeHelpButton = button;
  button.setAttribute("aria-expanded", "true");
}

function closeHelpPopover() {
  if (!elements.helpPopover) {
    return;
  }

  elements.helpPopover.classList.add("hidden");
  elements.helpPopover.setAttribute("aria-hidden", "true");
  if (activeHelpButton) {
    activeHelpButton.setAttribute("aria-expanded", "false");
  }
  activeHelpButton = null;
}

function positionHelpPopover(button) {
  if (!elements.helpPopover) {
    return;
  }

  const buttonRect = button.getBoundingClientRect();
  const popoverRect = elements.helpPopover.getBoundingClientRect();
  const viewportPadding = 10;

  let top = buttonRect.bottom + 8;
  if (top + popoverRect.height > window.innerHeight - viewportPadding) {
    top = buttonRect.top - popoverRect.height - 8;
  }

  let left = buttonRect.left - popoverRect.width + buttonRect.width;
  if (left < viewportPadding) {
    left = viewportPadding;
  }
  const maxLeft = window.innerWidth - popoverRect.width - viewportPadding;
  left = Math.min(left, maxLeft);

  elements.helpPopover.style.top = `${Math.max(viewportPadding, top)}px`;
  elements.helpPopover.style.left = `${left}px`;
}

async function maybeHighlightFirstTimeHelp() {
  const snapshot = await chrome.storage.local.get({
    [UI_STORAGE_KEYS.helpSeen]: false
  });
  if (snapshot[UI_STORAGE_KEYS.helpSeen]) {
    return;
  }

  const nudgeHelpButton = document.querySelector('[data-help-key="nudge-style"]');
  if (nudgeHelpButton instanceof HTMLElement) {
    nudgeHelpButton.classList.add("help-attention");
    window.setTimeout(() => {
      nudgeHelpButton.classList.remove("help-attention");
    }, 2500);
  }

  await chrome.storage.local.set({ [UI_STORAGE_KEYS.helpSeen]: true });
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

function isTypingTarget(target) {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
}
