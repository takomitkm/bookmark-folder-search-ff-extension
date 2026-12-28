// QBF reimplementation — Quick Save popup.
// Flow: pick a folder (search over the bookmarks tree), Enter saves the
// active tab into it; duplicates move/rename instead of copying.

import { isSaveableUrl, normalizeUrl } from "./core/util.js";
import { rankFolders } from "./core/search.js";
import { decideSave, applySave } from "./core/save.js";
import { UndoStack, reverseAction } from "./core/undo.js";
import {
  pushRecentFolder,
  bumpUsage,
  pickGuessFolder,
  saveIsFresh,
} from "./core/store.js";
import {
  SETTINGS_DEFAULTS,
  validateSettings,
  pinnedRowIds,
  recentBandIds,
  effectiveHome,
  effectiveQuickSaveCloseDelay,
} from "./core/settings.js";

const $ = (id) => document.getElementById(id);
const el = {
  title: $("title"),
  urlBtn: $("urlBtn"),
  urlRow: $("urlRow"),
  urlInput: $("urlInput"),
  search: $("search"),
  list: $("list"),
  status: $("status"),
  undoBtn: $("undoBtn"),
  saveBtn: $("saveBtn"),
};

const api = {
  create: (d) => browser.bookmarks.create(d),
  update: (id, c) => browser.bookmarks.update(id, c),
  move: (id, d) => browser.bookmarks.move(id, d),
  remove: (id) => browser.bookmarks.remove(id),
};

const state = {
  tab: null,
  folders: [],
  byId: new Map(),
  recent: [],
  usage: {},
  home: null,
  homePinIndex: 0,
  quickLinks: [],
  settings: { ...SETTINGS_DEFAULTS },
  list: [],
  sel: 0,
  preferredId: null,
  existing: [],
  undo: new UndoStack(20),
  nbmMode: false,
  saving: false,
  armedId: null, // second-Return confirm state
};

function setStatus(text, kind = "") {
  el.status.textContent = text || "";
  el.status.className = "status-text" + (kind ? " " + kind : "");
}

function shortPath(folder) {
  return folder ? (folder.path || folder.title || "") : "";
}

function folderForSave() {
  return state.list[state.sel] || null;
}

function defaultList() {
  // QBF's Quick Save default list: the pinned band (Home at homePinIndex +
  // quickLinks, Home and first pins first), then the first 3 recents that are
  // not pinned, then everything else if there is nothing else at all.
  const folders = state.folders.length ? state.folders : [];
  const home = effectiveHome(state.home, folders);
  const band = pinnedRowIds(state.quickLinks, home, folders, state.homePinIndex);
  const recents = recentBandIds(state.recent, band, folders);
  const out = [];
  const seen = new Set();
  const add = (id) => {
    if (seen.has(id)) return;
    const f = state.byId.get(id);
    if (f) {
      seen.add(id);
      out.push(f);
    }
  };
  for (const id of band) add(id);
  for (const id of recents) add(id);
  if (state.preferredId) add(state.preferredId);
  if (!out.length) return state.folders.slice(0, 200);
  return out;
}

function render() {
  const q = el.search.value.trim();
  let list;
  if (q) {
    list = rankFolders(q, state.folders, state.usage)
      .slice(0, 50)
      .map((r) => r.folder);
  } else {
    list = defaultList();
  }
  state.list = list;
  if (state.sel < 0 || state.sel >= list.length) state.sel = 0;
  el.list.textContent = "";
  if (!list.length) {
    const d = document.createElement("div");
    d.className = "empty";
    d.textContent = q ? "No folders match" : "No folders";
    el.list.appendChild(d);
    return;
  }
  const frag = document.createDocumentFragment();
  const home = effectiveHome(state.home, state.folders);
  const band = new Set(pinnedRowIds(state.quickLinks, home, state.folders, state.homePinIndex));
  const recents = new Set(recentBandIds(state.recent, [...band], state.folders));
  list.forEach((f, i) => {
    const row = document.createElement("div");
    let cls = "row" + (i === state.sel ? " selected" : "");
    if (band.has(f.id)) cls += " band-row pinned-row";
    else if (recents.has(f.id)) cls += " band-row recent-row";
    row.className = cls;
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", i === state.sel ? "true" : "false");
    row.dataset.id = f.id;
    row.dataset.idx = String(i);
    if (home && f.id === home.id) row.dataset.home = "1";
    row.title = f.path || f.title || "";
    const name = document.createElement("span");
    name.className = "row-name";
    const homeMark = home && f.id === home.id ? "⌂ " : "";
    name.textContent = homeMark + (f.title || "(untitled folder)");
    const meta = document.createElement("span");
    meta.className = "row-meta";
    meta.textContent = shortPath(f);
    row.appendChild(name);
    row.appendChild(meta);
    frag.appendChild(row);
  });
  el.list.appendChild(frag);
  const cur = el.list.querySelector(".row.selected");
  if (cur) cur.scrollIntoView({ block: "nearest" });
}

