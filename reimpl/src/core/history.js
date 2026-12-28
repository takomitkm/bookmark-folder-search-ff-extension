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

/** Order tabs by window (first appearance order) then by tab index. */
export function groupTabsByWindow(tabs) {
  const order = [];
  const map = new Map();
  for (const t of tabs || []) {
    if (!map.has(t.windowId)) {
      map.set(t.windowId, []);
      order.push(t.windowId);
    }
    map.get(t.windowId).push(t);
  }
  for (const wid of order) {
    map.get(wid).sort((a, b) => (a.index || 0) - (b.index || 0));
  }
  return order.map((wid, i) => ({
    windowId: wid,
    label: "Window " + (i + 1),
    tabs: map.get(wid),
  }));
}
