// QBF reimplementation — background (MV3 event page, ES module).
// Responsibilities: folder index cache (getTree), bookmark change invalidation,
// title fetching for a pasted URL.

import { flattenTree } from "./core/paths.js";
import { titleFromHtml } from "./core/util.js";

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
  return undefined;
});
