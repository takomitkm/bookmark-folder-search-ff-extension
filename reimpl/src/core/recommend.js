// Folder-recommendation enhancement (D8) — a NEW design, not QBF's algorithm.
//
// QBF scores six signals (phase3 §6); its LEARNED/PAGE signals need a
// folderWords store and page-body reading. This adds only the two signals that
// need neither, on top of the D1 simple rule:
//
//   * domain — the share of a folder's own bookmarks whose site equals the
//     page's site; a folder full of one site is a strong filing hint.
//   * name — the share of the page's meaningful title/URL words that appear in
//     the folder's own or ancestors' names.
//
// score = 1.0*domain + 0.75*name, multiplied by the same frecency boost the
// search ranking uses (1 + log2(count+1)*0.3 — a workspace constant, not QBF
// weights). Callers show the top few; the whole feature is one settings switch.
//
// Scope: applied in the main window only, which already holds the full
// bookmarks tree. Quick Save's folder cache (background `qbf:getIndex`) ships
// folders without per-bookmark URLs, so giving the popup content signals would
// mean sending every bookmark site or calling getTree per popup open — the
// TASK.md §4 "no persistent index / minimize" line argues against that for an
// optional feature. Quick Save keeps the D1 rule (existing parent → most-used
// recent → home).

import { norm, frecencyBoost } from "./util.js";

/** Host without a leading "www." and lower-cased; "" for bad URLs. */
export function siteOf(url) {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
  if (host.startsWith("www.")) host = host.slice(4);
  return host;
}

const STOP = new Set([
  "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "with", "at",
  "by", "from", "is", "are", "was", "be", "this", "that", "it", "as", "new",
  "how", "what", "why", "vs", "de", "le", "la", "les", "des",
]);

/**
 * Meaningful lower-cased words from a page title + URL path: split on
 * non-letters/digits, drop stopwords and 1-char tokens, and add a light
 * singular (trailing "s" removed past 3 chars) so "hooks" can match "hook".
 */
export function pageWords(title, url) {
  let path = "";
  try {
    path = decodeURIComponent(new URL(url).pathname);
  } catch {
    path = String(url || "").replace(/^https?:\/\/[^/]+/, "");
  }
  const raw = norm(String(title || "")) + " " + norm(path).replace(/[/\-_?=&#+.]/g, " ");
  const out = new Set();
  for (const tok of raw.split(/[^a-z0-9]+/)) {
    if (tok.length < 2 || STOP.has(tok)) continue;
    out.add(tok);
    if (tok.length > 3 && tok.endsWith("s")) out.add(tok.slice(0, -1));
  }
  return out;
}

/**
 * Build per-folder content stats from flattenTree() nodes (document order,
 * each node {id, parentId, title, url, type}):
 *   hosts:  site() of the bookmarks DIRECTLY in the folder (one pass over the
 *           tree, O(nodes) — the folder that actually holds a site's
 *           bookmarks is the filing target; the "already saved here" rule
 *           covers the rest, so no recursive inheritance is needed)
 *   tokens: name words of the folder's own title and its ancestors' titles
 * Returns Map<folderId, { hosts: string[], tokens: Set<string> }>.
 */
export function folderContentStats(nodes) {
  const byId = new Map();
  for (const n of nodes || []) {
    if (n && n.id) byId.set(n.id, n);
  }
  const out = new Map();
  const wordsOf = (s) => {
    const set = new Set();
    for (const tok of norm(String(s || "")).split(/[^a-z0-9]+/)) {
      if (tok.length >= 2 && !STOP.has(tok)) set.add(tok);
    }
    return set;
  };
  for (const n of nodes || []) {
    if (!n || n.type !== "folder" || !n.id || out.has(n.id)) continue;
    out.set(n.id, { hosts: [], tokens: wordsOf(n.title) });
  }
  // attach each bookmark's site to its parent folder
  for (const n of nodes || []) {
    if (!n || !n.url || n.type === "folder") continue;
    const st = out.get(n.parentId);
    const h = siteOf(n.url);
    if (st && h) st.hosts.push(h);
  }
  // ancestor name words, per folder (walk the parentId chain once each)
  for (const n of nodes || []) {
    if (!n || n.type !== "folder" || !out.has(n.id)) continue;
    const st = out.get(n.id);
    let pid = n.parentId;
    const seen = new Set();
    while (pid && byId.has(pid) && !seen.has(pid)) {
      seen.add(pid);
      for (const w of wordsOf(byId.get(pid).title)) st.tokens.add(w);
      pid = byId.get(pid).parentId;
    }
  }
  return out;
}

/**
 * Rank folders for one page from their content stats. Returns
 * [{ folderId, score, domain, name }] sorted desc, empty when no signal.
 *
 * pageUrl/title: what is being filed.
 * stats: Map from folderContentStats.
 * usage: { [folderId]: count } for the frecency multiplier.
 * weights: { domain=1.0, name=0.75 }.
 */
export function rankFoldersForPage({
  pageUrl,
  title,
  stats,
  usage = {},
  weights = {},
}) {
  const site = siteOf(pageUrl);
  const words = pageWords(title, pageUrl);
  const wDomain = Number(weights.domain);
  const wName = Number(weights.name);
  const dW = Number.isFinite(wDomain) ? wDomain : 1.0;
  const nW = Number.isFinite(wName) ? wName : 0.75;
  const out = [];
  for (const [fid, st] of stats || []) {
    let domain = 0;
    if (site && st.hosts && st.hosts.length) {
      let hits = 0;
      for (const h of st.hosts) if (h === site) hits++;
      domain = Math.min(1, hits / st.hosts.length);
    }
    let name = 0;
    if (words.size && st.tokens && st.tokens.size) {
      let hits = 0;
      for (const w of words) if (st.tokens.has(w)) hits++;
      name = Math.min(1, hits / words.size);
    }
    const base = dW * domain + nW * name;
    if (base <= 0) continue;
    out.push({
      folderId: fid,
      score: base * frecencyBoost(usage[fid]),
      domain,
      name,
    });
  }
  out.sort((a, b) => b.score - a.score || (a.folderId < b.folderId ? -1 : 1));
  return out;
}

/**
 * The combined default-folder rule (new design):
 *   1. existing bookmark's parent (unchanged D1 rule — strongest evidence),
 *   2. the best content match when its score clears `minScore`,
 *   3. the D1 fallback chain (most-used recent → home → null),
 * reported with its source so surfaces can say why a folder was chosen.
 *
 * contentRanked: output of rankFoldersForPage (caller may skip building it
 * when the switch is off and pass []).
 */
export function guessFolderEnhanced({
  existingParentId,
  contentRanked = [],
  fallbackId = null,
  minScore = 0.25,
}) {
  if (existingParentId) return { folderId: existingParentId, source: "existing" };
  const top = contentRanked[0];
  if (top && top.score >= minScore) return { folderId: top.folderId, source: "content" };
  if (fallbackId) return { folderId: fallbackId, source: "fallback" };
  return { folderId: null, source: "none" };
}