function moveSel(delta) {
  if (!state.list.length) return;
  state.sel = Math.max(0, Math.min(state.list.length - 1, state.sel + delta));
  const f = state.list[state.sel];
  state.preferredId = f ? f.id : state.preferredId;
  render();
}

async function freshLastSave() {
  try {
    const got = await browser.storage.session.get("lastSave");
    const rec = got && got.lastSave;
    if (rec && saveIsFresh(rec)) return rec;
  } catch {
    // storage.session unavailable — no cross-open undo
  }
  return null;
}

async function updateUndoBtn() {
  const hasStack = state.undo.size > 0;
  const rec = hasStack ? null : await freshLastSave();
  el.undoBtn.hidden = !(hasStack || rec);
}

async function doUndo() {
  let action = state.undo.pop();
  let fromSession = false;
  if (!action) {
    const rec = await freshLastSave();
    if (!rec) {
      setStatus("Nothing to undo");
      await updateUndoBtn();
      return;
    }
    action = { ...rec };
    delete action.url;
    delete action.time;
    fromSession = true;
  }
  try {
    await reverseAction(api, action);
    if (fromSession) {
      try {
        await browser.storage.session.remove("lastSave");
      } catch {
        // ignore
      }
    }
    setStatus("Undone", "ok");
  } catch (e) {
    setStatus("Couldn't undo. " + (e && e.message ? e.message : String(e)), "err");
    state.undo.push(action);
  }
  await updateUndoBtn();
}

async function doSave(keepOpen) {
  if (state.saving) return;
  const folder = folderForSave();
  if (!folder || !folder.id) {
    setStatus("Choose a folder first", "err");
    return;
  }
  let url = state.tab ? state.tab.url || "" : "";
  if (state.nbmMode) {
    const u = normalizeUrl(el.urlInput.value);
    if (!u) {
      setStatus("Enter a valid URL", "err");
      el.urlInput.focus();
      return;
    }
    url = u;
  }
  if (!isSaveableUrl(url)) {
    setStatus("This page cannot be bookmarked", "err");
    return;
  }
  const title = (el.title.value.trim() || (state.tab && state.tab.title) || "Untitled");
  state.saving = true;
  let saved = false;
  try {
    let existing = state.existing;
    if (state.nbmMode) {
      try {
        existing = await browser.bookmarks.search({ url });
      } catch {
        existing = [];
      }
    }
    const plan = decideSave({ existing, folderId: folder.id, title });
    const res = await applySave(api, plan, { folderId: folder.id, title, url });
    const where = shortPath(folder);
    if (res.action === "noop") {
      setStatus("Already saved in " + where, "ok");
    } else {
      state.undo.push(res.undo);
      const recent = pushRecentFolder(state.recent, folder.id, folder.path || "");
      const usage = bumpUsage(state.usage, folder.id);
      state.recent = recent;
      state.usage = usage;
      try {
        await browser.storage.local.set({ recentFolders: recent, folderUsageCounts: usage });
      } catch {
        // storage failure must not hide the save result
      }
      try {
        await browser.storage.session.set({ lastSave: { ...res.undo, url, time: Date.now() } });
      } catch {
        // no cross-open undo without storage.session
      }
      state.existing = existing.concat([
        { id: res.bookmarkId, parentId: folder.id, title, url },
      ]);
      state.preferredId = folder.id;
      setStatus("Saved in " + where, "ok");
      saved = true;
    }
    await updateUndoBtn();
  } catch (e) {
    setStatus("Couldn't save. " + (e && e.message ? e.message : String(e)), "err");
  } finally {
    state.saving = false;
  }
  if (saved && !keepOpen) {
    const delay = effectiveQuickSaveCloseDelay(state.settings.qsCloseDelay);
    if (delay === 0) {
      setTimeout(() => globalThis.close(), 120);
    } else {
      setTimeout(() => globalThis.close(), delay);
    }
  }
}

function setNbm(on) {
  state.nbmMode = on;
  el.urlRow.hidden = !on;
  el.urlBtn.classList.toggle("active", on);
  el.urlBtn.setAttribute("aria-pressed", String(on));
  if (on) {
    el.urlInput.focus();
    el.urlInput.select();
  } else {
    el.search.focus();
  }
}

