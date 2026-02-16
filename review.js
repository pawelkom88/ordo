import { MESSAGE_TYPES, REVIEW_ACTIONS } from "./shared/constants.js";
import { formatRelativeTime, getDomain } from "./shared/time.js";

const UI_STORAGE_KEYS = {
  reviewShortcutsSeen: "ui.reviewShortcutsSeen.v1"
};

const params = new URLSearchParams(window.location.search);
let sessionId = params.get("sessionId");

const elements = {
  activeView: document.getElementById("active-view"),
  completeView: document.getElementById("complete-view"),
  progress: document.getElementById("progress"),
  shortcutTip: document.getElementById("shortcut-tip"),
  dismissShortcutTip: document.getElementById("dismiss-shortcut-tip"),
  previousButton: document.getElementById("prev-btn"),
  nextButton: document.getElementById("next-btn"),
  title: document.getElementById("tab-title"),
  domain: document.getElementById("tab-domain"),
  url: document.getElementById("tab-url"),
  openedAt: document.getElementById("opened-at"),
  keepButton: document.getElementById("keep-btn"),
  saveButton: document.getElementById("save-btn"),
  closeButton: document.getElementById("close-btn"),
  stopButton: document.getElementById("stop-btn"),
  completionSummary: document.getElementById("completion-summary"),
  openSavedButton: document.getElementById("open-saved-btn"),
  closeWindowButton: document.getElementById("close-window-btn")
};

let currentIndex = 0;
let currentTotal = 0;
let completionAutoCloseTimer = null;

void init();

async function init() {
  bindListeners();
  await ensureSession();
  await maybeShowShortcutTip();
  await loadCurrent();
}

function bindListeners() {
  elements.keepButton.addEventListener("click", () => void performAction(REVIEW_ACTIONS.KEEP));
  elements.saveButton.addEventListener("click", () => void performAction(REVIEW_ACTIONS.SAVE));
  elements.closeButton.addEventListener("click", () => void performAction(REVIEW_ACTIONS.CLOSE));
  elements.stopButton.addEventListener("click", () => window.close());
  elements.previousButton.addEventListener("click", () => void navigateReview("previous"));
  elements.nextButton.addEventListener("click", () => void navigateReview("next"));
  elements.dismissShortcutTip.addEventListener("click", () => {
    hideShortcutTip();
  });

  elements.openSavedButton.addEventListener("click", async () => {
    await sendMessage(MESSAGE_TYPES.OPEN_SAVED);
    window.close();
  });

  elements.closeWindowButton.addEventListener("click", () => {
    window.close();
  });

  window.addEventListener("keydown", (event) => {
    if (!elements.completeView.classList.contains("hidden")) {
      if (event.key === "o" || event.key === "O") {
        if (elements.openSavedButton.disabled) {
          return;
        }
        event.preventDefault();
        void elements.openSavedButton.click();
        return;
      }
      if (event.key === "w" || event.key === "W" || event.key === "Enter") {
        event.preventDefault();
        void elements.closeWindowButton.click();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        window.close();
      }
      return;
    }

    if (event.key === "k" || event.key === "K") {
      event.preventDefault();
      void performAction(REVIEW_ACTIONS.KEEP);
    }
    if (event.key === "s" || event.key === "S") {
      event.preventDefault();
      void performAction(REVIEW_ACTIONS.SAVE);
    }
    if (event.key === "c" || event.key === "C") {
      event.preventDefault();
      void performAction(REVIEW_ACTIONS.CLOSE);
    }
    if (event.key === "Escape") {
      event.preventDefault();
      window.close();
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      void navigateReview("previous");
    }
    if (event.key === "ArrowRight") {
      event.preventDefault();
      void navigateReview("next");
    }
  });

}

async function ensureSession() {
  if (sessionId) {
    return;
  }
  const result = await sendMessage(MESSAGE_TYPES.START_REVIEW, { openWindow: false });
  sessionId = result.sessionId;
}

