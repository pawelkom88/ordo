export const STORAGE_KEYS = {
  settings: "settings",
  state: "state",
  savedTabs: "savedTabs",
  tabMeta: "tabMeta",
  actionLog: "actionLog"
};

export const NUDGE_STYLES = {
  QUIET: "quiet",
  STANDARD: "standard",
  FOCUSED: "focused"
};

export const DEFAULT_SETTINGS = {
  threshold: 15,
  nudgeStyle: NUDGE_STYLES.STANDARD,
  snoozeMinutes: 60,
  savedReminderEnabled: true,
  savedReminderDays: 3
};

export const DEFAULT_STATE = {
  snoozedUntil: 0,
  breachActive: false,
  lastBreachNotifiedAt: 0
};

export const ALARM_NAMES = {
  SNOOZE_END: "SNOOZE_END",
  FOCUSED_DELAY: "FOCUSED_DELAY",
  SAVED_REMINDER: "SAVED_REMINDER"
};

export const NOTIFICATION_IDS = {
  BREACH: "TAB_MANAGER_BREACH",
  SAVED_REMINDER: "TAB_MANAGER_SAVED_REMINDER"
};

export const MESSAGE_TYPES = {
  GET_STATUS: "GET_STATUS",
  UPDATE_SETTINGS: "UPDATE_SETTINGS",
  START_REVIEW: "START_REVIEW",
  OPEN_SAVED: "OPEN_SAVED",
  SNOOZE: "SNOOZE",
  GET_REVIEW_ITEM: "GET_REVIEW_ITEM",
  REVIEW_NAVIGATE: "REVIEW_NAVIGATE",
  REVIEW_ACTION: "REVIEW_ACTION",
  GET_SAVED_TABS: "GET_SAVED_TABS",
  REMOVE_SAVED_TAB: "REMOVE_SAVED_TAB",
  CLEAR_SAVED_TABS: "CLEAR_SAVED_TABS",
  OPEN_SAVED_TAB: "OPEN_SAVED_TAB",
  OPEN_SAVED_BATCH: "OPEN_SAVED_BATCH"
};

export const REVIEW_ACTIONS = {
  KEEP: "keep",
  SAVE: "save",
  CLOSE: "close"
};

export const FOCUSED_DELAY_MS = 60_000;
export const MAX_ACTION_LOG_ITEMS = 10;
