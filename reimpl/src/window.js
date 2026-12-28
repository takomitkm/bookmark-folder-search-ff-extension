// QBF reimplementation — main window (Save / Find; Tabs & History in D3).

import { composeTitle, parseTitleTags, isSaveableUrl } from "./core/util.js";
import { flattenTree } from "./core/paths.js";
import { rankFolders, searchBookmarks } from "./core/search.js";
import { decideSave, applySave } from "./core/save.js";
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
} from "./core/history.js";

const $ = (id) => document.getElementById(id);
const el = {
  backBtn: $("backBtn"),
  modeBtns: Array.from(document.querySelectorAll(".mode-btn")),
  titleRow: $("titleRow"),
  title: $("title"),
  tagChips: $("tagChips"),
  search: $("search"),
  scopeSel: $("scopeSel"),
  sortSel: $("sortSel"),
  selectedPath: $("selectedPath"),
  list: $("list"),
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
  tab: null,
  existing: [],
  selectedFolderId: null,
  list: [], // rendered rows: folders (save) or {node, step, score} (find)
  sel: 0,
  undo: new UndoStack(20),
  tags: [],
  originalTags: "",
  saving: false,
  // find
  findQuery: "",
  scope: "both",
  sort: "relevance",
  findResults: [],
  // tabs / history
  tabsAll: [],
  tabsGroups: [],
  tabRows: [],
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
  if (state.mode === "save") return state.list[state.sel] || null;
  return null;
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
    ]);
    state.recent = s.recentFolders || [];
    state.usage = s.folderUsageCounts || {};
    state.home = s.homeFolder || null;
  } catch {
    // defaults already set
  }
}

async function loadContext() {
  try {
    // active tab in a normal browser window; prefer the most recently accessed
    const active = await browser.tabs.query({ active: true, windowType: "normal" });
    active.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    state.tab = active[0] || null;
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
  el.selectedPath.textContent = "Save to: " + (f.path || f.title);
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
  el.saveBtn.hidden = !inSave;
  el.saveBtn.disabled = !saveable || !selectedFolder();
  if (inTabs) {
    el.removeBtn.textContent = "Close tab";
    el.removeBtn.disabled = state.tabRows.length === 0;
    el.removeBtn.hidden = state.tabRows.length === 0;
  } else {
    el.removeBtn.textContent = "Remove";
    el.removeBtn.disabled = false;
    el.removeBtn.hidden = !(inSave && samePageExisting());
  }
  el.titleRow.hidden = !inSave;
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
      setStatus("Saved", "ok");
      saved = true;
    }
    await afterMutation();
    await updateUndoButton();
  } catch (e) {
    setStatus("Couldn't save. " + (e && e.message ? e.message : String(e)), "err");
  } finally {
    state.saving = false;
  }
  if (saved && keepOpen) el.search.focus();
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
  const filtered = filterTabs(state.tabsAll, q);
  state.tabsGroups = groupTabsByWindow(filtered);
  state.tabRows = state.tabsGroups.flatMap((g) => g.tabs);
  if (state.sel >= state.tabRows.length) state.sel = 0;
  render();
}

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
  for (const g of groups) {
    const h = document.createElement("div");
    h.className = "row-head";
    h.textContent = g.label + " — " + g.tabs.length + " tab" + (g.tabs.length === 1 ? "" : "s");
    frag.appendChild(h);
    for (const t of g.tabs) {
      const idx = flat++;
      const row = document.createElement("div");
      row.className = "row" + (idx === state.sel ? " selected" : "");
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", idx === state.sel ? "true" : "false");
      row.dataset.idx = String(idx);
      row.dataset.id = String(t.id);
      row.title = t.url || "";
      const name = document.createElement("span");
      name.className = "row-name";
      const mark = state.bookmarkedUrls.has(t.url || "") ? "✓ " : "";
      name.textContent = mark + (t.title || t.url || "(untitled)");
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
  let rows;
  if (q) {
    rows = rankFolders(q, state.folders, state.usage).slice(0, 30).map((r) => r.folder);
  } else {
    rows = state.folders.slice(0, 300);
  }
  state.list = rows;
  if (state.sel < 0 || state.sel >= rows.length) state.sel = 0;
  if (!rows.length) {
    const d = document.createElement("div");
    d.className = "empty";
    d.textContent = q ? "No folders match" : "No folders";
    el.list.appendChild(d);
    return;
  }
  el.list.appendChild(renderFolderRows(rows, !q));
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
  state.sel = Math.max(0, Math.min(n - 1, state.sel + delta));
  if (state.mode === "save") {
    const f = state.list[state.sel];
    if (f) state.selectedFolderId = f.id;
  }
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
    const pref = state.selectedFolderId || pickGuessFolder({
      folders: state.folders,
      existingBookmark: state.existing[0] || null,
      recentFolders: state.recent,
      usageCounts: state.usage,
      homeFolder: state.home,
    });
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
      moveSel(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      moveSel(-1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (state.mode === "save") doSave(e.shiftKey);
      else if (state.mode === "find") findActivateSelected();
      else if (state.mode === "tabs") activateTabRow(state.tabRows[state.sel]);
      else openHistoryRow(state.histRows[state.sel]);
    }
  });

  el.list.addEventListener("click", (e) => {
    const row = e.target.closest(".row");
    if (!row) return;
    state.sel = Number(row.dataset.idx);
    if (state.mode === "save") {
      const f = state.list[state.sel];
      if (f) state.selectedFolderId = f.id;
    }
    render();
  });
  el.list.addEventListener("dblclick", (e) => {
    const row = e.target.closest(".row");
    if (!row) return;
    state.sel = Number(row.dataset.idx);
    if (state.mode === "save") doSave(false);
    else if (state.mode === "find") findActivateSelected();
    else if (state.mode === "tabs") activateTabRow(state.tabRows[state.sel]);
    else openHistoryRow(state.histRows[state.sel]);
  });

  el.saveBtn.addEventListener("click", (e) => doSave(e.shiftKey));
  el.removeBtn.addEventListener("click", () => {
    if (state.mode === "tabs") closeTabRow(state.tabRows[state.sel]);
    else doRemoveBookmark();
  });
  el.undoBtn.addEventListener("click", () => doUndo());
  el.backBtn.addEventListener("click", () => globalThis.close());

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

async function init() {
  configureSelects(state.mode);
  await loadIndex();
  await loadStorage();
  await loadContext();
  state.selectedFolderId = pickGuessFolder({
    folders: state.folders,
    existingBookmark: state.existing[0] || null,
    recentFolders: state.recent,
    usageCounts: state.usage,
    homeFolder: state.home,
  });
  bind();
  render();
  await updateUndoButton();
  el.search.focus();
}

init();
