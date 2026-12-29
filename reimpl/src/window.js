// QBF reimplementation — main window (Save / Find; Tabs & History in D3).

import { composeTitle, parseTitleTags, isSaveableUrl } from "./core/util.js";
import { flattenTree } from "./core/paths.js";
import { rankFolders, searchBookmarks } from "./core/search.js";
import { decideSave, applySave, decideMultiSave, applyMultiSave } from "./core/save.js";
import { UndoStack, reverseAction } from "./core/undo.js";
import {
  pushRecentFolder,
  bumpUsage,
  pickGuessFolder,
  saveIsFresh,
} from "./core/store.js";
import {
  rangeStart,
  flattenClosedSessions,
  buildHistoryRows,
  historyGroups,
  filterHistory,
  filterTabs,
  groupTabsByWindow,
  pruneWindowNames,
  decorateTabGroups,
} from "./core/history.js";
import {
  SETTINGS_DEFAULTS,
  pinnedRowIds,
  recentBandIds,
  movePin,
  effectiveHome,
  validateSettings,
  buildSettingsExport,
  importSettings,
  exportStamp,
  hhmmToMinutes,
  minutesToHhmm,
} from "./core/settings.js";
import {
  buildNetscapeHtml,
  bookmarksExportName,
} from "./core/snapshot.js";
import {
  folderContentStats,
  rankFoldersForPage,
  guessFolderEnhanced,
} from "./core/recommend.js";

const $ = (id) => document.getElementById(id);
const el = {
  backBtn: $("backBtn"),
  modeBtns: Array.from(document.querySelectorAll(".mode-btn")),
  settingsBtn: $("settingsBtn"),
  titleRow: $("titleRow"),
  title: $("title"),
  tagChips: $("tagChips"),
  search: $("search"),
  scopeSel: $("scopeSel"),
  sortSel: $("sortSel"),
  selectedPath: $("selectedPath"),
  list: $("list"),
  settingsView: $("settingsView"),
  status: $("status"),
  undoBtn: $("undoBtn"),
  removeBtn: $("removeBtn"),
  saveBtn: $("saveBtn"),
};

const api = {
  create: (d) => browser.bookmarks.create(d),
  update: (id, c) => browser.bookmarks.update(id, c),
  move: (id, d) => browser.bookmarks.move(id, d),
  remove: (id) => browser.bookmarks.remove(id),
};

const state = {
  mode: "save",
  nodes: [],
  byId: new Map(),
  folders: [],
  recent: [],
  usage: {},
  home: null,
  homePinIndex: 0,
  quickLinks: [],
  bandsFolded: { pinned: false, recent: false, library: false },
  settings: { ...SETTINGS_DEFAULTS },
  tab: null,
  existing: [],
  selectedFolderId: null,
  list: [], // rendered rows: folders (save) or {node, step, score} (find)
  sel: 0,
  undo: new UndoStack(20),
  tags: [],
  originalTags: "",
  saving: false,
  armedFolderId: null, // "second Return" confirm state (qsEnterAutoSave off)
  alsoTargets: [], // "Also save to" extra folders [{id, path}]
  closeTimer: null,
  // find
  findQuery: "",
  scope: "both",
  sort: "relevance",
  findResults: [],
  // tabs / history
  tabsAll: [],
  tabsGroups: [],
  tabRows: [],
  tabSelection: new Set(), // multi-select for batch save (Tabs mode)
  tabFolds: {}, // { [windowId]: true } folded windows (sessions window value)
  windowNames: {}, // custom window names { [id]: string } (storage.local)
  tabGroupsById: new Map(), // tabGroups.query({}) → id -> {title,color}
  currentWindowId: null,
  bookmarkedUrls: new Set(),
  histAll: [],
  histRows: [],
  histFilter: "both",
  histRange: 7,
  // misc
  findTimer: null,
  boundsTimer: null,
};

function setStatus(text, kind = "") {
  el.status.textContent = text || "";
  el.status.className = "status-text" + (kind ? " " + kind : "");
}

function selectedFolder() {
  if (state.mode !== "save") return null;
  const cur = state.list[state.sel];
  return cur && cur.id ? cur : null;
}

// ------------------------------------------------------------------ index

async function loadIndex() {
  const tree = await browser.bookmarks.getTree();
  const flat = flattenTree(tree);
  state.nodes = flat.nodes;
  state.byId = flat.byId;
  state.folders = flat.folders;
}

async function loadStorage() {
  try {
    const s = await browser.storage.local.get([
      "recentFolders",
      "folderUsageCounts",
      "homeFolder",
      "homePinIndex",
      "quickLinks",
      ...Object.keys(SETTINGS_DEFAULTS),
    ]);
    state.recent = s.recentFolders || [];
    state.usage = s.folderUsageCounts || {};
    state.home = s.homeFolder || null;
    state.homePinIndex = typeof s.homePinIndex === "number" && s.homePinIndex >= 0 ? s.homePinIndex : 0;
    state.quickLinks = Array.isArray(s.quickLinks) ? s.quickLinks : [];
    const validated = validateSettings(s);
    for (const [k, v] of Object.entries(validated)) state.settings[k] = v;
  } catch {
    // defaults already set
  }
}

async function loadContext() {
  try {
    // active tab in a normal browser window; prefer the most recently accessed.
    // Never treat the extension's own pages as the file target (when this
    // window is opened as a plain tab rather than a popup, it would otherwise
    // win the lastAccessed sort and poison the guess).
    const selfOrigin = new URL(browser.runtime.getURL("")).origin;
    const active = await browser.tabs.query({ active: true, windowType: "normal" });
    const usable = active.filter((t) => !(t.url || "").startsWith(selfOrigin + "/"));
    usable.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    state.tab = usable[0] || null;
  } catch {
    state.tab = null;
  }
  state.existing = [];
  if (state.tab && state.tab.url && isSaveableUrl(state.tab.url)) {
    try {
      state.existing = await browser.bookmarks.search({ url: state.tab.url });
    } catch {
      state.existing = [];
    }
  }
  if (state.tab && state.tab.title) {
    setTitleValue(state.tab.title);
  }
}

// ------------------------------------------------------------------ tags

function setTitleValue(text) {
  const parsed = parseTitleTags(text);
  state.tags = parsed.tags;
  state.originalTags = state.tags.join(" ");
  el.title.value = parsed.title;
  renderTagChips();
}

function renderTagChips() {
  el.tagChips.textContent = "";
  for (const tag of state.tags) {
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.textContent = tag;
    const x = document.createElement("button");
    x.type = "button";
    x.className = "chip-x";
    x.textContent = "×";
    x.title = "Remove " + tag;
    x.setAttribute("aria-label", "Remove " + tag);
    x.dataset.tag = tag;
    chip.appendChild(x);
    el.tagChips.appendChild(chip);
  }
}

