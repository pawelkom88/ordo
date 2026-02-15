import { MESSAGE_TYPES } from "./shared/constants.js";
import { formatRelativeTime, getSavedAgeGroup } from "./shared/time.js";

const elements = {
  search: document.getElementById("search"),
  openOne: document.getElementById("open-one"),
  openThree: document.getElementById("open-three"),
  clearAll: document.getElementById("clear-all"),
  list: document.getElementById("saved-list"),
  emptyState: document.getElementById("empty-state")
};

let savedTabs = [];
let query = "";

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

  elements.openOne.addEventListener("click", async () => {
    await sendMessage(MESSAGE_TYPES.OPEN_SAVED_BATCH, { count: 1, remove: true });
    await refresh();
  });

  elements.openThree.addEventListener("click", async () => {
    await sendMessage(MESSAGE_TYPES.OPEN_SAVED_BATCH, { count: 3, remove: true });
    await refresh();
  });

  elements.clearAll.addEventListener("click", async () => {
    if (!window.confirm("Clear all saved tabs?")) {
      return;
    }
    await sendMessage(MESSAGE_TYPES.CLEAR_SAVED_TABS);
    await refresh();
  });

  elements.list.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }

    const action = target.dataset.action;
    const tabId = target.dataset.id;
    if (!action || !tabId) {
      return;
    }

    void handleRowAction(action, tabId);
  });
}

async function refresh() {
  const result = await sendMessage(MESSAGE_TYPES.GET_SAVED_TABS);
  savedTabs = result.savedTabs || [];
  render();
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
  elements.emptyState.classList.toggle("hidden", visibleTabs.length > 0);
  if (visibleTabs.length === 0) {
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
    <button data-action="open" data-id="${tab.id}">Open</button>
    <button data-action="open-remove" data-id="${tab.id}">Open &amp; remove</button>
    <button data-action="remove" data-id="${tab.id}" class="danger">Remove</button>
  `;

  row.append(meta, actions);
  return row;
}

async function handleRowAction(action, tabId) {
  if (action === "open") {
    await sendMessage(MESSAGE_TYPES.OPEN_SAVED_TAB, { id: tabId, remove: false });
  } else if (action === "open-remove") {
    await sendMessage(MESSAGE_TYPES.OPEN_SAVED_TAB, { id: tabId, remove: true });
  } else if (action === "remove") {
    await sendMessage(MESSAGE_TYPES.REMOVE_SAVED_TAB, { id: tabId });
  }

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