async function loadCurrent() {
  const current = await sendMessage(MESSAGE_TYPES.GET_REVIEW_ITEM, { sessionId });
  renderFromState(current);
}

function renderFromState(current) {
  if (current.done) {
    if (current.counts.saved === 0 && current.counts.closed === 0) {
      window.close();
      return;
    }
    showCompletion(current.counts);
    return;
  }

  elements.activeView.classList.remove("hidden");
  elements.completeView.classList.add("hidden");

  currentIndex = current.index;
  currentTotal = current.total;

  elements.progress.textContent = `${current.index} of ${current.total}`;
  elements.title.textContent = current.item.title;
  elements.domain.textContent = current.item.sourceDomain || getDomain(current.item.url);
  elements.url.textContent = current.item.url;
  elements.url.href = current.item.url;
  elements.openedAt.textContent = `Opened ${formatRelativeTime(current.item.createdAt)}`;
  updateNavigationState();
}

function showCompletion(counts) {
  if (completionAutoCloseTimer) {
    window.clearTimeout(completionAutoCloseTimer);
    completionAutoCloseTimer = null;
  }

  elements.activeView.classList.add("hidden");
  elements.completeView.classList.remove("hidden");
  elements.completionSummary.textContent = `Kept ${counts.kept} • Saved ${counts.saved} • Closed ${counts.closed}`;

  const hasSavedTabs = counts.saved > 0;
  elements.openSavedButton.classList.toggle("hidden", !hasSavedTabs);
  elements.openSavedButton.disabled = !hasSavedTabs;

  // If user kept everything and produced no actionable output, close automatically.
  if (!hasSavedTabs && counts.closed === 0) {
    completionAutoCloseTimer = window.setTimeout(() => {
      window.close();
    }, 700);
  }
}

async function performAction(action) {
  setActionButtonsDisabled(true);
  setNavigationButtonsDisabled(true);
  try {
    const next = await sendMessage(MESSAGE_TYPES.REVIEW_ACTION, { sessionId, action });
    renderFromState(next);
  } catch (error) {
    console.error("Review action failed", error);
  } finally {
    setActionButtonsDisabled(false);
    updateNavigationState();
  }
}

function setActionButtonsDisabled(disabled) {
  elements.keepButton.disabled = disabled;
  elements.saveButton.disabled = disabled;
  elements.closeButton.disabled = disabled;
}

function setNavigationButtonsDisabled(disabled) {
  elements.previousButton.disabled = disabled;
  elements.nextButton.disabled = disabled;
}

async function navigateReview(direction) {
  const step = direction === "previous" ? -1 : 1;
  const targetIndex = currentIndex - 1 + step;

  if (targetIndex < 0 || targetIndex >= currentTotal) {
    return;
  }

  setNavigationButtonsDisabled(true);
  try {
    const next = await sendMessage(MESSAGE_TYPES.GET_REVIEW_ITEM, {
      sessionId,
      targetIndex
    });
    renderFromState(next);
  } catch (error) {
    console.error("Review navigation failed", error);
  } finally {
    updateNavigationState();
  }
}

function updateNavigationState() {
  elements.previousButton.disabled = currentIndex <= 1;
  elements.nextButton.disabled = currentIndex >= currentTotal;
}

async function maybeShowShortcutTip() {
  const snapshot = await chrome.storage.local.get({
    [UI_STORAGE_KEYS.reviewShortcutsSeen]: false
  });
  if (snapshot[UI_STORAGE_KEYS.reviewShortcutsSeen]) {
    elements.shortcutTip.classList.add("hidden");
    return;
  }
  elements.shortcutTip.classList.remove("hidden");
}

async function hideShortcutTip() {
  elements.shortcutTip.classList.add("hidden");
  await chrome.storage.local.set({ [UI_STORAGE_KEYS.reviewShortcutsSeen]: true });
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