function commitOpenTag() {
  const v = el.title.value;
  const m = v.match(/(^|\s)#([^\s#]+)\s*$/);
  if (!m) return false;
  const tag = m[2];
  if (tag && !state.tags.includes(tag)) state.tags.push(tag);
  el.title.value = v.slice(0, m.index).replace(/\s+$/, "");
  renderTagChips();
  return true;
}

function composeCurrentTitle() {
  commitOpenTag();
  const base = el.title.value.trim() || (state.tab && state.tab.title) || "Untitled";
  return composeTitle(base, state.tags);
}

el.tagChips.addEventListener("click", (e) => {
  const btn = e.target.closest(".chip-x");
  if (!btn) return;
  state.tags = state.tags.filter((t) => t !== btn.dataset.tag);
  renderTagChips();
});

// ------------------------------------------------------------------ save

function refreshSelectedPath() {
  if (state.mode !== "save") {
    el.selectedPath.hidden = true;
    return;
  }
  const f = selectedFolder();
  if (!f) {
    el.selectedPath.hidden = true;
    return;
  }
  el.selectedPath.hidden = false;
  // QBF's "Also save to" bar: at the second folder the path bar turns into
  // one token per folder with a × that removes it.
  el.selectedPath.textContent = "";
  const main = document.createElement("span");
  main.textContent = "Save to: " + (f.path || f.title);
  el.selectedPath.appendChild(main);
  for (const t of state.alsoTargets) {
    const chip = document.createElement("span");
    chip.className = "chip";
    const name = (t.path || "").split(" > ").pop() || t.path || t.id;
    const label = document.createElement("span");
    label.textContent = "+ " + name;
    label.title = t.path || name;
    chip.appendChild(label);
    const x = document.createElement("button");
    x.type = "button";
    x.className = "chip-x";
    x.textContent = "×";
    x.setAttribute("aria-label", "Remove " + name);
    x.addEventListener("click", () => {
      state.alsoTargets = state.alsoTargets.filter((t2) => t2.id !== t.id);
      refreshSelectedPath();
      refreshActionButtons();
    });
    chip.appendChild(x);
    el.selectedPath.appendChild(chip);
  }
}

function samePageExisting() {
  const f = selectedFolder();
  if (!f) return null;
  return state.existing.find((b) => b.parentId === f.id) || null;
}

function refreshActionButtons() {
  const saveable = !!(state.tab && state.tab.url && isSaveableUrl(state.tab.url));
  const inSave = state.mode === "save";
  const inTabs = state.mode === "tabs";
  const tabPicks = state.tabSelection.size;
  el.saveBtn.hidden = !inSave;
  el.saveBtn.disabled = !saveable || !selectedFolder();
  if (inTabs) {
    el.removeBtn.textContent = "Close tab";
    el.removeBtn.disabled = state.tabRows.length === 0;
    el.removeBtn.hidden = state.tabRows.length === 0;
    // Save button doubles as the batch-saver when tabs are selected
    el.saveBtn.hidden = false;
    el.saveBtn.textContent = tabPicks >= 1
      ? "Save " + tabPicks + " tab" + (tabPicks === 1 ? "" : "s")
      : "Save tabs";
    el.saveBtn.disabled = tabPicks === 0;
    el.titleRow.hidden = true;
    el.search.placeholder = "Filter tabs";
  } else if (inSave) {
    el.saveBtn.textContent = state.alsoTargets.length > 0
      ? "Save to " + (state.alsoTargets.length + 1) + " folders"
      : "Save";
    el.titleRow.hidden = false;
  } else {
    el.saveBtn.hidden = true;
    el.titleRow.hidden = true;
  }
  el.removeBtn.textContent = inTabs ? "Close tab" : "Remove";
  if (!inTabs) {
    el.removeBtn.disabled = false;
    el.removeBtn.hidden = !(inSave && samePageExisting());
  }
  refreshSelectedPath();
}

async function freshLastSave() {
  try {
    const got = await browser.storage.session.get("lastSave");
    const rec = got && got.lastSave;
    if (rec && saveIsFresh(rec)) return rec;
  } catch {
    // storage.session unavailable
  }
  return null;
}

async function updateUndoButton() {
  const hasStack = state.undo.size > 0;
  if (hasStack) {
    el.undoBtn.hidden = false;
    el.undoBtn.disabled = false;
    return;
  }
  const rec = await freshLastSave();
  el.undoBtn.hidden = !rec;
}

async function doUndo() {
  let action = state.undo.pop();
  let fromSession = false;
  if (!action) {
    const rec = await freshLastSave();
    if (!rec) {
      setStatus("Nothing to undo");
      await updateUndoButton();
      return;
    }
    action = { ...rec };
    delete action.url;
    delete action.time;
    fromSession = true;
  }
  try {
    if (action.kind === "close_tab") {
      await browser.tabs.create({ url: action.tab.url, active: false });
    } else if (action.kind === "pins_reorder") {
      await undoPinsReorder(action);
    } else if (action.kind === "home_change") {
      await undoHomeChange(action);
    } else if (action.kind === "settings_reset") {
      await undoSettingsReset(action);
    } else {
      await reverseAction(api, action);
    }
    if (fromSession) {
      try {
        await browser.storage.session.remove("lastSave");
      } catch {
        // ignore
      }
    }
    setStatus("Undone", "ok");
    await afterMutation();
  } catch (e) {
    setStatus("Couldn't undo. " + (e && e.message ? e.message : String(e)), "err");
    state.undo.push(action);
  }
  await updateUndoButton();
}

/** Reload index + existing bookmarks after a write, then repaint. */
async function afterMutation() {
  await loadIndex();
  if (state.tab && state.tab.url && isSaveableUrl(state.tab.url)) {
    try {
      state.existing = await browser.bookmarks.search({ url: state.tab.url });
    } catch {
      state.existing = [];
    }
  }
  state.bookmarkedUrls = new Set(
    state.nodes.filter((n) => n.type === "bookmark" && n.url).map((n) => n.url),
  );
  render();
  if (state.mode === "find" && state.findQuery.trim()) await runFind(state.findQuery);
}

async function doSave(keepOpen) {
  if (state.saving) return;
  if (state.mode !== "save") return;
  const folder = selectedFolder();
  if (!folder) {
    setStatus("Choose a folder first", "err");
    return;
  }
  if (!state.tab || !isSaveableUrl(state.tab.url)) {
    setStatus("This page cannot be bookmarked", "err");
    return;
  }
  const title = composeCurrentTitle();
  const url = state.tab.url;
  state.saving = true;
  let saved = false;
  try {
    // "Also save to" (⌘-clicked folders): one page into several folders.
    // The primary keeps the duplicate-safe semantics; the extra targets get
    // copies unless they already hold the URL (never double-saved).
    const extras = state.alsoTargets.filter((t) => t && t.id && t.id !== folder.id);
    if (extras.length) {
      const existingByUrl = new Map([[url, state.existing]]);
      const plan = decideMultiSave({
        targets: [folder, ...extras],
        urls: [url],
        existingByUrl,
        title,
      });
      const res = await applyMultiSave(api, plan);
      if (res.undo) state.undo.push(res.undo);
      const skipped = plan.skipped.length + res.failed.length;
      if (res.created.length === 0) {
        setStatus("Already saved in " + (folder.path || folder.title), "ok");
      } else if (skipped) {
        setStatus("Saved to " + res.created.length + " of " + (extras.length + 1) + " folders", "ok");
      } else {
        setStatus("Saved to " + (extras.length + 1) + " folders", "ok");
      }
      const recent = pushRecentFolder(state.recent, folder.id, folder.path || "");
      const usage = bumpUsage(state.usage, folder.id);
      state.recent = recent;
      state.usage = usage;
      try {
        await browser.storage.local.set({ recentFolders: recent, folderUsageCounts: usage });
      } catch {
        // ignore storage failures
      }
      state.selectedFolderId = folder.id;
      state.armedFolderId = null;
      state.alsoTargets = [];
      saved = true;
      await afterMutation();
      await updateUndoButton();
    } else {
      const plan = decideSave({ existing: state.existing, folderId: folder.id, title });
      const res = await applySave(api, plan, { folderId: folder.id, title, url });
      if (res.action === "noop") {
        setStatus("Already saved in " + (folder.path || folder.title), "ok");
      } else {
        state.undo.push(res.undo);
        const recent = pushRecentFolder(state.recent, folder.id, folder.path || "");
        const usage = bumpUsage(state.usage, folder.id);
        state.recent = recent;
        state.usage = usage;
        try {
          await browser.storage.local.set({ recentFolders: recent, folderUsageCounts: usage });
        } catch {
          // ignore storage failures
        }
        try {
          await browser.storage.session.set({ lastSave: { ...res.undo, url, time: Date.now() } });
        } catch {
          // ignore
        }
        state.selectedFolderId = folder.id;
        state.armedFolderId = null;
        state.alsoTargets = [];
        setStatus("Saved", "ok");
        saved = true;
      }
      await afterMutation();
      await updateUndoButton();
    }
  } catch (e) {
    setStatus("Couldn't save. " + (e && e.message ? e.message : String(e)), "err");
  } finally {
    state.saving = false;
  }
  if (saved) {
    if (keepOpen) el.search.focus();
    else armAutoClose(state.settings.saveCloseDelay);
  }
}

/**
 * Auto-close after a save (QBF's closer): the window closes `delay` ms after
 * the save unless a key press cancels it first. Any keydown on the document
 * cancels the pending close (one global capture listener).
 */
function armAutoClose(delay) {
  disarmAutoClose();
  const ms = Math.max(0, Math.min(3000, Number(delay) || 0));
  if (ms <= 0) return;
  state.closeTimer = setTimeout(() => {
    state.closeTimer = null;
    globalThis.close();
  }, ms);
  document.addEventListener("keydown", disarmAutoClose, { capture: true, once: true });
}

function disarmAutoClose() {
  if (state.closeTimer) {
    clearTimeout(state.closeTimer);
    state.closeTimer = null;
    document.removeEventListener("keydown", disarmAutoClose, { capture: true });
  }
}

async function doRemoveBookmark() {
  const bm = samePageExisting();
  if (!bm) return;
  try {
    await browser.bookmarks.remove(bm.id);
    state.undo.push({
      kind: "delete",
      parentId: bm.parentId,
      title: bm.title || "",
      url: bm.url || (state.tab && state.tab.url) || "",
    });
    setStatus("Deleted", "ok");
    await afterMutation();
    await updateUndoButton();
  } catch (e) {
    setStatus("Couldn't delete. " + (e && e.message ? e.message : String(e)), "err");
  }
}

// ------------------------------------------------------------------ pins / home

const ROOT_IDS = new Set(["0", "root________", "menu________", "toolbar_____", "unfiled_____", "mobile______"]);

function isPinned(folderId) {
  return state.quickLinks.some((r) => r && r.id === folderId);
}

async function persistPins() {
  try {
    await browser.storage.local.set({
      quickLinks: state.quickLinks,
      homePinIndex: state.homePinIndex,
    });
  } catch {
    // storage failure must not hide the pin change
  }
}

/** Toggle a folder's pin (roots cannot be pinned; Home is always pinned). */
async function togglePin(folderId) {
  const home = effectiveHome(state.home, state.folders);
  if (home && home.id === folderId && isPinned(folderId)) {
    setStatus("Home is always pinned");
    return;
  }
  if (ROOT_IDS.has(folderId)) return;
  const before = state.quickLinks.slice();
  const beforeHome = state.homePinIndex;
  if (isPinned(folderId)) {
    state.quickLinks = state.quickLinks.filter((r) => r && r.id !== folderId);
  } else {
    const f = state.byId.get(folderId);
    state.quickLinks.push({ id: folderId, path: (f && f.path) || "" });
  }
  await persistPins();
  state.undo.push({ kind: "pins_reorder", quickLinks: before, homePinIndex: beforeHome });
  render();
}

/** Set a folder as Home. */
async function setHomeFolder(folderId) {
  const f = state.byId.get(folderId);
  if (!f) return;
  const before = state.home;
  state.home = { id: folderId, path: f.path || f.title || "" };
  try {
    await browser.storage.local.set({ homeFolder: state.home });
  } catch {
    // ignore
  }
  state.undo.push({ kind: "home_change", prevHome: before });
  setStatus("Home: " + (state.home.path || state.home.title || ""), "ok");
  render();
}

/**
 * Apply a pin-band order (array of folder ids, Home included) produced by a
 * move; records a pins_reorder undo. Returns false when nothing moved.
 */
async function applyPinMove(folderId, delta) {
  const home = effectiveHome(state.home, state.folders);
  const next = movePin(state.quickLinks, home, state.folders, state.homePinIndex, folderId, delta);
  if (!next) return false;
  const before = state.quickLinks.slice();
  const beforeHome = state.homePinIndex;
  state.quickLinks = next.quickLinks;
  state.homePinIndex = next.homePinIndex;
  await persistPins();
  state.undo.push({ kind: "pins_reorder", quickLinks: before, homePinIndex: beforeHome });
  render();
  return true;
}

async function undoPinsReorder(action) {
  state.quickLinks = (action.quickLinks || []).slice();
  state.homePinIndex = typeof action.homePinIndex === "number" ? action.homePinIndex : 0;
  await persistPins();
}

async function undoHomeChange(action) {
  state.home = action.prevHome || null;
  try {
    await browser.storage.local.set({ homeFolder: state.home });
  } catch {
    // ignore
  }
}

function rowIsPinned(folderId) {
  const home = effectiveHome(state.home, state.folders);
  const pinned = pinnedRowIds(state.quickLinks, home, state.folders, state.homePinIndex);
  return pinned.includes(folderId);
}

/**
 * "Confirm with a second Return" (qsEnterAutoSave off): the first Enter on a
 * folder only chooses it (path bar names it), the second saves.
 */
function enterIntentSave() {
  if (state.settings.qsEnterAutoSave) return true;
  return state.selectedFolderId != null && state.armedFolderId === state.selectedFolderId;
}

function markArmedRow() {
  if (state.settings.qsEnterAutoSave || !state.armedFolderId) return;
  const i = state.list.findIndex((r) => r && r.id === state.armedFolderId);
  if (i >= 0) {
    const row = el.list.querySelector('.row[data-idx="' + i + '"]');
    if (row) row.classList.add("armed");
  }
}

// ------------------------------------------------------------------ settings storage helpers

async function saveSetting(key, value) {
  state.settings[key] = value;
  try {
    await browser.storage.local.set({ [key]: value });
  } catch {
    // storage failure must not hide the change
  }
}

// ------------------------------------------------------------------ find

async function runFind(query) {
  const q = String(query || "").trim();
  if (!q) {
    state.findResults = [];
    render();
    return;
  }
  // Native search first (documented Phase 4 semantics), then path-aware local
  // scoring over the getTree() index; union of both, sorted locally.
  let native = [];
  try {
    native = await browser.bookmarks.search(q);
  } catch {
    native = [];
  }
  const local = searchBookmarks(q, state.nodes, { scope: state.scope, sort: state.sort });
  const have = new Set(local.map((r) => r.node.id));
  for (const n of native) {
    if (have.has(n.id)) continue;
    if (state.scope === "bookmarks" && n.type !== "bookmark") continue;
    if (state.scope === "folders" && n.type !== "folder") continue;
    const entry = state.byId.get(n.id) || {
      id: n.id,
      title: n.title || "",
      url: n.url || null,
      type: n.type || "bookmark",
      path: "",
    };
    local.push({ node: entry, step: 1, score: 11 });
    have.add(n.id);
  }
  state.findResults = local;
  render();
}

function scheduleFind() {
  clearTimeout(state.findTimer);
  state.findTimer = setTimeout(() => {
    state.findQuery = el.search.value;
    runFind(state.findQuery);
  }, 100);
}

async function findDeleteSelected() {
  const r = state.findResults[state.sel];
  if (!r || r.node.type !== "bookmark") return;
  const node = r.node;
  try {
    await browser.bookmarks.remove(node.id);
    state.undo.push({
      kind: "delete",
      parentId: node.parentId,
      title: node.title || "",
      url: node.url || "",
    });
    setStatus("Deleted", "ok");
    await afterMutation();
    await updateUndoButton();
  } catch (e) {
    setStatus("Couldn't delete. " + (e && e.message ? e.message : String(e)), "err");
  }
}

async function findRenameSelected() {
  const r = state.findResults[state.sel];
  if (!r) return;
  const node = r.node;
  const next = prompt("Rename", node.title || "");
  if (next == null) return;
  const title = String(next).trim();
  if (!title || title === (node.title || "")) return;
  try {
    await browser.bookmarks.update(node.id, { title });
    state.undo.push({ kind: "rename", bookmarkId: node.id, prevTitle: node.title || "" });
    setStatus("Renamed", "ok");
    await afterMutation();
    await updateUndoButton();
  } catch (e) {
    setStatus("Couldn't rename. " + (e && e.message ? e.message : String(e)), "err");
  }
}

async function findActivateSelected() {
  const r = state.findResults[state.sel];
  if (!r) return;
  const node = r.node;
  if (node.type === "folder") {
    // open that folder in Save mode
    state.selectedFolderId = node.id;
    setMode("save");
    const i = state.list.findIndex((f) => f.id === node.id);
    if (i >= 0) {
      state.sel = i;
      render();
    }
    return;
  }
  if (node.url) {
    try {
      await browser.tabs.create({ url: node.url, active: true });
    } catch (e) {
      setStatus("Couldn't open. " + (e && e.message ? e.message : String(e)), "err");
    }
  }
}

// ------------------------------------------------------------------ tabs / history

function domainOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

function applyTabsFilter() {
  const q = el.search.value.trim();
  const filtered = decorateTabGroups(filterTabs(state.tabsAll, q), [...state.tabGroupsById.values()]);
  const groups = groupTabsByWindow(filtered, {
    customNames: state.windowNames,
    currentWindowId: state.currentWindowId,
  });
  // folded windows hide their rows; tabRows indexes only the visible rows
  const shown = [];
  for (const g of groups) {
    g.open = q ? true : !state.tabFolds[g.windowId]; // a query opens everything (QBF V-07)
    if (g.open) shown.push(...g.tabs);
  }
  state.tabsGroups = groups;
  state.tabRows = shown;
  if (state.sel >= state.tabRows.length) state.sel = 0;
  render();
}

/** Toggle one window's fold (or all windows with `all`), persisting to sessions. */
function setWindowFold(wid, folded, all = false) {
  const targets = all ? state.tabsGroups.map((g) => g.windowId) : [wid];
  for (const t of targets) {
    state.tabFolds[t] = folded;
    try {
      if (folded) browser.sessions.setWindowValue(t, TAB_FOLD_KEY, true).catch(() => {});
      else browser.sessions.removeWindowValue(t, TAB_FOLD_KEY).catch(() => {});
    } catch {
      // sessions unavailable: fold is session-lifetime only, keep it in memory
    }
  }
  applyTabsFilter();
}

/** Rename a window (double-click its Tabs header); blank clears the name. */
function renameWindow(wid) {
  const cur = state.windowNames[String(wid)] || "";
  const next = prompt("Window name", cur);
  if (next == null) return;
  const name = String(next).trim();
  if (name) state.windowNames[String(wid)] = name;
  else delete state.windowNames[String(wid)];
  browser.storage.local.set({ windowCustomNames: state.windowNames }).catch(() => {});
  applyTabsFilter();
}

// QBF's per-window tab-fold marker lives in the session store (it vanishes
// when the window closes) and is shared with Quick Save's Tabs pane.
const TAB_FOLD_KEY = "qbfTabsFolded";

async function loadTabs() {
  let tabs = [];
  try {
    tabs = await browser.tabs.query({});
  } catch {
    tabs = [];
  }
  const selfHref = browser.runtime.getURL("window.html");
  state.tabsAll = tabs.filter((t) => !(t.url || "").startsWith(selfHref));
  state.bookmarkedUrls = new Set(
    state.nodes.filter((n) => n.type === "bookmark" && n.url).map((n) => n.url),
  );
  // current window (its tabs lead the list, as QBF orders the active window first)
  if (state.currentWindowId == null) {
    try {
      const w = await browser.windows.getCurrent();
      state.currentWindowId = w && w.id;
    } catch {
      state.currentWindowId = null;
    }
  }
  // tab-group titles/colors (Firefox ≥102; empty map when unsupported/none)
  try {
    const gs = await browser.tabGroups.query({});
    state.tabGroupsById = new Map(
      (gs || []).map((g) => [g.id, { id: g.id, title: g.title || "Group", color: g.color || "" }]),
    );
  } catch {
    state.tabGroupsById = new Map();
  }
  // custom window names + prune ids whose window is gone this session
  try {
    const st = await browser.storage.local.get("windowCustomNames");
    const live = new Set(state.tabsAll.map((t) => t.windowId));
    state.windowNames = pruneWindowNames(st.windowCustomNames || {}, [...live]);
    if (st.windowCustomNames && Object.keys(state.windowNames).length !== Object.keys(st.windowCustomNames).length) {
      browser.storage.local.set({ windowCustomNames: state.windowNames }).catch(() => {});
    }
  } catch {
    // windowNames stay as loaded (possibly empty)
  }
  // per-window fold state (session value; absent = open)
  const order = [...new Set(state.tabsAll.map((t) => t.windowId))];
  state.tabFolds = {};
  for (const wid of order) {
    try {
      const v = await browser.sessions.getWindowValue(wid, TAB_FOLD_KEY);
      if (v) state.tabFolds[wid] = true;
    } catch {
      // sessions unavailable: everything open
    }
  }
  applyTabsFilter();
}

async function loadHistory() {
  let visited = [];
  let closed = [];
  if (state.histFilter !== "closed") {
    try {
      visited = await browser.history.search({
        text: "",
        startTime: rangeStart(state.histRange),
        maxResults: 2000,
      });
    } catch {
      visited = [];
    }
  }
  if (state.histFilter !== "visited") {
    try {
      const s = await browser.sessions.getRecentlyClosed({ maxResults: 25 });
      closed = flattenClosedSessions(s);
    } catch {
      closed = [];
    }
  }
  state.histAll = buildHistoryRows({ visited, closed, filter: state.histFilter });
  applyHistoryFilter();
}

function applyHistoryFilter() {
  state.histRows = filterHistory(state.histAll, el.search.value.trim());
  if (state.sel >= state.histRows.length) state.sel = 0;
  render();
}

async function activateTabRow(t) {
  if (!t) return;
  try {
    await browser.windows.update(t.windowId, { focused: true });
    await browser.tabs.update(t.id, { active: true });
  } catch (e) {
    setStatus("Couldn't switch tab. " + (e && e.message ? e.message : String(e)), "err");
  }
}

async function closeTabRow(t) {
  if (!t) return;
  try {
    await browser.tabs.remove(t.id);
    state.undo.push({
      kind: "close_tab",
      tab: { id: t.id, url: t.url, title: t.title, windowId: t.windowId },
    });
    setStatus("Closed tab", "ok");
    await updateUndoButton();
    await loadTabs();
  } catch (e) {
    setStatus("Couldn't close tab. " + (e && e.message ? e.message : String(e)), "err");
  }
}

async function openHistoryRow(r) {
  if (!r || !r.url) return;
  try {
    await browser.tabs.create({ url: r.url, active: true });
  } catch (e) {
    setStatus("Couldn't open. " + (e && e.message ? e.message : String(e)), "err");
  }
}

// ------------------------------------------------------------------ render

function indentRow(row, depth) {
  row.style.paddingLeft = 8 + depth * 14 + "px";
}

function render() {
  el.list.textContent = "";
  if (state.mode === "save") {
    renderSave();
  } else if (state.mode === "find") {
    renderFind();
  } else if (state.mode === "tabs") {
    renderTabs();
  } else {
    renderHistory();
  }
  refreshActionButtons();
}

function scrollSelected() {
  const cur = el.list.querySelector(".row.selected");
  if (cur) cur.scrollIntoView({ block: "nearest" });
}

function renderTabs() {
  const groups = state.tabsGroups || [];
  if (!groups.length) {
    const d = document.createElement("div");
    d.className = "empty";
    d.textContent = state.tabsAll.length ? "No tabs match" : "No open tabs";
    el.list.appendChild(d);
    return;
  }
  let flat = 0;
  const frag = document.createDocumentFragment();
  const hint = document.createElement("div");
  hint.className = "row-head";
  const n = state.tabSelection.size;
  hint.textContent = n > 0
    ? n + " tab" + (n === 1 ? "" : "s") + " selected — Enter saves them"
    : "Space selects; Enter switches";
  frag.appendChild(hint);
  const multi = groups.some((g) => g.windowId !== groups[0].windowId) && groups.length > 1;
  for (const g of groups) {
    // a single window draws no header (a fold with no header could not reopen)
    if (multi) {
      const folded = !g.open;
      const h = document.createElement("div");
      h.className = "row-head tab-window-header" + (folded ? "" : " expanded");
      h.dataset.windowId = String(g.windowId);
      h.dataset.foldable = "1";
      h.textContent = (folded ? "▸ " : "▾ ") + g.label + " — " + g.tabs.length + " tab" + (g.tabs.length === 1 ? "" : "s");
      h.title = "Click folds/unfolds; ⌥-click all windows";
      frag.appendChild(h);
    }
    if (!g.open) continue;
    for (const t of g.tabs) {
      const idx = flat++;
      const row = document.createElement("div");
      const picked = state.tabSelection.has(t.id);
      row.className = "row" + (idx === state.sel ? " selected" : "") + (picked ? " ticked" : "");
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", idx === state.sel ? "true" : "false");
      row.dataset.idx = String(idx);
      row.dataset.id = String(t.id);
      row.title = t.url || "";
      const name = document.createElement("span");
      name.className = "row-name";
      const mark = state.bookmarkedUrls.has(t.url || "") ? "✓ " : "";
      const groupMark = t.group ? "▣ " + t.group.title + " " : "";
      name.textContent = (picked ? "☑ " : "") + mark + groupMark + (t.title || t.url || "(untitled)");
      if (t.group && t.group.color) {
        const dot = document.createElement("span");
        dot.className = "group-dot group-" + t.group.color;
        name.insertBefore(dot, name.firstChild);
      }
      const meta = document.createElement("span");
      meta.className = "row-meta";
      meta.textContent = domainOf(t.url);
      row.appendChild(name);
      row.appendChild(meta);
      frag.appendChild(row);
    }
  }
  el.list.appendChild(frag);
  scrollSelected();
}

// ------------------------------------------------------------------ tabs multi-select + batch save

/** Toggle one tab in the batch selection (Space / ⌘-click). */
function toggleTabSelection(tab) {
  if (!tab || !state.tabRows.some((t) => t.id === tab.id)) return;
  if (state.tabSelection.has(tab.id)) state.tabSelection.delete(tab.id);
  else state.tabSelection.add(tab.id);
  render();
}

/** Shift↓ extends the selection from the last selected row to the current one. */
function extendTabSelection() {
  const cur = state.tabRows[state.sel];
  if (!cur) return;
  const anchors = [...state.tabSelection];
  if (!anchors.length) {
    state.tabSelection.add(cur.id);
    render();
    return;
  }
  // range from the first selected row to the current row (tab list order)
  const ids = state.tabRows.map((t) => t.id);
  const curAt = ids.indexOf(cur.id);
  let from = curAt;
  for (const id of anchors) {
    const at = ids.indexOf(id);
    if (at >= 0 && at < from) from = at;
  }
  for (let i = from; i <= curAt; i++) state.tabSelection.add(ids[i]);
  render();
}

function selectedTabs() {
  return state.tabRows.filter((t) => state.tabSelection.has(t.id));
}

/**
 * Batch-save the selected tabs into `folderId`: bookmarks.create ×N, one
 * multi_create undo, partial failures named in the status line.
 */
async function saveSelectedTabs(folderId) {
  const tabs = selectedTabs().filter((t) => t.url && isSaveableUrl(t.url));
  if (!tabs.length) {
    setStatus("Select tabs (Space) first", "err");
    return;
  }
  // work off the live tree: the bookmark set may have changed since page open,
  // and a guess must not name a folder that no longer exists
  await loadIndex();
  // no explicit folder in Tabs mode: fall back to the guess (recent/usage → home)
  let fid = folderId || pickGuessFolder({
    folders: state.folders,
    existingBookmark: null,
    recentFolders: state.recent,
    usageCounts: state.usage,
    homeFolder: state.home,
  });
  if (!state.byId.get(fid || "")) fid = null; // guess named a dead folder
  if (!fid) {
    // the in-memory store may lag too: consult storage once before giving up
    try {
      const fresh = await browser.storage.local.get(["homeFolder", "recentFolders", "folderUsageCounts"]);
      state.home = fresh.homeFolder || state.home;
      state.recent = fresh.recentFolders || state.recent;
      state.usage = fresh.folderUsageCounts || state.usage;
      fid = pickGuessFolder({
        folders: state.folders,
        existingBookmark: null,
        recentFolders: state.recent,
        usageCounts: state.usage,
        homeFolder: state.home,
      });
    } catch {
      // fall through with the original answer
    }
  }
  if (!state.byId.get(fid || "")) {
    setStatus("Choose a folder in Save mode first", "err");
    return;
  }
  const folder = state.byId.get(fid);
  if (!folder) return;
  const plan = decideMultiSave({
    targets: [{ id: fid }],
    urls: tabs.map((t) => t.url),
    existingByUrl: new Map(),
    titleForUrl: (url) => {
      const t = tabs.find((x) => x.url === url);
      return (t && t.title) || url;
    },
  });
  const res = await applyMultiSave(api, plan);
  if (res.created.length) {
    state.undo.push(res.undo);
    for (const c of res.created) {
      state.bookmarkedUrls.add(c.url);
      // saving into a folder makes it recent+used, as a single save does
    }
  }
  const recent = pushRecentFolder(state.recent, fid, folder.path || "");
  const usage = bumpUsage(state.usage, fid);
  state.recent = recent;
  state.usage = usage;
  try {
    await browser.storage.local.set({ recentFolders: recent, folderUsageCounts: usage });
  } catch {
    // ignore
  }
  const skippedCount = plan.skipped.length + res.failed.length;
  if (res.created.length === 0) {
    setStatus("Saved 0 of " + tabs.length + " to " + (folder.title || "folder"), "err");
  } else if (skippedCount === 0) {
    setStatus("Saved " + res.created.length + " tab" + (res.created.length === 1 ? "" : "s") + " to " + (folder.title || "folder"), "ok");
  } else {
    setStatus("Saved " + res.created.length + " of " + tabs.length + " to " + (folder.title || "folder")
      + " — " + skippedCount + " not saved", "ok");
  }
  state.tabSelection.clear();
  await afterMutation();
  await updateUndoButton();
}

function renderHistory() {
  if (!state.histRows.length) {
    const d = document.createElement("div");
    d.className = "empty";
    d.textContent = state.histAll.length
      ? "No history matches"
      : state.histFilter === "closed"
      ? "No recently closed tabs"
      : "No history in this range";
    el.list.appendChild(d);
    return;
  }
  const groups = historyGroups(state.histRows);
  let flat = 0;
  const frag = document.createDocumentFragment();
  for (const g of groups) {
    const h = document.createElement("div");
    h.className = "row-head";
    h.textContent = g.label;
    frag.appendChild(h);
    for (const r of g.items) {
      const idx = flat++;
      const row = document.createElement("div");
      row.className = "row" + (idx === state.sel ? " selected" : "");
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", idx === state.sel ? "true" : "false");
      row.dataset.idx = String(idx);
      row.dataset.id = r.url;
      row.title = r.url;
      const name = document.createElement("span");
      name.className = "row-name";
      name.textContent = (r.kind === "closed" ? "↩ " : "") + (r.title || r.url);
      const meta = document.createElement("span");
      meta.className = "row-meta";
      meta.textContent = domainOf(r.url);
      row.appendChild(name);
      row.appendChild(meta);
      frag.appendChild(row);
    }
  }
  el.list.appendChild(frag);
  scrollSelected();
}

function renderSave() {
  const q = el.search.value.trim();
  if (q) {
    const rows = rankFolders(q, state.folders, state.usage).slice(0, 30).map((r) => r.folder);
    state.list = rows;
    if (state.sel < 0 || state.sel >= rows.length) state.sel = 0;
    if (!rows.length) {
      const d = document.createElement("div");
      d.className = "empty";
      d.textContent = "No folders match";
      el.list.appendChild(d);
      return;
    }
    el.list.appendChild(renderFolderRows(rows, false));
    return;
  }
  // No query: the tree as three bands — Pinned (Home + quickLinks), Recent
  // (up to 3), Library (all folders). Band headers fold their band; the
  // selection walks rows across bands.
  const home = effectiveHome(state.home, state.folders);
  const pinned = pinnedRowIds(state.quickLinks, home, state.folders, state.homePinIndex);
  const recents = recentBandIds(state.recent, pinned, state.folders);
  const byId = state.byId;
  state.list = [];
  const frag = document.createDocumentFragment();
  const pushBand = (band, label, ids) => {
    if (!ids.length && band === "pinned") return; // no pins -> no headers at all
    const folded = state.bandsFolded[band];
    const hdr = document.createElement("div");
    hdr.className = "row row-head band-header" + (folded ? "" : " expanded");
    hdr.dataset.band = band;
    hdr.setAttribute("role", "option");
    hdr.setAttribute("aria-expanded", folded ? "false" : "true");
    hdr.textContent = (folded ? "▸ " : "▾ ") + label;
    frag.appendChild(hdr);
    state.list.push({ kind: "band", band });
    if (folded) return;
    for (const id of ids) {
      const f = byId.get(id);
      if (!f) continue;
      const idx = state.list.length;
      const row = document.createElement("div");
      row.className = "row band-row" + (idx === state.sel ? " selected" : "");
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", idx === state.sel ? "true" : "false");
      row.dataset.idx = String(idx);
      row.dataset.id = f.id;
      if (band === "pinned") row.dataset.pinned = "1";
      if (band === "recent") row.dataset.recent = "1";
      if (home && id === home.id) row.dataset.home = "1";
      row.title = f.path || f.title || "";
      const name = document.createElement("span");
      name.className = "row-name";
      name.textContent = (home && id === home.id ? "⌂ " : "") + (f.title || "(untitled folder)");
      const meta = document.createElement("span");
      meta.className = "row-meta";
      meta.textContent = f.path || "";
      row.appendChild(name);
      row.appendChild(meta);
      frag.appendChild(row);
      state.list.push(f);
    }
  };
  pushBand("pinned", "Pinned", pinned);
  pushBand("recent", "Recent", recents);
  const libIds = state.folders.map((f) => f.id);
  pushBand("library", "Library", libIds);
  if (state.sel < 0 || state.sel >= state.list.length) state.sel = firstSelectable();
  el.list.appendChild(frag);
  markArmedRow();
}

function firstSelectable() {
  for (let i = 0; i < state.list.length; i++) {
    if (state.list[i] && state.list[i].id) return i;
  }
  return 0;
}

function renderFolderRows(rows, indented) {
  const frag = document.createDocumentFragment();
  rows.forEach((f, i) => {
    const row = document.createElement("div");
    row.className = "row" + (i === state.sel ? " selected" : "");
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", i === state.sel ? "true" : "false");
    row.dataset.idx = String(i);
    row.dataset.id = f.id;
    row.title = f.path || f.title || "";
    if (indented) indentRow(row, Math.max(0, (f.pathParts ? f.pathParts.length : 1) - 1));
    const name = document.createElement("span");
    name.className = "row-name";
    name.textContent = f.title || "(untitled folder)";
    row.appendChild(name);
    if (!indented) {
      const meta = document.createElement("span");
      meta.className = "row-meta";
      meta.textContent = f.path || "";
      row.appendChild(meta);
    }
    frag.appendChild(row);
  });
  return frag;
}

function renderFind() {
  const rows = state.findResults;
  if (rows.length && (state.sel < 0 || state.sel >= rows.length)) state.sel = 0;
  if (!state.findQuery.trim()) {
    const d = document.createElement("div");
    d.className = "empty";
    d.textContent = "Search your bookmarks — title, folder or address";
    el.list.appendChild(d);
    return;
  }
  if (!rows.length) {
    const d = document.createElement("div");
    d.className = "empty";
    d.textContent = "No bookmarks match '" + state.findQuery + "'";
    el.list.appendChild(d);
    return;
  }
  const frag = document.createDocumentFragment();
  rows.slice(0, 200).forEach((r, i) => {
    const node = r.node;
    const row = document.createElement("div");
    row.className = "row" + (i === state.sel ? " selected" : "");
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", i === state.sel ? "true" : "false");
    row.dataset.idx = String(i);
    row.dataset.id = node.id;
    row.title = node.path || node.url || "";
    const name = document.createElement("span");
    name.className = "row-name";
    name.textContent = node.title || node.url || "(untitled)";
    const meta = document.createElement("span");
    meta.className = "row-meta";
    meta.textContent = node.type === "folder" ? (node.path || "folder") : (node.path || node.url || "");
    row.appendChild(name);
    row.appendChild(meta);
    frag.appendChild(row);
  });
  el.list.appendChild(frag);
  const cur = el.list.querySelector(".row.selected");
  if (cur) cur.scrollIntoView({ block: "nearest" });
}

function moveSel(delta) {
  const n = state.mode === "save" ? state.list.length : state.findResults.length;
  if (!n) return;
  let next = state.sel + delta;
  if (state.mode === "save") {
    // band headers are stops on the walk but never the destination folder
    next = Math.max(0, Math.min(n - 1, next));
    const entry = state.list[next];
    if (entry && entry.kind === "band") {
      // step past the header onto the next row in the walk direction
      const step = delta >= 0 ? 1 : -1;
      let j = next + step;
      while (j >= 0 && j < n && state.list[j] && state.list[j].kind === "band") j += step;
      if (j < 0 || j >= n) {
        // walked into a folded band's edge: stay on the header
        next = Math.max(0, Math.min(n - 1, next));
      } else {
        next = j;
      }
    }
  } else {
    next = Math.max(0, Math.min(n - 1, next));
  }
  state.sel = next;
  if (state.mode === "save") {
    const f = state.list[state.sel];
    if (f && f.id) {
      state.selectedFolderId = f.id;
      state.armedFolderId = null; // a walk re-chooses; the arm applies to one press
    }
  }
  render();
}

// ------------------------------------------------------------------ row context menu (Save)

let menuEl = null;

function closeSaveContextMenu() {
  if (menuEl) {
    menuEl.remove();
    menuEl = null;
  }
  document.removeEventListener("click", closeSaveContextMenu, true);
  document.removeEventListener("keydown", onMenuKey, true);
}

function onMenuKey(e) {
  if (e.key === "Escape") {
    e.preventDefault();
    closeSaveContextMenu();
  }
}

function openSaveContextMenu(x, y, folder) {
  closeSaveContextMenu();
  const menu = document.createElement("div");
  menu.className = "ctx-menu";
  menu.setAttribute("role", "menu");
  const isHome = !!(state.home && state.home.id === folder.id);
  const items = [];
  if (isHome) {
    items.push({ label: "Unpin", disabled: true }); // Home is always pinned
  } else if (isPinned(folder.id)) {
    items.push({ label: "Unpin", run: () => togglePin(folder.id) });
  } else if (!ROOT_IDS.has(folder.id)) {
    items.push({ label: "Pin", run: () => togglePin(folder.id) });
  }
  items.push({
    label: "Set as Home",
    disabled: isHome,
    run: () => setHomeFolder(folder.id),
  });
  for (const item of items) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ctx-item";
    b.textContent = item.label;
    b.disabled = !!item.disabled;
    if (item.run) {
      b.addEventListener("click", () => {
        closeSaveContextMenu();
        item.run();
      });
    }
    menu.appendChild(b);
  }
  document.body.appendChild(menu);
  menu.style.left = Math.min(x, globalThis.innerWidth - menu.offsetWidth - 8) + "px";
  menu.style.top = Math.min(y, globalThis.innerHeight - menu.offsetHeight - 8) + "px";
  menuEl = menu;
  document.addEventListener("click", closeSaveContextMenu, true);
  document.addEventListener("keydown", onMenuKey, true);
}

