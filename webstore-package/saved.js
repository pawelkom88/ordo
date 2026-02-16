import { MESSAGE_TYPES } from "./shared/constants.js";
import { formatRelativeTime, getSavedAgeGroup } from "./shared/time.js";

const elements = {
  search: document.getElementById("search"),
  clearAll: document.getElementById("clear-all"),
  list: document.getElementById("saved-list"),
  emptyState: document.getElementById("empty-state")
};

let savedTabs = [];
let query = "";
let firstVisibleTabId = null;
let visibleTabIds = [];
let keyboardFocusedTabId = null;
let shouldCloseWhenEmpty = false;

void init();

async function init() {
  bindListeners();
  await refresh();
}

function bindListeners() {
  elements.search.addEventListener("input", () => {
    query = elements.search.value.trim().toLowerCase();
    render();
  });

  elements.clearAll.addEventListener("click", async () => {
    await clearAllWithConfirm();
  });

  elements.list.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }

    const actionButton = target.closest("button[data-action][data-id]");
    if (!(actionButton instanceof HTMLButtonElement)) {
      return;
    }

    const action = actionButton.dataset.action;
    const tabId = actionButton.dataset.id;
    if (!action || !tabId) {
      return;
    }

    void handleRowAction(action, tabId);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "/") {
      if (isTypingTarget(event.target)) {
        return;
      }
      event.preventDefault();
      elements.search.focus();
      elements.search.select();
      return;
    }

    if (event.key === "c" || event.key === "C") {
      if (isTypingTarget(event.target)) {
        return;
      }
      event.preventDefault();
      void clearAllWithConfirm();
      return;
    }

    if (event.key === "Enter") {
      if (isTypingTarget(event.target)) {
        return;
      }
      const activeTabId = getActiveTabId();
      if (!activeTabId) {
        return;
      }
      event.preventDefault();
      if (event.shiftKey) {
        void handleRowAction("open-remove", activeTabId);
      } else {
        void handleRowAction("open", activeTabId);
      }
      return;
    }

    if (event.key === "o" || event.key === "O") {
      if (isTypingTarget(event.target)) {
        return;
      }
      const activeTabId = getActiveTabId();
      if (!activeTabId) {
        return;
      }
      event.preventDefault();
      if (event.shiftKey) {
        void handleRowAction("open-remove", activeTabId);
      } else {
        void handleRowAction("open", activeTabId);
      }
      return;
    }

    if (event.key === "r" || event.key === "R") {
      if (isTypingTarget(event.target)) {
        return;
      }
      const activeTabId = getActiveTabId();
      if (!activeTabId) {
        return;
      }
      event.preventDefault();
      void removeActiveWithConfirm(activeTabId);
      return;
    }

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (isTypingTarget(event.target)) {
        return;
      }
      if (visibleTabIds.length === 0) {
        return;
      }
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      moveKeyboardFocus(direction);
    }
  });
}

async function refresh() {
  const result = await sendMessage(MESSAGE_TYPES.GET_SAVED_TABS);
  savedTabs = result.savedTabs || [];
  render();

  if (shouldCloseWhenEmpty && savedTabs.length === 0) {
    window.close();
  }
}

function render() {
  const visibleTabs = savedTabs.filter((tab) => {
    if (!query) {
      return true;
    }
    return (
      tab.title.toLowerCase().includes(query) ||
      tab.url.toLowerCase().includes(query) ||
      tab.sourceDomain.toLowerCase().includes(query)
    );
  });

  elements.list.innerHTML = "";
  firstVisibleTabId = visibleTabs[0]?.id || null;
  visibleTabIds = visibleTabs.map((tab) => tab.id);
  ensureKeyboardFocusTabId();
  elements.emptyState.classList.toggle("hidden", visibleTabs.length > 0);
  if (visibleTabs.length === 0) {
    keyboardFocusedTabId = null;
    return;
  }

  const grouped = new Map();
  for (const tab of visibleTabs) {
    const group = getSavedAgeGroup(tab.savedAt);
    if (!grouped.has(group)) {
      grouped.set(group, []);
    }
    grouped.get(group).push(tab);
  }

  for (const [groupName, tabs] of grouped.entries()) {
    const section = document.createElement("section");
    section.className = "group";

    const heading = document.createElement("h2");
    heading.textContent = groupName;
    section.appendChild(heading);

    for (const tab of tabs) {
      section.appendChild(renderRow(tab));
    }

    elements.list.appendChild(section);
  }
}

