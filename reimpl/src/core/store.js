// Extension-owned persisted state: recent folders, usage counts, guess rule.

export const MAX_RECENT = 8;
export const LAST_SAVE_TTL = 10 * 60 * 1000; // 10 minutes

export const DEFAULTS = {
  recentFolders: [],
  folderUsageCounts: {},
  homeFolder: null,
  qbfWindowBounds: null,
};

/** Move folderId to the front of recentFolders (dedup, cap MAX_RECENT). */
export function pushRecentFolder(recentFolders, folderId, path = "") {
  const out = (recentFolders || []).filter((r) => r && r.id !== folderId);
  out.unshift({ id: folderId, path: String(path || "") });
  return out.slice(0, MAX_RECENT);
}

/** Increment the per-folder save counter (returns a new object). */
export function bumpUsage(usageCounts, folderId) {
  const out = { ...(usageCounts || {}) };
  out[folderId] = (out[folderId] || 0) + 1;
  return out;
}

/**
 * Simple, explainable guess rule (a reimplementation choice, not QBF's
 * six-signal scorer): existing bookmark parent -> most-used of recentFolders
 * -> homeFolder -> null. Only folders present in the current tree qualify.
 */
export function pickGuessFolder({
  folders,
  existingBookmark = null,
  recentFolders = [],
  usageCounts = {},
  homeFolder = null,
}) {
  const byId = new Map((folders || []).map((f) => [f.id, f]));
  if (existingBookmark && existingBookmark.parentId && byId.has(existingBookmark.parentId)) {
    return existingBookmark.parentId;
  }
  let best = null;
  let bestCount = -1;
  for (const r of recentFolders || []) {
    if (!r || !byId.has(r.id)) continue;
    const c = Number(usageCounts && usageCounts[r.id]) || 0;
    if (c > bestCount) {
      bestCount = c;
      best = r.id;
    }
  }
  if (best) return best;
  if (homeFolder && homeFolder.id && byId.has(homeFolder.id)) return homeFolder.id;
  return null;
}

/** A lastSave record (kind + bookmark fields + url + time) is still fresh? */
export function saveIsFresh(record, now = Date.now()) {
  if (!record || !record.time) return false;
  return now - record.time <= LAST_SAVE_TTL;
}

/** Build the storage.session lastSave record from an undo action + url. */
export function makeLastSave(undo, url, now = Date.now()) {
  return { ...undo, url: String(url || ""), time: now };
}