// ------------------------------------------------------------------ settings view

let settingsOpen = false;

function openSettings() {
  settingsOpen = true;
  el.settingsView.hidden = false;
  document.querySelector(".main-view").hidden = true;
  renderSettings();
}

function closeSettings() {
  settingsOpen = false;
  el.settingsView.hidden = true;
  document.querySelector(".main-view").hidden = false;
  render();
  el.search.focus();
}

function toggleSettings() {
  if (settingsOpen) closeSettings();
  else openSettings();
}

/** Build one settings row; returns a DOM node or null for a hidden row. */
function settingsRow(row) {
  const wrap = document.createElement("div");
  wrap.className = "set-row";
  const label = document.createElement("label");
  label.className = "set-label";
  label.textContent = row.label;
  wrap.appendChild(label);
  if (row.caption) {
    const cap = document.createElement("span");
    cap.className = "set-caption";
    cap.textContent = row.caption;
    wrap.appendChild(cap);
  }
  const ctl = document.createElement("div");
  ctl.className = "set-ctl";
  if (row.control === "switch") {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = !!row.get();
    input.addEventListener("change", () => {
      row.set(input.checked);
      persistRow(row);
      if (row.rerender) renderSettings();
    });
    ctl.appendChild(input);
  } else if (row.control === "stepper") {
    const holder = document.createElement("div");
    holder.className = "stepper";
    const dec = document.createElement("button");
    dec.type = "button";
    dec.className = "btn small";
    dec.textContent = "−";
    const val = document.createElement("span");
    val.className = "stepper-val";
    const inc = document.createElement("button");
    inc.type = "button";
    inc.className = "btn small";
    inc.textContent = "+";
    const paint = () => {
      val.textContent = row.fmt ? row.fmt(row.get()) : String(row.get());
    };
    const step = (dir) => {
      const next = Math.max(row.min, Math.min(row.max, row.get() + dir * row.step));
      if (next === row.get()) return;
      row.set(next);
      persistRow(row);
      paint();
      if (row.rerender) renderSettings();
    };
    dec.addEventListener("click", () => step(-1));
    inc.addEventListener("click", () => step(1));
    holder.appendChild(dec);
    holder.appendChild(val);
    holder.appendChild(inc);
    paint();
    ctl.appendChild(holder);
  } else if (row.control === "seg") {
    const holder = document.createElement("div");
    holder.className = "seg-row";
    for (const [value, text] of row.opts) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn small seg-btn";
      b.textContent = text;
      const isOn = String(row.get()) === String(value);
      b.classList.toggle("active", isOn);
      b.addEventListener("click", () => {
        row.set(value);
        persistRow(row);
        renderSettings();
      });
      holder.appendChild(b);
    }
    ctl.appendChild(holder);
  } else if (row.control === "pull") {
    const sel = document.createElement("select");
    sel.className = "btn small";
    for (const [value, text] of row.opts) {
      const o = document.createElement("option");
      o.value = String(value);
      o.textContent = text;
      sel.appendChild(o);
    }
    sel.value = String(row.get());
    sel.addEventListener("change", () => {
      row.set(row.parse ? row.parse(sel.value) : sel.value);
      persistRow(row);
      if (row.rerender) renderSettings();
    });
    ctl.appendChild(sel);
  } else if (row.control === "button") {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn small";
    b.textContent = row.action;
    b.addEventListener("click", () => row.run());
    ctl.appendChild(b);
  } else if (row.control === "text") {
    const t = document.createElement("span");
    t.className = "set-text";
    t.textContent = row.get();
    ctl.appendChild(t);
  } else if (row.control === "custom") {
    row.build(ctl);
  }
  wrap.appendChild(ctl);
  return wrap;
}