function renderRow(tab) {
  const row = document.createElement("article");
  row.className = "row";
  row.dataset.id = tab.id;
  if (tab.id === keyboardFocusedTabId) {
    row.classList.add("is-shortcut-focus");
  }

  const meta = document.createElement("div");
  meta.className = "meta";
  meta.innerHTML = `
    <h3>${escapeHtml(tab.title)}</h3>
    <p>${escapeHtml(tab.url)}</p>
    <small>Saved ${formatRelativeTime(tab.savedAt)}</small>
  `;

  const actions = document.createElement("div");
  actions.className = "actions";
  actions.innerHTML = `
    <button data-action="open" data-id="${tab.id}" class="primary"><span>Open</span><kbd>O</kbd></button>
    <button data-action="open-remove" data-id="${tab.id}"><span>Open &amp; remove</span><kbd>Shift+O</kbd></button>
    <button data-action="remove" data-id="${tab.id}" class="danger"><span>Remove</span><kbd>R</kbd></button>
  `;

  row.append(meta, actions);
  return row;
}

async function handleRowAction(action, tabId) {
  if (action === "open-remove" || action === "remove") {
    shouldCloseWhenEmpty = true;
  }

  if (action === "open") {
    await sendMessage(MESSAGE_TYPES.OPEN_SAVED_TAB, { id: tabId, remove: false });
  } else if (action === "open-remove") {
    await sendMessage(MESSAGE_TYPES.OPEN_SAVED_TAB, { id: tabId, remove: true });
  } else if (action === "remove") {
    await sendMessage(MESSAGE_TYPES.REMOVE_SAVED_TAB, { id: tabId });
  }

  await refresh();
}

async function removeFirstVisibleWithConfirm() {
  if (!firstVisibleTabId) {
    return;
  }
  if (!window.confirm("Remove the first visible saved tab?")) {
    return;
  }
  await handleRowAction("remove", firstVisibleTabId);
}

async function removeActiveWithConfirm(tabId) {
  if (!tabId) {
    return;
  }
  if (!window.confirm("Remove the selected saved tab?")) {
    return;
  }
  await handleRowAction("remove", tabId);
}

async function clearAllWithConfirm() {
  if (!window.confirm("Clear all saved tabs?")) {
    return;
  }
  shouldCloseWhenEmpty = true;
  await sendMessage(MESSAGE_TYPES.CLEAR_SAVED_TABS);
  await refresh();
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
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

function getActiveTabId() {
  return keyboardFocusedTabId || firstVisibleTabId;
}

function ensureKeyboardFocusTabId() {
  if (visibleTabIds.length === 0) {
    keyboardFocusedTabId = null;
    return;
  }
  if (!keyboardFocusedTabId || !visibleTabIds.includes(keyboardFocusedTabId)) {
    keyboardFocusedTabId = visibleTabIds[0];
  }
}

function moveKeyboardFocus(direction) {
  ensureKeyboardFocusTabId();
  const currentIndex = visibleTabIds.indexOf(keyboardFocusedTabId);
  const nextIndex = clampIndex(currentIndex + direction, 0, visibleTabIds.length - 1);
  keyboardFocusedTabId = visibleTabIds[nextIndex];
  render();
  const activeRow = elements.list.querySelector(`.row[data-id="${CSS.escape(keyboardFocusedTabId)}"]`);
  if (activeRow instanceof HTMLElement) {
    activeRow.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
}

function clampIndex(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
