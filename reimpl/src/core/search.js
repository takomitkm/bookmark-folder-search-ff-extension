// Folder and bookmark matching / ranking (pure; no browser APIs).

import { frecencyBoost, norm } from "./util.js";

function tokensOf(query) {
  return norm(query).split(/\s+/).filter(Boolean);
}

/** True when every whitespace token matches at least one of the given texts. */
export function tokensMatch(query, ...texts) {
  const tokens = tokensOf(query);
  if (!tokens.length) return true;
  const hay = texts.map((t) => norm(t || ""));
  return tokens.every((tok) => hay.some((h) => h.includes(tok)));
}

function atWordStart(text, token) {
  let idx = text.indexOf(token);
  while (idx !== -1) {
    if (idx === 0 || /[\s\-_/&|.,()]/.test(text[idx - 1])) return true;
    idx = text.indexOf(token, idx + 1);
  }
  return false;
}

function everyAtWordStart(text, tokens) {
  for (const t of tokens) if (!atWordStart(text, t)) return false;
  return true;
}

/**
 * Score one folder for a query.
 * Matching: every whitespace token must appear in the folder title or its
 * full path (case/accent-insensitive). Returns null when not matching.
 * step: 5 exact title | 4 title prefix | 3 token(s) at word start in title
 *       2 title contains query | 1 matched only through path
 */
export function folderScore(query, folder, usageCounts) {
  const q = norm(query).trim();
  if (!q) return null;
  const tokens = tokensOf(q);
  const title = norm(folder.title || "");
  const path = norm(folder.path || folder.title || "");
  for (const t of tokens) {
    if (!title.includes(t) && !path.includes(t)) return null;
  }
  let step;
  if (title === q) step = 5;
  else if (title.startsWith(q)) step = 4;
  else if (everyAtWordStart(title, tokens)) step = 3;
  else if (title.includes(q)) step = 2;
  else step = 1;
  return { step, score: frecencyBoost(usageCounts && usageCounts[folder.id]) };
}

/** Rank folders for a query: higher step first, then frecency, then name. */
export function rankFolders(query, folders, usageCounts) {
  const out = [];
  for (const f of folders || []) {
    const s = folderScore(query, f, usageCounts);
    if (s) out.push({ folder: f, step: s.step, score: s.score });
  }
  out.sort((a, b) => b.step - a.step || b.score - a.score
    || String(a.folder.title || "").localeCompare(String(b.folder.title || "")));
  return out;
}

/**
 * Score one bookmark node for a query.
 * Tokens must match title, full path, or URL (any of the three per token).
 * step: 5 exact title | 4 title prefix | 3 token(s) at word start in title
 *       2 title contains query | 1 token-wise match in title/path/url
 * score adds a small tiebreak: 3 = all tokens in title, 2 = whole query in
 * path, 1 = whole query in url.
 */
export function bookmarkScore(query, node) {
  const q = norm(query).trim();
  if (!q) return null;
  const tokens = tokensOf(q);
  const title = norm(node.title || "");
  const path = norm(node.path || node.title || "");
  const url = norm(node.url || "");
  for (const t of tokens) {
    if (!title.includes(t) && !path.includes(t) && !url.includes(t)) return null;
  }
  let step;
  if (title === q) step = 5;
  else if (title.startsWith(q)) step = 4;
  else if (everyAtWordStart(title, tokens)) step = 3;
  else if (title.includes(q)) step = 2;
  else step = 1;
  let extra = 0;
  if (tokens.every((t) => title.includes(t))) extra = 3;
  else if (path.includes(q)) extra = 2;
  else if (url.includes(q)) extra = 1;
  return { step, score: step * 10 + extra };
}

/**
 * Search bookmarks (nodes from flattenTree) for a query.
 * opts: { scope: "both"|"bookmarks"|"folders", sort: "relevance"|"name"|"date" }
 * Result rows: { node, step, score }. Folders sort before bookmarks; then by
 * the chosen order (name asc, date desc, relevance step/score desc).
 */
export function searchBookmarks(query, nodes, opts = {}) {
  const scope = opts.scope || "both";
  const sort = opts.sort || "relevance";
  const scored = [];
  for (const n of nodes || []) {
    if (scope === "bookmarks" && n.type === "bookmark") {
      const s = bookmarkScore(query, n);
      if (s) scored.push({ node: n, step: s.step, score: s.score });
    } else if (scope === "folders" && n.type === "folder") {
      const s = bookmarkScore(query, n);
      if (s) scored.push({ node: n, step: s.step, score: s.score });
    } else if (scope === "both") {
      const s = bookmarkScore(query, n);
      if (s) scored.push({ node: n, step: s.step, score: s.score });
    }
  }
  scored.sort((a, b) => {
    const fa = a.node.type === "folder" ? 0 : 1;
    const fb = b.node.type === "folder" ? 0 : 1;
    if (fa !== fb) return fa - fb;
    if (sort === "name") {
      return String(a.node.title || "").localeCompare(String(b.node.title || ""));
    }
    if (sort === "date") {
      return (b.node.dateAdded || 0) - (a.node.dateAdded || 0);
    }
    return b.step - a.step || b.score - a.score
      || String(a.node.title || "").localeCompare(String(b.node.title || ""));
  });
  return scored;
}
