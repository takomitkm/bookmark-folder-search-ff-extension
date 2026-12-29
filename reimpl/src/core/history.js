// History + tabs list helpers (pure; browser data passed in).

import { groupByDay } from "./util.js";
import { tokensMatch } from "./search.js";

/** Start timestamp for a "last N days" range. */
export function rangeStart(days, now = Date.now()) {
  return now - Number(days) * 24 * 60 * 60 * 1000;
}

/**
 * Flatten sessions.getRecentlyClosed() entries into { url, title, time } rows.
 * Window sessions contribute one row per contained tab.
 */
export function flattenClosedSessions(sessions) {
  const out = [];
  for (const s of sessions || []) {
    if (s && s.tab && s.tab.url) {
      out.push({
        url: s.tab.url,
        title: s.tab.title || s.tab.url,
        time: s.tab.lastAccessed || s.lastModified || 0,
      });
    } else if (s && s.window && Array.isArray(s.window.tabs)) {
      for (const t of s.window.tabs) {
        if (t && t.url) {
          out.push({
            url: t.url,
            title: t.title || t.url,
            time: s.window.lastModified || t.lastAccessed || 0,
          });
        }
      }
    }
  }
  return out;
}

/**
 * Merge visited history rows and recently-closed rows for the chosen filter
 * ("visited" | "closed" | "both"), newest first.
 */
export function buildHistoryRows({ visited = [], closed = [], filter = "both" }) {
  const rows = [];
  if (filter !== "closed") {
    for (const v of visited) {
      rows.push({
        url: v.url || "",
        title: v.title || v.url || "",
        time: v.lastVisitTime || 0,
        kind: "visited",
      });
    }
  }
  if (filter !== "visited") {
    for (const c of closed) {
      rows.push({ url: c.url || "", title: c.title || c.url || "", time: c.time || 0, kind: "closed" });
    }
  }
  rows.sort((a, b) => (b.time || 0) - (a.time || 0));
  return rows;
}

/** Group history rows by local day (newest day first). */
export function historyGroups(rows, now = Date.now()) {
  return groupByDay(rows, (r) => r.time, now);
}

/** Text filter over history rows (tokens AND over title/url). */
export function filterHistory(rows, query) {
  if (!String(query || "").trim()) return rows;
  return rows.filter((r) => tokensMatch(query, r.title, r.url));
}

/** Text filter over open tabs (tokens AND over title/url). */
export function filterTabs(tabs, query) {
  if (!String(query || "").trim()) return tabs;
  return tabs.filter((t) => tokensMatch(query, t.title || "", t.url || ""));
}

/**
 * Order tabs by window (current window first, then first-appearance order),
 * tabs sorted by index. Returns one entry per window:
 *   { windowId, label, tabs, solo }
 * label follows QBF's windowLabel: a custom name when set, else "Window N"
 * (or just "Window" when there is a single window). `solo` marks the
 * one-window case (QBF draws no header then — a fold with no header could not
 * be reopened).
 *
 * opts: { customNames?: {[wid]: string}, currentWindowId?: number }
 */
export function groupTabsByWindow(tabs, opts = {}) {
  const customNames = opts.customNames || {};
  const order = [];
  const map = new Map();
  for (const t of tabs || []) {
    if (!map.has(t.windowId)) {
      map.set(t.windowId, []);
      order.push(t.windowId);
    }
    map.get(t.windowId).push(t);
  }
  // current window first (QBF: activeWinId moved to front)
  if (opts.currentWindowId != null) {
    const ai = order.indexOf(opts.currentWindowId);
    if (ai > 0) {
      order.splice(ai, 1);
      order.unshift(opts.currentWindowId);
    }
  }
  for (const wid of order) {
    map.get(wid).sort((a, b) => (a.index || 0) - (b.index || 0));
  }
  const total = order.length;
  return order.map((wid, i) => ({
    windowId: wid,
    label: customNames[String(wid)] || (total > 1 ? "Window " + (i + 1) : "Window"),
    tabs: map.get(wid),
    solo: total <= 1,
  }));
}

/**
 * Drop windowCustomNames entries whose window ids are no longer live
 * (Firefox hands out window ids per session, so imported/stale ids must not
 * rename today's windows). Returns a new object; unchanged when nothing stale.
 *
 * names: {[id]: string}; liveWindowIds: number[]
 */
export function pruneWindowNames(names, liveWindowIds) {
  const live = new Set((liveWindowIds || []).map((x) => String(x)));
  const out = {};
  let changed = false;
  for (const [k, v] of Object.entries(names || {})) {
    if (live.has(k)) out[k] = v;
    else changed = true;
  }
  return changed ? out : names;
}

/**
 * Attach tab-group titles/colors to tab rows for display. Pure join:
 * groups: [{id, title, color}]; tabs: [{groupId}] -> each tab gains
 * .group = {title, color} when its groupId matches a named group.
 * Returns a new array (the input is untouched).
 */
export function decorateTabGroups(tabs, groups) {
  const byId = new Map();
  for (const g of groups || []) {
    if (g && g.id != null) byId.set(g.id, { title: g.title || "Group", color: g.color || "" });
  }
  return (tabs || []).map((t) => {
    const g = t && t.groupId != null && t.groupId !== -1 ? byId.get(t.groupId) : null;
    return g ? { ...t, group: g } : t;
  });
}