async function persistRow() {
  // rows write straight into storage inside their set(); nothing to flush here
}

const SETTINGS_GROUPS = [
  {
    title: "Appearance",
    rows: () => [
      { control: "seg", label: "Appearance", opts: [["light", "Light"], ["dark", "Dark"], ["system", "Auto"]],
        get: () => state.settings.themeMode,
        set: (v) => { state.settings.themeMode = v; saveSetting("themeMode", v); } },
      { control: "seg", label: "Corner style", opts: [["capsule", "Capsule"], ["hybrid", "Blended"], ["rounded", "Rectangle"]],
        get: () => state.settings.uiCornerStyle,
        set: (v) => { state.settings.uiCornerStyle = v; saveSetting("uiCornerStyle", v); } },
      { control: "switch", label: "Borders", caption: "Draw a box around the fields and the list",
        get: () => state.settings.showBorders,
        set: (v) => { state.settings.showBorders = v; saveSetting("showBorders", v); } },
      { control: "switch", label: "Mode icons", caption: "Show an icon before each mode name",
        get: () => state.settings.showModeEmojis,
        set: (v) => { state.settings.showModeEmojis = v; saveSetting("showModeEmojis", v); } },
      { control: "switch", label: "Tooltips",
        get: () => state.settings.showButtonTooltips,
        set: (v) => { state.settings.showButtonTooltips = v; saveSetting("showButtonTooltips", v); } },
    ],
  },
  {
    title: "Saving",
    rows: () => [
      { control: "stepper", label: "Close delay", caption: "After saving with Return", min: 0, max: 3000, step: 100,
        fmt: msFmt, get: () => state.settings.saveCloseDelay,
        set: (v) => { state.settings.saveCloseDelay = v; saveSetting("saveCloseDelay", v); } },
      { control: "stepper", label: "Quick Save close delay", min: 0, max: 3000, step: 100,
        fmt: msFmt, get: () => state.settings.qsCloseDelay,
        set: (v) => { state.settings.qsCloseDelay = v; saveSetting("qsCloseDelay", v); } },
      { control: "switch", label: "Confirm with a second Return",
        caption: "The first Return chooses the folder, the second saves",
        get: () => !state.settings.qsEnterAutoSave,
        set: (v) => { state.settings.qsEnterAutoSave = !v; saveSetting("qsEnterAutoSave", !v); } },
      { control: "switch", label: "Smart folder guess",
        caption: "Rank folders by the page's site and title words",
        get: () => state.settings.suggestEnhanced,
        set: (v) => { state.settings.suggestEnhanced = v; saveSetting("suggestEnhanced", v); } },
    ],
  },
  {
    title: "Home folder",
    rows: () => [
      { control: "custom", label: "Home", build: buildHomeControl },
    ],
  },
  {
    title: "Motion",
    rows: () => [
      { control: "switch", label: "Animations",
        get: () => !state.settings.animationsDisabled,
        set: (v) => { state.settings.animationsDisabled = !v; saveSetting("animationsDisabled", !v); } },
      { control: "seg", label: "Speed", opts: [[2, "Slow"], [1, "Normal"], [0.5, "Fast"]],
        get: () => state.settings.animationSpeed,
        set: (v) => { state.settings.animationSpeed = v; saveSetting("animationSpeed", v); } },
    ],
  },
  {
    title: "Snapshots",
    rows: () => [
      { control: "pull", label: "Schedule", opts: [["off", "Off"], ["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"]],
        get: () => state.settings.snapshotSchedule,
        set: (v) => { state.settings.snapshotSchedule = v; saveSetting("snapshotSchedule", v); rescheduleSnapshotAlarm(); } },
      { control: "stepper", label: "Time", min: 0, max: 1425, step: 15,
        fmt: (n) => minutesToHhmm(n),
        get: () => hhmmToMinutes(state.settings.snapshotTime),
        set: (v) => { state.settings.snapshotTime = minutesToHhmm(v); saveSetting("snapshotTime", state.settings.snapshotTime); rescheduleSnapshotAlarm(); } },
      { control: "stepper", label: "Keep", min: 1, max: 30, step: 1,
        fmt: (n) => n + (n === 1 ? " copy" : " copies"),
        get: () => state.settings.snapshotRetention,
        set: (v) => { state.settings.snapshotRetention = v; saveSetting("snapshotRetention", v); } },
      { control: "switch", label: "Include settings",
        get: () => state.settings.snapshotBundleSettings,
        set: (v) => { state.settings.snapshotBundleSettings = v; saveSetting("snapshotBundleSettings", v); } },
      { control: "switch", label: "Download automatically",
        get: () => state.settings.snapshotAutoDownload,
        set: (v) => { state.settings.snapshotAutoDownload = v; saveSetting("snapshotAutoDownload", v); } },
      { control: "text", label: "Last run",
        get: () => {
          const s = state.settings.snapshotLastRun;
          if (!s) return "Never";
          const d = new Date(s);
          return Number.isNaN(d.getTime()) ? "Never" : exportStamp(d);
        } },
      { control: "button", label: "Snapshot", action: "Snapshot now", run: snapshotNow },
    ],
  },
  {
    title: "Data",
    rows: () => [
      { control: "button", label: "Bookmarks", action: "Export…", run: exportBookmarksHtml },
      { control: "button", label: "Settings file", action: "Export…", run: exportSettingsFile },
      { control: "button", label: "Import", caption: "A QBF settings file", action: "Import…", run: importSettingsFile },
      { control: "button", label: "Reset settings", action: "Reset", run: resetSettingsToDefaults },
      { control: "text", label: "Stats", get: statsPhrase },
    ],
  },
  {
    title: "About",
    rows: () => [
      { control: "text", label: "QBF Reimplementation", get: () => {
        let v = "—";
        try {
          v = "Version " + browser.runtime.getManifest().version;
        } catch {
          // manifest unavailable
        }
        return v;
      } },
    ],
  },
];