let fetchTimer = null;
function onUrlInput() {
  clearTimeout(fetchTimer);
  fetchTimer = setTimeout(async () => {
    const u = normalizeUrl(el.urlInput.value);
    if (!u) return;
    const before = el.title.value;
    const tabTitle = (state.tab && state.tab.title) || "";
    if (before.trim() && before !== tabTitle) return;
    try {
      const r = await browser.runtime.sendMessage({ type: "qbf:fetchTitle", url: u });
      if (r && r.ok && r.title) el.title.value = r.title;
    } catch {
      // title fetch is best effort
    }
  }, 600);
}

function bind() {
  el.search.addEventListener("input", () => {
    state.sel = 0;
    render();
  });
  el.search.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      moveSel(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      moveSel(-1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (state.settings.qsEnterAutoSave) {
        doSave(e.shiftKey);
        return;
      }
      // "Confirm with a second Return": first Enter chooses, second saves
      const f = state.list[state.sel];
      if (f && state.armedId === f.id) {
        state.armedId = null;
        doSave(e.shiftKey);
      } else if (f) {
        state.armedId = f.id;
        state.preferredId = f.id;
        setStatus("Save in " + shortPath(f) + " — Enter again to save");
        render();
      }
    }
  });
  el.list.addEventListener("click", (e) => {
    const row = e.target.closest(".row");
    if (!row) return;
    state.sel = Number(row.dataset.idx);
    const f = state.list[state.sel];
    if (f) {
      state.preferredId = f.id;
      state.armedId = null; // a click is an explicit choice
    }
    render();
  });
  el.list.addEventListener("dblclick", (e) => {
    const row = e.target.closest(".row");
    if (!row) return;
    state.sel = Number(row.dataset.idx);
    doSave(false);
  });
  el.saveBtn.addEventListener("click", (e) => doSave(e.shiftKey));
  el.undoBtn.addEventListener("click", () => doUndo());
  el.urlBtn.addEventListener("click", () => setNbm(!state.nbmMode));
  el.urlInput.addEventListener("input", onUrlInput);
  el.urlInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      doSave(e.shiftKey);
    }
  });
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
      const t = e.target;
      if (t && t.tagName === "INPUT" && t.value) return; // native text undo
      e.preventDefault();
      doUndo();
      return;
    }
    if (e.key === "Escape") {
      if (state.nbmMode) {
        e.preventDefault();
        setNbm(false);
      } else {
        globalThis.close();
      }
      return;
    }
    const t = e.target;
    if (t === el.search || t === el.list || t === document.body) {
      if (e.key === "ArrowDown" && t !== el.search) {
        e.preventDefault();
        moveSel(1);
      } else if (e.key === "ArrowUp" && t !== el.search) {
        e.preventDefault();
        moveSel(-1);
      }
    }
  });
}

async function init() {
  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    state.tab = tab || null;
  } catch {
    state.tab = null;
  }
  try {
    const idx = await browser.runtime.sendMessage({ type: "qbf:getIndex" });
    state.folders = (idx && idx.folders) || [];
  } catch {
    state.folders = [];
  }
  state.byId = new Map(state.folders.map((f) => [f.id, f]));

  try {
    const stored = await browser.storage.local.get([
      "recentFolders",
      "folderUsageCounts",
      "homeFolder",
      "homePinIndex",
      "quickLinks",
      ...Object.keys(SETTINGS_DEFAULTS),
    ]);
    state.recent = stored.recentFolders || [];
    state.usage = stored.folderUsageCounts || {};
    state.home = stored.homeFolder || null;
    state.homePinIndex = typeof stored.homePinIndex === "number" && stored.homePinIndex >= 0
      ? stored.homePinIndex
      : 0;
    state.quickLinks = Array.isArray(stored.quickLinks) ? stored.quickLinks : [];
    const validated = validateSettings(stored);
    for (const [k, v] of Object.entries(validated)) state.settings[k] = v;
  } catch {
    // defaults above are fine
  }

  if (state.tab && state.tab.title) el.title.value = state.tab.title;

  if (state.tab && state.tab.url && isSaveableUrl(state.tab.url)) {
    try {
      state.existing = await browser.bookmarks.search({ url: state.tab.url });
    } catch {
      state.existing = [];
    }
  }

  state.preferredId = pickGuessFolder({
    folders: state.folders,
    existingBookmark: state.existing[0] || null,
    recentFolders: state.recent,
    usageCounts: state.usage,
    homeFolder: state.home,
  });

  render();
  if (state.preferredId && state.list.length) {
    const i = state.list.findIndex((f) => f.id === state.preferredId);
    if (i >= 0) {
      state.sel = i;
      render();
    }
  }
  bind();
  await updateUndoBtn();
  if (state.tab && state.tab.url && !isSaveableUrl(state.tab.url)) {
    setStatus("This page cannot be bookmarked", "err");
  } else if (!state.list.length) {
    setStatus("Type to search folders");
  }
  el.search.focus();
}

init();
