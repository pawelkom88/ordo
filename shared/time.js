export function getDomain(url) {
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./, "");
  } catch (_error) {
    return "Unknown";
  }
}

export function formatRelativeTime(timestamp) {
  if (!timestamp) {
    return "earlier";
  }

  const diffMs = Date.now() - timestamp;
  if (diffMs < 0) {
    return "just now";
  }

  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) {
    return "just now";
  }
  if (minutes < 60) {
    return `${minutes}m ago`;
  }

  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }

  const days = Math.floor(hours / 24);
  if (days < 7) {
    return `${days}d ago`;
  }

  return new Date(timestamp).toLocaleDateString();
}

export function getSavedAgeGroup(savedAt) {
  const now = Date.now();
  const diffDays = (now - savedAt) / (24 * 60 * 60 * 1000);

  if (diffDays < 1) {
    return "Today";
  }
  if (diffDays < 7) {
    return "This Week";
  }
  return "Older";
}