function msFmt(n) {
  return n + " ms";
}

function statsPhrase() {
  const bms = state.nodes.filter((n) => n.type === "bookmark").length;
  return "Bookmarks " + bms.toLocaleString() + " · Folders " + state.folders.length.toLocaleString();
}

function renderSettings() {
  el.settingsView.textContent = "";
  const head = document.createElement("div");
  head.className = "settings-head";
  const backBtn = document.createElement("button");
  backBtn.type = "button";
  backBtn.className = "btn small";
  backBtn.textContent = "← Back";
  backBtn.addEventListener("click", closeSettings);
  head.appendChild(backBtn);
  const title = document.createElement("span");
  title.className = "settings-title";
  title.textContent = "Settings";
  head.appendChild(title);
  el.settingsView.appendChild(head);
  for (const group of SETTINGS_GROUPS) {
    const box = document.createElement("div");
    box.className = "set-group";
    const h = document.createElement("div");
    h.className = "set-group-title";
    h.textContent = group.title;
    box.appendChild(h);
    for (const row of group.rows()) {
      box.appendChild(settingsRow(row));
    }
    el.settingsView.appendChild(box);
  }
  const status = document.createElement("div");
  status.className = "set-status";
  status.id = "settingsStatus";
  el.settingsView.appendChild(status);
}

