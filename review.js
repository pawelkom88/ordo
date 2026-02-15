import { MESSAGE_TYPES, REVIEW_ACTIONS } from "./shared/constants.js";
import { formatRelativeTime, getDomain } from "./shared/time.js";

const params = new URLSearchParams(window.location.search);
let sessionId = params.get("sessionId");

const elements = {
  activeView: document.getElementById("active-view"),
  completeView: document.getElementById("complete-view"),
  progress: document.getElementById("progress"),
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

void init();

async function init() {
  bindListeners();
  await ensureSession();
  await renderCurrent();
}

function bindListeners() {
  elements.keepButton.addEventListener("click", () => void performAction(REVIEW_ACTIONS.KEEP));
  elements.saveButton.addEventListener("click", () => void performAction(REVIEW_ACTIONS.SAVE));
  elements.closeButton.addEventListener("click", () => void performAction(REVIEW_ACTIONS.CLOSE));
  elements.stopButton.addEventListener("click", () => window.close());

  elements.openSavedButton.addEventListener("click", async () => {
    await sendMessage(MESSAGE_TYPES.OPEN_SAVED);
    window.close();
  });

  elements.closeWindowButton.addEventListener("click", () => {
    window.close();
  });

  window.addEventListener("keydown", (event) => {
    if (!elements.completeView.classList.contains("hidden")) {
      if (event.key === "Escape") {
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
  });
}

async function ensureSession() {
  if (sessionId) {
    return;
  }
  const result = await sendMessage(MESSAGE_TYPES.START_REVIEW, { openWindow: false });
  sessionId = result.sessionId;
}

async function renderCurrent() {
  const current = await sendMessage(MESSAGE_TYPES.GET_REVIEW_ITEM, { sessionId });

  if (current.done) {
    showCompletion(current.counts);
    return;
  }

  elements.activeView.classList.remove("hidden");
  elements.completeView.classList.add("hidden");

  elements.progress.textContent = `${current.index} of ${current.total}`;
  elements.title.textContent = current.item.title;
  elements.domain.textContent = current.item.sourceDomain || getDomain(current.item.url);
  elements.url.textContent = current.item.url;
  elements.url.href = current.item.url;
  elements.openedAt.textContent = `Opened ${formatRelativeTime(current.item.createdAt)}`;
}

function showCompletion(counts) {
  elements.activeView.classList.add("hidden");
  elements.completeView.classList.remove("hidden");
  elements.completionSummary.textContent = `Kept ${counts.kept} • Saved ${counts.saved} • Closed ${counts.closed}`;
}

async function performAction(action) {
  setButtonsDisabled(true);
  try {
    const next = await sendMessage(MESSAGE_TYPES.REVIEW_ACTION, { sessionId, action });
    if (next.done) {
      showCompletion(next.counts);
      return;
    }
    await renderCurrent();
  } finally {
    setButtonsDisabled(false);
  }
}

function setButtonsDisabled(disabled) {
  elements.keepButton.disabled = disabled;
  elements.saveButton.disabled = disabled;
  elements.closeButton.disabled = disabled;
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
