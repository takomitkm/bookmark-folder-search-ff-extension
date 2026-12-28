// QBF reimplementation — background (MV3 event page, ES module).
// Responsibilities: folder index cache (getTree), bookmark change invalidation,
// title fetching for a pasted URL.

import { flattenTree } from "./core/paths.js";
import { titleFromHtml } from "./core/util.js";
import {
  SNAPSHOT_ALARM_NAME,
  isCaptureDue,
  nextAlarmTime,
  retentionClamp,
  buildNetscapeHtml,
  appendSettingsBundle,
  snapshotKeys,
  pruneKeys,
} from "./core/snapshot.js";
import { exportStamp } from "./core/settings.js";

const REBUILD_DEBOUNCE_MS = 500;
const TITLE_TIMEOUT_MS = 8000;
const TITLE_MAX_BYTES = 64 * 1024;

/** @type {{ts: number, folders: Array<{id:string,title:string,parentId:string,path:string}>}|null} */
let folderCache = null;
let rebuildTimer = null;

async function buildIndex() {
  const tree = await browser.bookmarks.getTree();
  const flat = flattenTree(tree);
  folderCache = {
    ts: Date.now(),
    folders: flat.folders.map((f) => ({
      id: f.id,
      title: f.title,
      parentId: f.parentId,
      path: f.path,
    })),
  };
  return folderCache;
}

function scheduleRebuild() {
  if (rebuildTimer) return;
  rebuildTimer = setTimeout(async () => {
    rebuildTimer = null;
    try {
      await buildIndex();
    } catch (e) {
      console.warn("qbf-reimpl: index rebuild failed", e);
    }
  }, REBUILD_DEBOUNCE_MS);
}

for (const ev of ["onCreated", "onChanged", "onMoved", "onRemoved"]) {
  try {
    browser.bookmarks[ev].addListener(scheduleRebuild);
  } catch {
    // event missing in this Firefox — ignore
  }
}

async function getIndex(force = false) {
  if (!folderCache || force) await buildIndex();
  return folderCache;
}

/** Fetch a page and extract <title> / og:title, capped in time and bytes. */
async function fetchTitleForUrl(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TITLE_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: ctl.signal,
      redirect: "follow",
      credentials: "omit",
    });
    if (!res.ok) return "";
    const ct = res.headers.get("content-type") || "";
    const m = /charset=([^;\s]+)/i.exec(ct);
    let decoder;
    try {
      decoder = new TextDecoder(m ? m[1].replace(/["']/g, "") : "utf-8");
    } catch {
      decoder = new TextDecoder("utf-8");
    }
    const reader = res.body.getReader();
    let text = "";
    let bytes = 0;
    while (bytes < TITLE_MAX_BYTES) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      text += decoder.decode(value, { stream: true });
      if (/<\/title>/i.test(text) || /<\/head>/i.test(text)) break;
    }
    try {
      await reader.cancel();
    } catch {
      // stream already closed
    }
    return titleFromHtml(text).slice(0, 300);
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
}

browser.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return undefined;
  if (msg.type === "qbf:getIndex") {
    getIndex(Boolean(msg.force))
      .then((idx) => sendResponse({ ok: true, ts: idx.ts, folders: idx.folders }))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg.type === "qbf:fetchTitle") {
    fetchTitleForUrl(msg.url)
      .then((title) => sendResponse({ ok: true, title }))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg.type === "qbf:openWindow") {
    toggleQBFWindow()
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg.type === "qbf:devOpenPage") {
    // Dev/verification hook: open one of the extension's own pages as a tab so
    // BiDi can drive its DOM (HANDOFF §5.2). Harmless in production use.
    const page = msg.page === "quicksave" ? "quicksave.html" : "window.html";
    try {
      const t = browser.tabs.create({ url: browser.runtime.getURL(page), active: false });
      t.then((tab) => sendResponse({ ok: true, tabId: tab && tab.id }))
        .catch((e) => sendResponse({ ok: false, error: String(e) }));
    } catch (e) {
      sendResponse({ ok: false, error: String(e) });
    }
    return true;
  }
  if (msg.type === "qbf:snapshotNow") {
    // Settings > "Snapshot now": force a capture regardless of the cadence guard
    captureSnapshotNow({ force: true })
      .then((stamp) => sendResponse({ ok: true, stamp }))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg.type === "qbf:rescheduleAlarm") {
    rearmSnapshotAlarm()
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  return undefined;
});

// ------------------------------------------------------------ QBF main window

async function findQBFWindow() {
  const href = browser.runtime.getURL("window.html");
  try {
    const wins = await browser.windows.getAll({ populate: true, windowTypes: ["popup"] });
    for (const w of wins) {
      for (const t of w.tabs || []) {
        if ((t.url || "").startsWith(href)) return w.id;
      }
    }
  } catch {
    // fall through: no window found
  }
  return null;
}

async function createQBFWindow() {
  let bounds = {};
  try {
    const stored = await browser.storage.local.get("qbfWindowBounds");
    bounds = stored.qbfWindowBounds || {};
  } catch {
    bounds = {};
  }
  const opts = {
    url: browser.runtime.getURL("window.html"),
    type: "popup",
    width: Math.max(460, Number(bounds.width) || 460),
    height: Math.max(360, Number(bounds.height) || 720),
  };
  if (Number.isFinite(bounds.left)) opts.left = bounds.left;
  if (Number.isFinite(bounds.top)) opts.top = bounds.top;
  return browser.windows.create(opts);
}