function settingsSay(text, kind = "") {
  const s = document.getElementById("settingsStatus");
  if (!s) return;
  s.textContent = text || "";
  s.className = "set-status" + (kind ? " " + kind : "");
  if (text) {
    setTimeout(() => {
      if (s.textContent === text) s.textContent = "";
    }, 3000);
  }
}

// --- Home folder control (search a folder, click to set) ---

function buildHomeControl(host) {
  const cur = effectiveHome(state.home, state.folders);
  const label = document.createElement("span");
  label.className = "set-text";
  label.textContent = cur ? (cur.path || cur.title || "Root") : "Not set";
  host.appendChild(label);
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn small";
  btn.textContent = "Change…";
  const picker = document.createElement("div");
  picker.className = "home-picker";
  picker.hidden = true;
  const field = document.createElement("input");
  field.type = "text";
  field.className = "field";
  field.placeholder = "Search folders";
  field.setAttribute("aria-label", "Home folder search");
  const results = document.createElement("div");
  results.className = "home-results";
  const paint = (q) => {
    results.textContent = "";
    const query = String(q || "").trim();
    let hits;
    if (query) {
      hits = rankFolders(query, state.folders, state.usage).slice(0, 8).map((r) => r.folder);
    } else {
      hits = state.folders.slice(0, 8);
    }
    if (!hits.length) {
      const d = document.createElement("div");
      d.className = "empty";
      d.textContent = "No folders match";
      results.appendChild(d);
      return;
    }
    for (const f of hits) {
      const r = document.createElement("button");
      r.type = "button";
      r.className = "row";
      const name = document.createElement("span");
      name.className = "row-name";
      name.textContent = f.title || "(untitled folder)";
      const meta = document.createElement("span");
      meta.className = "row-meta";
      meta.textContent = f.path || "";
      r.appendChild(name);
      r.appendChild(meta);
      r.addEventListener("click", async () => {
        const before = state.home;
        state.home = { id: f.id, path: f.path || f.title || "" };
        state.homePinIndex = 0;
        try {
          await browser.storage.local.set({ homeFolder: state.home, homePinIndex: 0 });
        } catch {
          // ignore
        }
        state.undo.push({ kind: "home_change", prevHome: before });
        picker.hidden = true;
        label.textContent = state.home.path || "";
        settingsSay("Home: " + (state.home.path || ""), "ok");
        render();
      });
      results.appendChild(r);
    }
  };
  field.addEventListener("input", () => paint(field.value));
  btn.addEventListener("click", () => {
    picker.hidden = !picker.hidden;
    if (!picker.hidden) {
      field.value = "";
      paint("");
      field.focus();
    }
  });
  host.appendChild(btn);
  picker.appendChild(field);
  picker.appendChild(results);
  host.appendChild(picker);
}

