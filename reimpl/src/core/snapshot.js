// Snapshot / backup: schedule math, cadence throttling, retention pruning,
// and the Netscape Bookmark HTML export format (pure functions only; the
// alarms/download wiring lives in background.js / window.js).
//
// QBF's semantics (phase3 §8): alarm "qbf-snapshot" fires daily at
// snapshotTime; a startup catch-up re-runs the capture and the cadence guard
// decides whether one is due; snapshots are stored as
// qbfSnapshot_<stamp>.html (+ optional qbfSnapshotSettings_<stamp>.json),
// pruned to snapshotRetention (1-30) by lexicographic key order; no restore
// code — the HTML is handed to Firefox's own import.

import { exportStamp } from "./settings.js";

export const SNAPSHOT_ALARM_NAME = "qbf-snapshot";
export const SNAPSHOT_HTML_PREFIX = "qbfSnapshot_";
export const SNAPSHOT_SETTINGS_PREFIX = "qbfSnapshotSettings_";

/** Cadence floors in hours: daily/weekly/monthly throttle windows (QBF: -1h). */
export const CADENCE_FLOOR_HOURS = {
  daily: 23,
  weekly: 167,
  monthly: 671,
};

/**
 * Is a capture due? schedule off -> never; snapshotLastRun empty -> yes;
 * otherwise elapsed hours must have passed the schedule's floor.
 */
export function isCaptureDue(settings, now = Date.now()) {
  const schedule = settings && settings.snapshotSchedule;
  if (!schedule || schedule === "off") return false;
  const last = settings.snapshotLastRun;
  if (!last) return true;
  const t = new Date(last).getTime();
  if (Number.isNaN(t)) return true;
  const floor = CADENCE_FLOOR_HOURS[schedule];
  if (!floor) return true; // unknown schedule string: don't silently skip
  return (now - t) / 3600000 >= floor;
}

/**
 * Next alarm fire time (ms epoch) for a daily alarm at snapshotTime:
 * today at HH:MM, or tomorrow when that is already past.
 */
export function nextAlarmTime(snapshotTime, now = new Date()) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(snapshotTime || "03:00"));
  const h = m ? Math.min(23, Number(m[1]) || 0) : 3;
  const min = m ? Math.min(59, Number(m[2]) || 0) : 0;
  const when = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, min, 0, 0);
  if (when.getTime() <= now.getTime()) when.setDate(when.getDate() + 1);
  return when.getTime();
}

/** Clamp retention to 1..30; non-finite input returns the fallback. */
export function retentionClamp(value, fallback = 3) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(30, n));
}

/**
 * The Netscape Bookmark HTML for a bookmarks.getTree() result.
 * Root-level containers (menu/toolbar/unfiled/mobile) become <H3> folders;
 * separators become <HR>; dates are epoch seconds.
 */
export function buildNetscapeHtml(tree) {
  const lines = [
    "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
    "<!-- This is an automatically generated file.",
    "     It will be read and overwritten.",
    "     DO NOT EDIT! -->",
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    "<TITLE>Bookmarks</TITLE>",
    "<H1>Bookmarks Menu</H1>",
    "",
  ];
  const esc = (s) => String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
  const roots = Array.isArray(tree) ? tree : [tree];
  const visit = (node, indent) => {
    if (!node) return;
    const pad = "    ".repeat(indent);
    const isFolder = !!(node.children || node.type === "folder");
    if (node.type === "separator") {
      lines.push(pad + "<HR>");
      return;
    }
    if (isFolder) {
      const addDate = node.dateAdded ? Math.floor(node.dateAdded / 1000) : "";
      const lastMod = node.dateGroupModified ? Math.floor(node.dateGroupModified / 1000) : "";
      // invisible roots render no header of their own
      const invisible = node.parentId == null && node.id === (roots[0] && roots[0].id);
      if (!invisible) {
        let attrs = "";
        if (addDate) attrs += ' ADD_DATE="' + addDate + '"';
        if (lastMod) attrs += ' LAST_MODIFIED="' + lastMod + '"';
        if (node.id === "toolbar_____") attrs += ' PERSONAL_TOOLBAR_FOLDER="true"';
        if (node.id === "unfiled_____") attrs += ' UNFILED_BOOKMARKS_FOLDER="true"';
        lines.push(pad + "<DT><H3" + attrs + ">" + esc(node.title) + "</H3>");
      }
      lines.push(pad + "<DL><p>");
      for (const c of node.children || []) visit(c, indent + 1);
      lines.push(pad + "</DL><p>");
      return;
    }
    if (node.url) {
      const addDate = node.dateAdded ? Math.floor(node.dateAdded / 1000) : "";
      let attrs = ' HREF="' + esc(node.url) + '"';
      if (addDate) attrs += ' ADD_DATE="' + addDate + '"';
      lines.push(pad + "<DT><A" + attrs + ">" + esc(node.title) + "</A>");
    }
  };
  for (const root of roots) {
    if (!root) continue;
    if (root.parentId == null && (root.id === "0" || root.id === "root________")) {
      for (const c of root.children || []) visit(c, 0);
    } else {
      visit(root, 0);
    }
  }
  return lines.join("\n");
}

/**
 * Wrap an exported settings JSON into QBF's base64 HTML comment
 * (<!--QBF-SETTINGS-START ... QBF-SETTINGS-END-->), appended to the html.
 */
export function appendSettingsBundle(html, settingsJson) {
  let b64 = "";
  try {
    // UTF-8-safe base64 (btoa alone mangles non-ASCII)
    const bytes = new TextEncoder().encode(String(settingsJson));
    let bin = "";
    for (const byte of bytes) bin += String.fromCharCode(byte);
    b64 = btoa(bin);
  } catch {
    return html;
  }
  return html + "\n<!--QBF-SETTINGS-START\n" + b64 + "\nQBF-SETTINGS-END-->\n";
}

/**
 * Storage keys for one snapshot: { htmlKey, settingsKey|null, stamp }.
 */
export function snapshotKeys(stamp, bundleSettings) {
  return {
    htmlKey: SNAPSHOT_HTML_PREFIX + stamp + ".html",
    settingsKey: bundleSettings ? SNAPSHOT_SETTINGS_PREFIX + stamp + ".json" : null,
    stamp,
  };
}

/**
 * Which keys to prune when there are more html snapshots than `retention`.
 * Lexicographic order on the date-prefixed stamp (zero-padded fields make
 * that roughly chronological). Each pruned html also removes its bundled
 * settings key when present. Returns an array of storage keys to remove.
 */
export function pruneKeys(allKeys, retention, nowStampsExcluded = []) {
  const keep = Number.isFinite(retention) ? Math.max(1, Math.min(30, retention)) : 3;
  const entries = (allKeys || [])
    .filter((k) => typeof k === "string"
      && k.startsWith(SNAPSHOT_HTML_PREFIX)
      && k.endsWith(".html")
      && !nowStampsExcluded.includes(k));
  const remove = [];
  if (entries.length <= keep) return remove;
  entries.sort();
  for (const k of entries.slice(0, entries.length - keep)) {
    remove.push(k);
    const stamp = k.slice(SNAPSHOT_HTML_PREFIX.length, k.length - ".html".length);
    const sKey = SNAPSHOT_SETTINGS_PREFIX + stamp + ".json";
    if ((allKeys || []).includes(sKey)) remove.push(sKey);
  }
  return remove;
}

/** File name for an exported bookmarks HTML (Data group "Bookmarks Export…"). */
export function bookmarksExportName(now = new Date()) {
  return exportStamp(now) + " - QBF Bookmarks.html";
}