async function toggleQBFWindow() {
  const id = await findQBFWindow();
  if (id == null) {
    await createQBFWindow();
    return;
  }
  try {
    const w = await browser.windows.get(id);
    if (w && w.focused) await browser.windows.remove(id);
    else await browser.windows.update(id, { focused: true });
  } catch {
    await browser.windows.remove(id).catch(() => {});
  }
}

browser.commands.onCommand.addListener((cmd) => {
  if (cmd === "toggle-qbf") {
    toggleQBFWindow().catch((e) => console.warn("qbf-reimpl:", e));
  }
});

browser.menus.onClicked.addListener((info) => {
  if (info.menuItemId === "qbf-open-full") {
    toggleQBFWindow().catch((e) => console.warn("qbf-reimpl:", e));
  }
});

// ------------------------------------------------------------ snapshots / backup

/**
 * Capture a snapshot now (background path). Reads the snapshot settings,
 * builds the Netscape HTML, stores it (plus optional bundled settings JSON),
 * stamps snapshotLastRun, prunes beyond retention and best-effort
 * auto-downloads when snapshotAutoDownload is on. `force` bypasses the
 * cadence guard (Settings > "Snapshot now").
 */
async function captureSnapshotNow({ force = false } = {}) {
  const settings = await browser.storage.local.get([
    "snapshotSchedule",
    "snapshotRetention",
    "snapshotBundleSettings",
    "snapshotLastRun",
    "snapshotAutoDownload",
  ]);
  if (!force && !isCaptureDue(settings)) return null;
  const tree = await browser.bookmarks.getTree();
  let html = buildNetscapeHtml(tree);
  let settingsJson = null;
  if (settings.snapshotBundleSettings) {
    settingsJson = JSON.stringify(settings, null, 2);
    html = appendSettingsBundle(html, settingsJson);
  }
  const stamp = exportStamp();
  const { htmlKey, settingsKey } = snapshotKeys(stamp, !!settingsJson);
  const record = { [htmlKey]: html, snapshotLastRun: new Date().toISOString() };
  if (settingsKey) record[settingsKey] = settingsJson;
  await browser.storage.local.set(record);
  if (settings.snapshotAutoDownload) {
    try {
      await autoDownloadSnapshot(html, stamp);
    } catch {
      // auto-download is best effort
    }
  }
  await pruneSnapshots(retentionClamp(settings.snapshotRetention));
  return stamp;
}

async function autoDownloadSnapshot(html, stamp) {
  const has = await browser.permissions.contains({ permissions: ["downloads"] });
  const filename = stamp + " - QBF Bookmarks.html";
  const datePart = stamp.split(",")[0];
  const subPath = "QBF Exports/" + datePart + "/" + filename;
  const blobUrl = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  try {
    if (has && browser.downloads && browser.downloads.download) {
      await browser.downloads.download({ url: blobUrl, filename: subPath, saveAs: false });
      setTimeout(() => {
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {
          // already revoked
        }
      }, 5000);
      return;
    }
    throw new Error("downloads permission missing");
  } catch (e) {
    try {
      URL.revokeObjectURL(blobUrl);
    } catch {
      // already revoked
    }
    throw e; // callers decide the fallback (anchor download needs a DOM)
  }
}

/** Prune stored snapshots beyond retention (oldest by key order). */
async function pruneSnapshots(retention) {
  const all = await browser.storage.local.get(null);
  const remove = pruneKeys(Object.keys(all), retention);
  if (remove.length) await browser.storage.local.remove(remove);
}

/** (Re)arm the daily alarm from the stored schedule. */
async function rearmSnapshotAlarm() {
  const { snapshotSchedule, snapshotTime } = await browser.storage.local.get([
    "snapshotSchedule",
    "snapshotTime",
  ]);
  await browser.alarms.clear(SNAPSHOT_ALARM_NAME);
  if (!snapshotSchedule || snapshotSchedule === "off") return;
  await browser.alarms.create(SNAPSHOT_ALARM_NAME, {
    when: nextAlarmTime(snapshotTime),
    periodInMinutes: 24 * 60,
  });
}

/** Startup/install catch-up: let the cadence guard decide. */
function catchUpMissedSnapshot() {
  setTimeout(() => {
    captureSnapshotNow().catch((e) => console.warn("qbf-reimpl: snapshot catch-up failed", e));
  }, 5000);
}

if (browser.alarms) {
  browser.alarms.onAlarm.addListener((alarm) => {
    if (!alarm || alarm.name !== SNAPSHOT_ALARM_NAME) return;
    captureSnapshotNow().catch((e) => console.warn("qbf-reimpl: snapshot alarm failed", e));
  });
  // safety net for the event-page lifecycle: arm only when nothing is set
  browser.alarms.get(SNAPSHOT_ALARM_NAME).then((existing) => {
    if (!existing) rearmSnapshotAlarm().catch(() => {});
  }).catch(() => {});
}

browser.runtime.onInstalled.addListener(() => {
  try {
    browser.menus.create({
      id: "qbf-open-full",
      title: "Open Quick Bookmark Filer",
      contexts: ["action"],
    });
  } catch (e) {
    console.warn("qbf-reimpl: menus.create failed", e);
  }
  rearmSnapshotAlarm().catch((e) => console.warn("qbf-reimpl: alarm arm failed", e));
  catchUpMissedSnapshot();
});

browser.runtime.onStartup.addListener(() => {
  rearmSnapshotAlarm().catch((e) => console.warn("qbf-reimpl: alarm arm failed", e));
  catchUpMissedSnapshot();
});