// --- export / import / reset ---

function downloadJson(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    if (a.parentNode) a.parentNode.removeChild(a);
    URL.revokeObjectURL(url);
  }, 3000);
}

/**
 * Re-arm the daily snapshot alarm after a schedule change (QBF's
 * rescheduleSnapshotAlarm): the alarm lives in the background, so the window
 * just pokes it through a message.
 */
function rescheduleSnapshotAlarm() {
  browser.runtime.sendMessage({ type: "qbf:rescheduleAlarm" }).catch(() => {});
}

/** Snapshot now: force-capture via the background, then refresh the view. */
async function snapshotNow() {  settingsSay("Taking a snapshot…");
  try {
    const r = await browser.runtime.sendMessage({ type: "qbf:snapshotNow" });
    await loadStorage();
    if (settingsOpen) renderSettings();
    const stamp = r && typeof r === "object" ? r.stamp : r;
    settingsSay("Snapshot taken" + (stamp ? " — " + stamp : ""), "ok");
  } catch {
    settingsSay("Couldn't take the snapshot. Try again.", "err");
  }
}

/** Export the full bookmark tree as Netscape HTML (Data group). */
async function exportBookmarksHtml() {
  settingsSay("Exporting bookmarks…");
  try {
    const tree = await browser.bookmarks.getTree();
    const html = buildNetscapeHtml(tree);
    const blob = new Blob([html], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = bookmarksExportName();
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      if (a.parentNode) a.parentNode.removeChild(a);
      URL.revokeObjectURL(url);
    }, 3000);
    settingsSay("Bookmarks exported", "ok");
  } catch {
    settingsSay("Couldn't export bookmarks. Try again.", "err");
  }
}

function exportSettingsFile() {
  const exp = buildSettingsExport(
    {
      ...state.settings,
      homeFolder: state.home,
      quickLinks: state.quickLinks,
      homePinIndex: state.homePinIndex,
    },
    state.folders,
  );
  const filename = exportStamp() + " - QBF Settings.json";
  downloadJson(exp, filename);
  settingsSay("Settings exported", "ok");
}

function importSettingsFile() {
  const inp = document.createElement("input");
  inp.type = "file";
  inp.accept = "application/json,.json";
  inp.addEventListener("change", () => {
    const f = inp.files && inp.files[0];
    if (!f) return;
    const rd = new FileReader();
    rd.onload = async () => {
      let data = null;
      try {
        data = JSON.parse(String(rd.result));
      } catch {
        data = null;
      }
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        settingsSay("Couldn't read that file. Choose a settings export.", "err");
        return;
      }
      // resolve against the live tree, not the index from page open — the
      // tree may have changed (or the file may name folders created since)
      await loadIndex();
      const imp = importSettings(data, state.folders);
      const n = Object.keys(imp.values).length;
      if (n === 0 && !imp.home && !imp.pins) {
        settingsSay("Nothing to import", "err");
        return;
      }
      const toStore = { ...imp.values };
      if (imp.home) toStore.homeFolder = imp.home;
      if (imp.pins && imp.pins.length) {
        toStore.quickLinks = imp.pins;
        if (imp.homePinIndex != null) toStore.homePinIndex = imp.homePinIndex;
      }
      try {
        await browser.storage.local.set(toStore);
      } catch {
        settingsSay("Couldn't import that file. Try again.", "err");
        return;
      }
      for (const [k, v] of Object.entries(imp.values)) state.settings[k] = v;
      if (imp.home) state.home = imp.home;
      if (imp.pins && imp.pins.length) {
        state.quickLinks = imp.pins;
        if (imp.homePinIndex != null) state.homePinIndex = imp.homePinIndex;
      }
      let said = "Imported " + n + " settings";
      if (imp.home) said += ", Home";
      if (imp.pins && imp.pins.length) said += ", " + imp.pins.length + (imp.pins.length === 1 ? " pin" : " pins");
      if (imp.pinsMissing) said += " · " + imp.pinsMissing + (imp.pinsMissing === 1 ? " pin" : " pins") + " not found";
      settingsSay(said, "ok");
      renderSettings();
      render();
    };
    rd.readAsText(f);
  });
  inp.click();
}

async function resetSettingsToDefaults() {
  const keys = Object.keys(SETTINGS_DEFAULTS);
  let prev = {};
  try {
    prev = await browser.storage.local.get(keys);
  } catch {
    prev = {};
  }
  try {
    await browser.storage.local.set({ ...SETTINGS_DEFAULTS });
  } catch {
    settingsSay("Couldn't reset the settings. Try again.", "err");
    return;
  }
  state.settings = { ...SETTINGS_DEFAULTS };
  state.home = SETTINGS_DEFAULTS.homeFolder;
  state.quickLinks = [];
  state.homePinIndex = 0;
  state.undo.push({
    kind: "settings_reset",
    prev,
    prevHome: state.home,
    prevLinks: state.quickLinks,
  });
  settingsSay("Settings reset", "ok");
  renderSettings();
  render();
}

async function undoSettingsReset(action) {
  try {
    await browser.storage.local.set(action.prev || {});
  } catch {
    setStatus("Couldn't undo the reset. Try again.", "err");
    return;
  }
  state.settings = { ...SETTINGS_DEFAULTS, ...(action.prev || {}) };
  state.home = action.prevHome != null ? action.prevHome : null;
  state.quickLinks = (action.prevLinks || []).slice();
  setStatus("Reset undone", "ok");
  render();
}

// ------------------------------------------------------------------ modes

function configureSelects(mode) {
  const show = mode === "find" || mode === "history";
  el.scopeSel.hidden = !show;
  el.sortSel.hidden = !show;
  el.scopeSel.textContent = "";
  el.sortSel.textContent = "";
  const addOptions = (sel, pairs) => {
    for (const [value, label] of pairs) {
      const o = document.createElement("option");
      o.value = String(value);
      o.textContent = label;
      sel.appendChild(o);
    }
  };
  if (mode === "find") {
    addOptions(el.scopeSel, [["both", "All"], ["bookmarks", "Bookmarks"], ["folders", "Folders"]]);
    addOptions(el.sortSel, [["relevance", "Relevance"], ["name", "Name"], ["date", "Date"]]);
    el.scopeSel.value = state.scope;
    el.sortSel.value = state.sort;
  } else if (mode === "history") {
    addOptions(el.scopeSel, [["visited", "Visited"], ["closed", "Closed tabs"], ["both", "Both"]]);
    addOptions(el.sortSel, [["1", "Today"], ["7", "7 days"], ["30", "30 days"]]);
    el.scopeSel.value = state.histFilter;
    el.sortSel.value = String(state.histRange);
  }
}

function setMode(mode) {
  if (mode === state.mode) return;
  state.mode = mode;
  state.sel = 0;
  state.tabSelection = new Set();
  state.alsoTargets = [];
  for (const b of el.modeBtns) {
    const on = b.dataset.mode === mode;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
  }
  configureSelects(mode);
  el.titleRow.hidden = mode !== "save";
  el.search.placeholder = mode === "find"
    ? "Search bookmarks"
    : mode === "save"
    ? "Search folders"
    : mode === "tabs"
    ? "Filter tabs"
    : "Filter history";
  el.search.value = "";
  state.findQuery = "";
  if (mode === "save") {
    const pref = state.selectedFolderId || guessFolderForPage().folderId;
    state.selectedFolderId = pref;
    const i = state.list.findIndex((f) => f.id === pref);
    if (i >= 0) state.sel = i;
    render();
  } else if (mode === "find") {
    state.findResults = [];
    state.findQuery = "";
    render();
  } else if (mode === "tabs") {
    loadTabs();
  } else {
    loadHistory();
  }
  el.search.focus();
}

function bind() {
  el.modeBtns.forEach((b) => {
    b.addEventListener("click", () => setMode(b.dataset.mode));
  });

  el.search.addEventListener("input", () => {
    state.sel = 0;
    if (state.mode === "find") {
      scheduleFind();
    } else if (state.mode === "save") {
      render();
      const f = selectedFolder();
      if (f) state.selectedFolderId = f.id;
      refreshSelectedPath();
    } else if (state.mode === "tabs") {
      applyTabsFilter();
    } else {
      applyHistoryFilter();
    }
  });

  el.search.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (state.mode === "tabs" && e.shiftKey) extendTabSelection();
      else moveSel(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      moveSel(-1);
    } else if (e.key === " ") {
      if (state.mode === "tabs") {
        e.preventDefault();
        toggleTabSelection(state.tabRows[state.sel]);
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (state.mode === "save") {
        const f = state.list[state.sel];
        if (!state.settings.qsEnterAutoSave && f && f.id && f.id !== state.selectedFolderId) {
          // first Enter of two: choose the folder, don't save yet
          state.armedFolderId = f.id;
          state.selectedFolderId = f.id;
          render();
          refreshSelectedPath();
          return;
        }
        if (!enterIntentSave()) {
          // second-Enter mode, folder chosen but not yet armed
          state.armedFolderId = state.selectedFolderId;
          render();
          return;
        }
        state.armedFolderId = null;
        doSave(e.shiftKey);
      } else if (state.mode === "find") findActivateSelected();
      else if (state.mode === "tabs") {
        if (state.tabSelection.size >= 2) saveSelectedTabs(state.selectedFolderId);
        else activateTabRow(state.tabRows[state.sel]);
      } else openHistoryRow(state.histRows[state.sel]);
    }
  });

  el.list.addEventListener("click", (e) => {
    const wh = e.target.closest(".tab-window-header");
    if (wh) {
      const wid = Number(wh.dataset.windowId);
      setWindowFold(wid, !state.tabFolds[wid], e.altKey);
      return;
    }
    const hdr = e.target.closest(".band-header");
    if (hdr) {
      const band = hdr.dataset.band;
      state.bandsFolded[band] = !state.bandsFolded[band];
      render();
      return;
    }
    const row = e.target.closest(".row");
    if (!row) return;
    const idx = Number(row.dataset.idx);
    const marking = e.metaKey || e.ctrlKey;
    if (state.mode === "save") {
      const f = state.list[idx];
      if (f && f.id && marking) {
        // ⌘/Ctrl-click marks an "Also save to" target — it does NOT move the
        // primary selection (QBF's ctrlSelectedFolders semantics)
        const at = state.alsoTargets.findIndex((t) => t.id === f.id);
        if (at >= 0) state.alsoTargets.splice(at, 1);
        else state.alsoTargets.push({ id: f.id, path: f.path || f.title || "" });
        render();
        return;
      }
      state.sel = idx;
      if (f && f.id) {
        state.selectedFolderId = f.id;
        state.armedFolderId = null; // a click is an explicit choice
      }
    } else if (state.mode === "tabs") {
      const t = state.tabRows[idx];
      if (t && marking) {
        toggleTabSelection(t); // tab tick mark — selection cursor stays put
        return;
      }
      state.sel = idx;
    } else {
      state.sel = idx;
    }
    render();
  });
  el.list.addEventListener("dblclick", (e) => {
    const wh = e.target.closest(".tab-window-header");
    if (wh) {
      renameWindow(Number(wh.dataset.windowId));
      return;
    }
    const row = e.target.closest(".row");
    if (!row) return;
    state.sel = Number(row.dataset.idx);
    if (state.mode === "save") doSave(false);
    else if (state.mode === "find") findActivateSelected();
    else if (state.mode === "tabs") activateTabRow(state.tabRows[state.sel]);
    else openHistoryRow(state.histRows[state.sel]);
  });

  el.list.addEventListener("contextmenu", (e) => {
    const row = e.target.closest(".row");
    if (!row || row.classList.contains("band-header")) return;
    e.preventDefault();
    const f = state.list[Number(row.dataset.idx)];
    if (!f || !f.id) return;
    state.sel = Number(row.dataset.idx);
    state.selectedFolderId = f.id;
    openSaveContextMenu(e.clientX, e.clientY, f);
  });

  el.saveBtn.addEventListener("click", (e) => {
    if (state.mode === "tabs" && state.tabSelection.size >= 1) {
      saveSelectedTabs(state.selectedFolderId);
      return;
    }
    doSave(e.shiftKey);
  });
  el.removeBtn.addEventListener("click", () => {
    if (state.mode === "tabs") closeTabRow(state.tabRows[state.sel]);
    else doRemoveBookmark();
  });
  el.undoBtn.addEventListener("click", () => doUndo());
  el.backBtn.addEventListener("click", () => globalThis.close());
  el.settingsBtn.addEventListener("click", () => toggleSettings());

  el.scopeSel.addEventListener("change", () => {
    if (state.mode === "history") {
      state.histFilter = el.scopeSel.value;
      loadHistory();
      return;
    }
    state.scope = el.scopeSel.value;
    if (state.findQuery.trim()) runFind(state.findQuery);
  });
  el.sortSel.addEventListener("change", () => {
    if (state.mode === "history") {
      state.histRange = Number(el.sortSel.value) || 7;
      loadHistory();
      return;
    }
    state.sort = el.sortSel.value;
    if (state.findQuery.trim()) runFind(state.findQuery);
  });

  el.title.addEventListener("keydown", (e) => {
    if (e.key === " " && /(^|\s)#[^\s#]+\s*$/.test(el.title.value)) {
      commitOpenTag();
      el.title.value = el.title.value.replace(/\s+$/, "") + " ";
      e.preventDefault();
    } else if (e.key === "Enter") {
      e.preventDefault();
      doSave(e.shiftKey);
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key >= "1" && e.key <= "4") {
      e.preventDefault();
      setMode(["save", "find", "tabs", "history"][Number(e.key) - 1]);
      return;
    }
    if (state.mode === "save" && e.altKey && (e.metaKey || e.ctrlKey) && !e.shiftKey
      && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      // move the pin under the selection one place within the band
      e.preventDefault();
      const f = state.list[state.sel];
      if (f && f.id && rowIsPinned(f.id)) {
        applyPinMove(f.id, e.key === "ArrowUp" ? -1 : 1);
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
      const t = e.target;
      if (t && t.tagName === "INPUT" && t.value) return;
      e.preventDefault();
      doUndo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === "Backspace") {
      e.preventDefault();
      if (state.mode === "find") findDeleteSelected();
      else if (state.mode === "save") doRemoveBookmark();
      else if (state.mode === "tabs") closeTabRow(state.tabRows[state.sel]);
      return;
    }
    if (e.key === "F2") {
      if (state.mode === "find") {
        e.preventDefault();
        findRenameSelected();
      }
      return;
    }
    if (e.key === "Escape") {
      if (settingsOpen) {
        e.preventDefault();
        closeSettings();
        return;
      }
      if (menuEl) {
        closeSaveContextMenu();
        return;
      }
      if (state.search.value && document.activeElement === el.search) {
        el.search.value = "";
        if (state.mode === "find") runFind("");
        else render();
      } else {
        globalThis.close();
      }
    }
  });

  const saveBounds = () => {
    clearTimeout(state.boundsTimer);
    state.boundsTimer = setTimeout(() => {
      try {
        browser.storage.local.set({
          qbfWindowBounds: {
            width: globalThis.outerWidth,
            height: globalThis.outerHeight,
            left: globalThis.screenX,
            top: globalThis.screenY,
          },
        });
      } catch {
        // ignore
      }
    }, 500);
  };
  globalThis.addEventListener("resize", saveBounds);
  globalThis.addEventListener("move", saveBounds);
}

/**
 * The default-folder rule for the page being saved (window). When
 * `suggestEnhanced` is on, content signals (site concentration + name-word
 * overlap from the tree, D8) sit between the existing-bookmark parent and the
 * D1 fallback chain; when off this is exactly the D1 rule.
 */
function guessFolderForPage() {
  const url = (state.tab && state.tab.url) || "";
  const fallback = pickGuessFolder({
    folders: state.folders,
    existingBookmark: state.existing[0] || null,
    recentFolders: state.recent,
    usageCounts: state.usage,
    homeFolder: state.home,
  });
  if (!state.settings.suggestEnhanced || !isSaveableUrl(url)) {
    return { folderId: fallback, source: fallback ? "fallback" : "none" };
  }
  const stats = folderContentStats(state.nodes);
  const ranked = rankFoldersForPage({
    pageUrl: url,
    title: (state.tab && state.tab.title) || el.title.value || "",
    stats,
    usage: state.usage,
  });
  return guessFolderEnhanced({
    existingParentId: (state.existing[0] && state.existing[0].parentId) || null,
    contentRanked: ranked,
    fallbackId: fallback,
  });
}

async function init() {
  configureSelects(state.mode);
  await loadIndex();
  await loadStorage();
  await loadContext();
  state.selectedFolderId = guessFolderForPage().folderId;
  bind();
  render();
  // land the cursor on the guessed folder so Enter/Save uses it (setMode does
  // the same; without this the highlight stays on row 0 and selectedFolder()
  // would ignore the guess)
  if (state.selectedFolderId) {
    const i = state.list.findIndex((f) => f && f.id === state.selectedFolderId);
    if (i >= 0) {
      state.sel = i;
      render();
    }
  }
  await updateUndoButton();
  el.search.focus();
}

init();
