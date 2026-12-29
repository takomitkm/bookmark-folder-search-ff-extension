// Unit tests for pure core modules — run with: deno test reimpl/tests/

import assert from "node:assert/strict";
import {
  stripDiacritics,
  norm,
  frecencyBoost,
  parseTitleTags,
  composeTitle,
  normalizeUrl,
  isSaveableUrl,
  dayKey,
  dayLabel,
  groupByDay,
  decodeHtmlEntities,
  titleFromHtml,
} from "../src/core/util.js";
import { flattenTree, ancestorChain, childrenOf } from "../src/core/paths.js";
import { folderScore, rankFolders, bookmarkScore, searchBookmarks } from "../src/core/search.js";
import { decideSave, applySave, decideMultiSave, applyMultiSave } from "../src/core/save.js";
import { UndoStack, reverseAction } from "../src/core/undo.js";
import {
  MAX_RECENT,
  LAST_SAVE_TTL,
  pushRecentFolder,
  bumpUsage,
  pickGuessFolder,
  saveIsFresh,
  makeLastSave,
} from "../src/core/store.js";
import { tokensMatch } from "../src/core/search.js";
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
} from "../src/core/history.js";
import {
  SETTINGS_DEFAULTS,
  validateSettings,
  resolveFolderRef,
  resolvePinRefs,
  buildSettingsExport,
  importSettings,
  reorderPins,
  effectiveHome,
  pinnedRowIds,
  pinStateFromOrder,
  movePin,
  recentBandIds,
  effectiveQuickSaveCloseDelay,
  hhmmToMinutes,
  minutesToHhmm,
  exportStamp,
} from "../src/core/settings.js";
import {
  siteOf,
  pageWords,
  folderContentStats,
  rankFoldersForPage,
  guessFolderEnhanced,
} from "../src/core/recommend.js";
import {
  SNAPSHOT_ALARM_NAME,
  SNAPSHOT_HTML_PREFIX,
  isCaptureDue,
  nextAlarmTime,
  retentionClamp,
  buildNetscapeHtml,
  appendSettingsBundle,
  snapshotKeys,
  pruneKeys,
  bookmarksExportName,
} from "../src/core/snapshot.js";

const TREE = [
  {
    id: "root________",
    type: "folder",
    title: "",
    children: [
      {
        id: "toolbar_____",
        parentId: "root________",
        title: "Bookmarks Toolbar",
        type: "folder",
        index: 0,
        children: [
          {
            id: "f1",
            parentId: "toolbar_____",
            title: "Web Tools",
            type: "folder",
            index: 0,
            children: [
              {
                id: "f2",
                parentId: "f1",
                title: "Downloaders",
                type: "folder",
                index: 0,
                children: [
                  {
                    id: "b1",
                    parentId: "f2",
                    title: "wget manual",
                    url: "https://www.gnu.org/software/wget/",
                    type: "bookmark",
                    index: 0,
                    dateAdded: 100,
                  },
                ],
              },
              {
                id: "b2",
                parentId: "f1",
                title: "curl - the command line",
                url: "https://curl.se/docs/manual.html",
                type: "bookmark",
                index: 1,
                dateAdded: 300,
              },
            ],
          },
          {
            id: "f3",
            parentId: "toolbar_____",
            title: "中文收藏",
            type: "folder",
            index: 1,
            children: [
              {
                id: "b3",
                parentId: "f3",
                title: "中文标题测试",
                url: "https://zh.wikipedia.org/wiki/中文",
                type: "bookmark",
                index: 0,
                dateAdded: 200,
              },
            ],
          },
          {
            id: "f4",
            parentId: "toolbar_____",
            title: "Café Möller",
            type: "folder",
            index: 2,
            children: [],
          },
        ],
      },
    ],
  },
];

// ---------------------------------------------------------------- util

Deno.test("util: stripDiacritics / norm", () => {
  assert.equal(stripDiacritics("Café Möller"), "Cafe Moller");
  assert.equal(norm("Café"), "cafe");
  assert.equal(norm("MiXeD"), "mixed");
});

Deno.test("util: frecencyBoost", () => {
  assert.equal(frecencyBoost(0), 1);
  assert.ok(Math.abs(frecencyBoost(9) - (1 + Math.log2(10) * 0.3)) < 1e-9);
  assert.ok(frecencyBoost(100) > frecencyBoost(1));
});

Deno.test("util: parseTitleTags / composeTitle round trip", () => {
  const p = parseTitleTags("Curl tutorial #linux #tools");
  assert.equal(p.title, "Curl tutorial");
  assert.deepEqual(p.tags, ["linux", "tools"]);
  assert.equal(composeTitle(p.title, p.tags), "Curl tutorial #linux #tools");
  const plain = parseTitleTags("No tags here");
  assert.equal(plain.title, "No tags here");
  assert.deepEqual(plain.tags, []);
  // a '#' inside the title is not a tag unless at the end
  const mid = parseTitleTags("C# guide");
  assert.equal(mid.title, "C# guide");
  assert.deepEqual(mid.tags, []);
});

Deno.test("util: normalizeUrl", () => {
  assert.equal(normalizeUrl("example.com"), "https://example.com/");
  assert.equal(normalizeUrl("  https://example.com/a?b=1  "), "https://example.com/a?b=1");
  assert.equal(normalizeUrl("http://example.com/x"), "http://example.com/x");
  assert.equal(normalizeUrl("javascript:alert(1)"), null);
  assert.equal(normalizeUrl("not a url"), null);
  assert.equal(normalizeUrl(""), null);
});

Deno.test("util: isSaveableUrl", () => {
  assert.equal(isSaveableUrl("https://example.com"), true);
  assert.equal(isSaveableUrl("http://example.com"), true);
  assert.equal(isSaveableUrl("file:///tmp/a"), true);
  assert.equal(isSaveableUrl("about:blank"), false);
  assert.equal(isSaveableUrl("javascript:void(0)"), false);
  assert.equal(isSaveableUrl(""), false);
});

Deno.test("util: dayKey / dayLabel / groupByDay", () => {
  const now = new Date(2026, 11, 29, 12, 0, 0).getTime();
  assert.equal(dayKey(new Date(2026, 11, 29, 1, 0, 0).getTime()), "2026-12-29");
  assert.equal(dayLabel(new Date(2026, 11, 29, 1, 0, 0).getTime(), now), "Today");
  assert.equal(dayLabel(new Date(2026, 11, 28, 23, 0, 0).getTime(), now), "Yesterday");
  assert.equal(dayLabel(new Date(2026, 11, 20, 1, 0, 0).getTime(), now), "2026-12-20");
  const items = [
    { id: 1, ts: new Date(2026, 11, 20).getTime() },
    { id: 2, ts: new Date(2026, 11, 29).getTime() },
    { id: 3, ts: new Date(2026, 11, 20, 5).getTime() },
  ];
  const groups = groupByDay(items, (i) => i.ts, now);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].key, "2026-12-29");
  assert.equal(groups[1].key, "2026-12-20");
  assert.deepEqual(groups[1].items.map((i) => i.id), [1, 3]);
});

Deno.test("util: decodeHtmlEntities / titleFromHtml", () => {
  assert.equal(decodeHtmlEntities("A &amp; B &#39;x&#x27;"), "A & B 'x'");
  assert.equal(titleFromHtml("<html><head><title> Hi &amp; Bye </title></head></html>"), "Hi & Bye");
  assert.equal(
    titleFromHtml('<html><head><meta property="og:title" content="OG Title"></head></html>'),
    "OG Title",
  );
  assert.equal(titleFromHtml("<html><body>no title here</body></html>"), "");
});

// ---------------------------------------------------------------- paths

Deno.test("paths: flattenTree builds paths and excludes invisible root", () => {
  const flat = flattenTree(TREE);
  assert.ok(!flat.byId.has("root________"));
  assert.equal(flat.byId.size, 8);
  assert.equal(flat.folders.length, 5); // toolbar, f1, f2, f3, f4
  const b1 = flat.byId.get("b1");
  assert.equal(b1.path, "Bookmarks Toolbar > Web Tools > Downloaders > wget manual");
  assert.deepEqual(b1.pathParts, ["Bookmarks Toolbar", "Web Tools", "Downloaders", "wget manual"]);
  assert.equal(flat.byId.get("f4").path, "Bookmarks Toolbar > Café Möller");
  assert.equal(flat.byId.get("f4").title, "Café Möller");
});

Deno.test("paths: ancestorChain and childrenOf", () => {
  const flat = flattenTree(TREE);
  const chain = ancestorChain(flat.byId, "f2");
  assert.deepEqual(chain.map((n) => n.id), ["toolbar_____", "f1", "f2"]);
  const kids = childrenOf(flat.nodes, "f1");
  assert.deepEqual(kids.map((n) => n.id), ["f2", "b2"]);
});

// ---------------------------------------------------------------- search

Deno.test("search: folderScore steps", () => {
  const flat = flattenTree(TREE);
  const f = (id) => flat.byId.get(id);
  assert.equal(folderScore("downloaders", f("f2")).step, 5); // exact title
  assert.equal(folderScore("down", f("f2")).step, 4); // prefix
  assert.equal(folderScore("tools", f("f1")).step, 3); // word start
  assert.equal(folderScore("eb too", f("f1")).step, 2); // substring in title
  assert.equal(folderScore("web tools", f("f2")).step, 1); // path only (title is Downloaders)
  assert.equal(folderScore("tools web", f("f2")).step, 1); // token order is irrelevant
  assert.equal(folderScore("zzz", f("f1")), null);
  assert.equal(folderScore("", f("f1")), null);
  // diacritics + case
  assert.equal(folderScore("cafe moller", f("f4")).step, 5);
  assert.equal(folderScore("CAFÉ", f("f4")).step, 4);
  // CJK substring
  assert.equal(folderScore("中文", f("f3")).step, 4);
});

Deno.test("search: rankFolders orders by step then frecency then name", () => {
  const flat = flattenTree(TREE);
  const ranked = rankFolders("web", flat.folders, {});
  assert.equal(ranked[0].folder.id, "f1"); // Web Tools prefix (path-only folder would be f2: "Web Tools" in path)
  // "web" also matches Downloaders through its path (step 1)
  assert.ok(ranked.some((r) => r.folder.id === "f2" && r.step === 1));
  const usage = { f2: 1000 };
  const ranked2 = rankFolders("web", flat.folders, usage);
  assert.equal(ranked2[0].folder.id, "f1"); // frecency never crosses a step
  // same step, higher usage first
  const ranked3 = rankFolders("tools", flat.folders, { f2: 5 });
  assert.equal(ranked3[0].folder.id, "f1"); // f1 title match step3, f2 path match step1
});

Deno.test("search: bookmarkScore / searchBookmarks", () => {
  const flat = flattenTree(TREE);
  assert.equal(bookmarkScore("wget", flat.byId.get("b1")).step, 4);
  assert.equal(bookmarkScore("manual", flat.byId.get("b1")).step, 3);
  assert.equal(bookmarkScore("gnu.org", flat.byId.get("b1")).step, 1); // url hit
  assert.equal(bookmarkScore("中文", flat.byId.get("b3")).step, 4);
  assert.equal(bookmarkScore("zzz", flat.byId.get("b1")), null);

  const both = searchBookmarks("web", flat.nodes, { scope: "both" });
  assert.ok(both.find((r) => r.node.id === "b1")); // path "Bookmarks Toolbar > Web Tools > Downloaders > wget manual"
  assert.ok(both.find((r) => r.node.id === "f1"));
  const foldersOnly = searchBookmarks("web", flat.nodes, { scope: "folders" });
  assert.ok(foldersOnly.every((r) => r.node.type === "folder"));
  assert.ok(foldersOnly.find((r) => r.node.id === "f1"));
  const bmOnly = searchBookmarks("manual", flat.nodes, { scope: "bookmarks" });
  // b1 matches on title (step 3), b2 matches on URL (manual.html, step 1)
  assert.deepEqual(bmOnly.map((r) => r.node.id), ["b1", "b2"]);
  const byName = searchBookmarks("web", flat.nodes, { scope: "both", sort: "name" });
  // folders before bookmarks; within folders name order
  const types = byName.map((r) => r.node.type);
  assert.equal(types.indexOf("bookmark"), types.filter((t) => t === "folder").length);
  const byDate = searchBookmarks("web", flat.nodes, { scope: "bookmarks", sort: "date" });
  // both b1 and b2 match through the "Web Tools" path; date desc -> b2 (300) then b1 (100)
  assert.deepEqual(byDate.map((r) => r.node.id), ["b2", "b1"]);
});

Deno.test("search: project folder fields", () => {
  const folders = [
    { id: "a", title: "Work", path: "Bookmarks Toolbar > Work" },
    { id: "b", title: "Work", path: "Other Bookmarks > Work" },
    { id: "c", title: "Web Tools", path: "Bookmarks Toolbar > Web Tools" },
  ];
  const r = rankFolders("work", folders, { b: 3 });
  assert.equal(r.length, 2);
  assert.equal(r[0].folder.id, "b"); // same step 5 -> frecency decides
});

// ---------------------------------------------------------------- save

Deno.test("save: decideSave cases", () => {
  assert.deepEqual(decideSave({ existing: [], folderId: "f1", title: "T" }), { action: "create" });
  const inFolder = [{ id: "b1", parentId: "f1", title: "T" }];
  assert.deepEqual(decideSave({ existing: inFolder, folderId: "f1", title: "T" }), {
    action: "noop",
    bookmarkId: "b1",
  });
  assert.deepEqual(decideSave({ existing: inFolder, folderId: "f1", title: "New" }), {
    action: "rename",
    bookmarkId: "b1",
    prevTitle: "T",
  });
  const elsewhere = [{ id: "b2", parentId: "f9", title: "T" }];
  assert.deepEqual(decideSave({ existing: elsewhere, folderId: "f1", title: "T" }), {
    action: "move",
    bookmarkId: "b2",
    prevTitle: "T",
    prevParentId: "f9",
  });
  assert.deepEqual(decideSave({ existing: elsewhere, folderId: "f1", title: "New" }), {
    action: "move_rename",
    bookmarkId: "b2",
    prevTitle: "T",
    prevParentId: "f9",
  });
});

function fakeApi() {
  const calls = [];
  let nextId = 0;
  return {
    calls,
    create: async (d) => {
      calls.push(["create", d]);
      return { id: "new" + ++nextId, ...d };
    },
    update: async (id, c) => {
      calls.push(["update", id, c]);
      return { id, ...c };
    },
    move: async (id, d) => {
      calls.push(["move", id, d]);
      return { id, ...d };
    },
    remove: async (id) => {
      calls.push(["remove", id]);
    },
  };
}

Deno.test("save: applySave call sequences and undo records", async () => {
  const api = fakeApi();
  const r1 = await applySave(api, { action: "create" }, { folderId: "f1", title: "T", url: "https://e.x/" });
  assert.equal(r1.action, "create");
  assert.deepEqual(r1.undo, { kind: "create", bookmarkId: "new1", parentId: "f1" });
  assert.deepEqual(api.calls[0], ["create", { parentId: "f1", title: "T", url: "https://e.x/" }]);

  const r2 = await applySave(api, { action: "rename", bookmarkId: "b1", prevTitle: "Old" }, {
    folderId: "f1",
    title: "New",
    url: "https://e.x/",
  });
  assert.deepEqual(r2.undo, { kind: "rename", bookmarkId: "b1", prevTitle: "Old" });
  assert.deepEqual(api.calls[1], ["update", "b1", { title: "New" }]);

  const r3 = await applySave(api, {
    action: "move_rename",
    bookmarkId: "b2",
    prevTitle: "T",
    prevParentId: "f9",
  }, { folderId: "f1", title: "New", url: "https://e.x/" });
  assert.deepEqual(r3.undo, {
    kind: "move_rename",
    bookmarkId: "b2",
    prevParentId: "f9",
    prevTitle: "T",
  });
  assert.deepEqual(api.calls.slice(2, 4), [
    ["move", "b2", { parentId: "f1" }],
    ["update", "b2", { title: "New" }],
  ]);

  const r4 = await applySave(api, { action: "noop", bookmarkId: "b1" }, {
    folderId: "f1",
    title: "T",
    url: "https://e.x/",
  });
  assert.equal(r4.undo, null);
  assert.equal(api.calls.length, 4);
});

// ---------------------------------------------------------------- undo

Deno.test("undo: stack limit and LIFO", () => {
  const s = new UndoStack(3);
  s.push({ kind: "create", n: 1 });
  s.push({ kind: "create", n: 2 });
  s.push({ kind: "create", n: 3 });
  s.push({ kind: "create", n: 4 });
  assert.equal(s.size, 3);
  assert.equal(s.pop().n, 4);
  assert.equal(s.pop().n, 3);
  assert.equal(s.pop().n, 2);
  assert.equal(s.pop(), null);
});

Deno.test("undo: reverseAction kinds", async () => {
  const api = fakeApi();
  await reverseAction(api, { kind: "create", bookmarkId: "b1" });
  await reverseAction(api, { kind: "rename", bookmarkId: "b1", prevTitle: "Old" });
  await reverseAction(api, { kind: "move", bookmarkId: "b1", prevParentId: "f9" });
  await reverseAction(api, { kind: "move_rename", bookmarkId: "b1", prevParentId: "f9", prevTitle: "Old" });
  await reverseAction(api, { kind: "delete", parentId: "f1", title: "T", url: "https://e.x/" });
  await reverseAction(api, {
    kind: "delete_batch",
    shots: [
      { parentId: "f1", title: "A", url: "https://a/" },
      { parentId: "f1", title: "B", url: "https://b/" },
    ],
  });
  assert.deepEqual(api.calls[0], ["remove", "b1"]);
  assert.deepEqual(api.calls[1], ["update", "b1", { title: "Old" }]);
  assert.deepEqual(api.calls[2], ["move", "b1", { parentId: "f9" }]);
  assert.deepEqual(api.calls[3], ["move", "b1", { parentId: "f9" }]);
  assert.deepEqual(api.calls[4], ["update", "b1", { title: "Old" }]);
  assert.deepEqual(api.calls[5], ["create", { parentId: "f1", title: "T", url: "https://e.x/" }]);
  assert.equal(api.calls.length, 8);
  await assert.rejects(() => reverseAction(api, { kind: "nope" }));
});

// ---------------------------------------------------------------- store

Deno.test("store: recent folders dedupe and cap", () => {
  let r = [];
  for (let i = 0; i < MAX_RECENT + 2; i++) r = pushRecentFolder(r, "f" + i, "P > f" + i);
  assert.equal(r.length, MAX_RECENT);
  assert.equal(r[0].id, "f" + (MAX_RECENT + 1));
  r = pushRecentFolder(r, "f3", "P > f3");
  assert.equal(r.length, MAX_RECENT);
  assert.equal(r[0].id, "f3");
  assert.equal(r.filter((x) => x.id === "f3").length, 1);
});

Deno.test("store: bumpUsage", () => {
  const u = bumpUsage({}, "f1");
  assert.deepEqual(u, { f1: 1 });
  const u2 = bumpUsage(u, "f1");
  assert.deepEqual(u2, { f1: 2 });
  assert.deepEqual(u, { f1: 1 }); // original untouched
});

Deno.test("store: pickGuessFolder precedence", () => {
  const folders = [{ id: "f1" }, { id: "f2" }, { id: "f3" }];
  assert.equal(
    pickGuessFolder({
      folders,
      existingBookmark: { parentId: "f2" },
      recentFolders: [{ id: "f1" }, { id: "f3" }],
      usageCounts: { f3: 99 },
      homeFolder: { id: "f1" },
    }),
    "f2",
  );
  assert.equal(
    pickGuessFolder({
      folders,
      existingBookmark: null,
      recentFolders: [{ id: "f1" }, { id: "f3" }],
      usageCounts: { f3: 5 },
      homeFolder: { id: "f1" },
    }),
    "f3",
  );
  assert.equal(
    pickGuessFolder({
      folders,
      existingBookmark: null,
      recentFolders: [{ id: "gone" }],
      usageCounts: {},
      homeFolder: { id: "f1" },
    }),
    "f1",
  );
  assert.equal(
    pickGuessFolder({ folders, existingBookmark: null, recentFolders: [], usageCounts: {}, homeFolder: null }),
    null,
  );
  // stale existing parent (folder deleted) is not used
  assert.equal(
    pickGuessFolder({
      folders,
      existingBookmark: { parentId: "gone" },
      recentFolders: [{ id: "f3" }],
      usageCounts: {},
    }),
    "f3",
  );
});

Deno.test("store: lastSave freshness TTL boundary", () => {
  const now = 1_000_000_000_000;
  const rec = makeLastSave({ kind: "create", bookmarkId: "b1" }, "https://e.x/", now);
  assert.equal(saveIsFresh(rec, now + LAST_SAVE_TTL), true);
  assert.equal(saveIsFresh(rec, now + LAST_SAVE_TTL + 1), false);
  assert.equal(saveIsFresh(null, now), false);
  assert.equal(saveIsFresh({ kind: "create" }, now), false);
});

// ---------------------------------------------------------------- history / tabs

Deno.test("search: tokensMatch", () => {
  assert.equal(tokensMatch("", "a"), true);
  assert.equal(tokensMatch("curl", "Curl tutorial"), true);
  assert.equal(tokensMatch("curl manual", "Curl tutorial", "curl.se/docs/manual"), true);
  assert.equal(tokensMatch("curl zzz", "Curl tutorial"), false);
  assert.equal(tokensMatch("cafe", "Café Möller"), true);
});

Deno.test("history: flattenClosedSessions", () => {
  const sessions = [
    { tab: { url: "https://a/", title: "A", lastAccessed: 100 } },
    {
      window: {
        lastModified: 200,
        tabs: [
          { url: "https://b/", title: "B", lastAccessed: 150 },
          { url: "https://c/", title: "", lastAccessed: 160 },
        ],
      },
    },
    { tab: { url: "", title: "no url" } },
  ];
  const rows = flattenClosedSessions(sessions);
  assert.deepEqual(rows.map((r) => r.url), ["https://a/", "https://b/", "https://c/"]);
  assert.equal(rows[2].title, "https://c/"); // falls back to URL
  assert.equal(rows[0].time, 100);
  assert.equal(rows[1].time, 200); // window.lastModified used for its tabs
});

Deno.test("history: buildHistoryRows filter and order", () => {
  const visited = [
    { url: "https://v1/", title: "V1", lastVisitTime: 300 },
    { url: "https://v2/", title: "V2", lastVisitTime: 100 },
  ];
  const closed = [{ url: "https://c1/", title: "C1", time: 200 }];
  const both = buildHistoryRows({ visited, closed, filter: "both" });
  assert.deepEqual(both.map((r) => r.url), ["https://v1/", "https://c1/", "https://v2/"]);
  assert.deepEqual(both.map((r) => r.kind), ["visited", "closed", "visited"]);
  const v = buildHistoryRows({ visited, closed, filter: "visited" });
  assert.deepEqual(v.map((r) => r.url), ["https://v1/", "https://v2/"]);
  const c = buildHistoryRows({ visited, closed, filter: "closed" });
  assert.deepEqual(c.map((r) => r.url), ["https://c1/"]);
});

Deno.test("history: historyGroups by local day", () => {
  const now = new Date(2026, 11, 29, 12, 0, 0).getTime();
  const rows = [
    { url: "a", time: new Date(2026, 11, 29, 9).getTime() },
    { url: "b", time: new Date(2026, 11, 28, 9).getTime() },
    { url: "c", time: new Date(2026, 11, 29, 8).getTime() },
  ];
  const groups = historyGroups(rows, now);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].label, "Today");
  assert.equal(groups[0].items.length, 2);
  assert.equal(groups[1].label, "Yesterday");
});

Deno.test("history: filterHistory / filterTabs", () => {
  const rows = [
    { title: "Curl tutorial", url: "https://curl.se/" },
    { title: "Café Möller", url: "https://moeller.example/" },
  ];
  assert.equal(filterHistory(rows, "").length, 2);
  assert.equal(filterHistory(rows, "curl").length, 1);
  assert.equal(filterHistory(rows, "cafe").length, 1);
  assert.equal(filterHistory(rows, "zzz").length, 0);
  const tabs = [
    { title: "News", url: "https://news.example/1" },
    { title: "Docs", url: "https://docs.example/2" },
  ];
  assert.equal(filterTabs(tabs, "news").length, 1);
  assert.equal(filterTabs(tabs, "docs example").length, 1);
  assert.equal(filterTabs(tabs, "").length, 2);
});

Deno.test("history: groupTabsByWindow", () => {
  const tabs = [
    { id: 1, windowId: 10, index: 1, title: "A" },
    { id: 2, windowId: 10, index: 0, title: "B" },
    { id: 3, windowId: 20, index: 0, title: "C" },
    { id: 4, windowId: 10, index: 2, title: "D" },
  ];
  const groups = groupTabsByWindow(tabs);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].windowId, 10);
  assert.equal(groups[0].label, "Window 1");
  assert.deepEqual(groups[0].tabs.map((t) => t.id), [2, 1, 4]);
  assert.equal(groups[1].windowId, 20);
  assert.equal(groups[1].label, "Window 2");
});

Deno.test("history: rangeStart", () => {
  const now = 1_000_000_000_000;
  assert.equal(rangeStart(7, now), now - 7 * 24 * 60 * 60 * 1000);
  assert.equal(rangeStart(1, now), now - 24 * 60 * 60 * 1000);
});

// ---------------------------------------------------------------- settings

const SETTINGS_FOLDERS = [
  { id: "toolbar_____", path: "Bookmarks Toolbar" },
  { id: "f1", path: "Bookmarks Toolbar > Web Tools" },
  { id: "f2", path: "Bookmarks Toolbar > Web Tools > Downloaders" },
  { id: "f3", path: "Bookmarks Toolbar > Reading" },
];

Deno.test("settings: validateSettings drops wrong types, unknown keys and out-of-range values", () => {
  const v = validateSettings({
    saveCloseDelay: 500,
    qsCloseDelay: "fast",
    qsEnterAutoSave: false,
    uiCornerStyle: "bogus",
    themeMode: "dark",
    snapshotSchedule: "hourly",
    snapshotTime: "25:00",
    snapshotRetention: 99,
    animationSpeed: 0,
    unknownKey: 1,
  });
  assert.deepEqual(v, {
    saveCloseDelay: 500,
    qsEnterAutoSave: false,
    themeMode: "dark",
    snapshotRetention: 30,
    animationSpeed: 0.05,
  });
  assert.deepEqual(validateSettings(null), {});
  assert.deepEqual(validateSettings([1, 2]), {});
  // defaults are valid input to themselves (round-trip)
  assert.deepEqual(validateSettings(SETTINGS_DEFAULTS), SETTINGS_DEFAULTS);
});

Deno.test("settings: resolveFolderRef by id first, then unique path, never guess", () => {
  // same profile: id wins and current path is returned
  assert.deepEqual(resolveFolderRef({ id: "f2", path: "Old > Path" }, SETTINGS_FOLDERS), {
    id: "f2",
    path: "Bookmarks Toolbar > Web Tools > Downloaders",
  });
  // other profile: id is dead, path resolves
  assert.deepEqual(resolveFolderRef({ id: "other-id", path: "Bookmarks Toolbar > Reading" }, SETTINGS_FOLDERS), {
    id: "f3",
    path: "Bookmarks Toolbar > Reading",
  });
  // missing path -> null; no path and dead id -> null
  assert.equal(resolveFolderRef({ id: "dead", path: "Nowhere" }, SETTINGS_FOLDERS), null);
  assert.equal(resolveFolderRef({ id: "dead", path: "" }, SETTINGS_FOLDERS), null);
  assert.equal(resolveFolderRef(null, SETTINGS_FOLDERS), null);
  // ambiguous path -> null (two folders share it)
  const dup = SETTINGS_FOLDERS.concat([{ id: "f9", path: "Bookmarks Toolbar > Reading" }]);
  assert.equal(resolveFolderRef({ id: "dead", path: "Bookmarks Toolbar > Reading" }, dup), null);
});

Deno.test("settings: resolvePinRefs drops missing and dedupes", () => {
  const r = resolvePinRefs(
    [
      { id: "dead", path: "Bookmarks Toolbar > Web Tools" },
      { id: "f1", path: "Bookmarks Toolbar > Web Tools" }, // same folder -> deduped
      { id: "dead2", path: "Nowhere" },
      { id: "f3", path: "Bookmarks Toolbar > Reading" },
    ],
    SETTINGS_FOLDERS,
  );
  assert.deepEqual(r.refs.map((x) => x.id), ["f1", "f3"]);
  assert.equal(r.missing, 1);
});

Deno.test("settings: buildSettingsExport carries values, folder refs and stamp", () => {
  const stored = {
    saveCloseDelay: 250,
    homeFolder: { id: "f2", path: "Bookmarks Toolbar > Web Tools > Downloaders" },
    quickLinks: [{ id: "f3", path: "Bookmarks Toolbar > Reading" }, { id: "gone", path: "Gone" }],
    homePinIndex: 1,
  };
  const now = new Date("2026-12-29T08:15:00Z");
  const exp = buildSettingsExport(stored, SETTINGS_FOLDERS, now);
  assert.equal(exp.saveCloseDelay, 250);
  assert.equal(exp.qsCloseDelay, SETTINGS_DEFAULTS.qsCloseDelay);
  assert.deepEqual(exp._homeFolder, { id: "f2", path: "Bookmarks Toolbar > Web Tools > Downloaders" });
  assert.deepEqual(exp._quickLinks, [{ id: "f3", path: "Bookmarks Toolbar > Reading" }]);
  assert.equal(exp._homePinIndex, 1);
  assert.equal(exp._exportVersion, "1.0.0");
  assert.equal(exp._exportDate, now.toISOString());
  // export -> import round trip in a fresh profile (all ids minted anew)
  const fresh = SETTINGS_FOLDERS.map((f, i) => ({ id: "new" + i, path: f.path }));
  const imp = importSettings(JSON.parse(JSON.stringify(exp)), fresh);
  assert.equal(imp.values.saveCloseDelay, 250);
  assert.deepEqual(imp.home, { id: "new2", path: "Bookmarks Toolbar > Web Tools > Downloaders" });
  assert.deepEqual(imp.pins, [{ id: "new3", path: "Bookmarks Toolbar > Reading" }]);
  assert.equal(imp.pinsMissing, 0);
  assert.equal(imp.homePinIndex, 1);
});

Deno.test("settings: importSettings counts unresolved pins and tolerates a legacy shape", () => {
  const imp = importSettings(
    {
      saveCloseDelay: 100,
      _homeFolder: { id: "dead", path: "No Such" },
      _quickLinks: [{ id: "dead", path: "No Such" }, { id: "f1", path: "Bookmarks Toolbar > Web Tools" }],
      _homePinIndex: 0,
    },
    SETTINGS_FOLDERS,
  );
  assert.equal(imp.home, null);
  assert.equal(imp.pinsMissing, 1);
  assert.deepEqual(imp.pins.map((p) => p.id), ["f1"]);
  // no _quickLinks at all -> pins null (import leaves stored pins alone)
  const imp2 = importSettings({ saveCloseDelay: 100 }, SETTINGS_FOLDERS);
  assert.equal(imp2.pins, null);
  assert.equal(imp2.home, null);
});

Deno.test("settings: reorderPins follows the given order and keeps unnamed refs after", () => {
  const ql = [{ id: "a" }, { id: "b" }, { id: "c" }];
  assert.deepEqual(reorderPins(ql, ["c", "a", "b"]).map((x) => x.id), ["c", "a", "b"]);
  assert.deepEqual(reorderPins(ql, ["b"]).map((x) => x.id), ["b", "a", "c"]);
  assert.deepEqual(reorderPins(ql, ["zzz", "c"]).map((x) => x.id), ["c", "a", "b"]);
});

Deno.test("settings: effectiveHome falls back to Bookmarks Toolbar, null when missing", () => {
  assert.deepEqual(effectiveHome({ id: "f3" }, SETTINGS_FOLDERS), {
    id: "f3",
    path: "Bookmarks Toolbar > Reading",
  });
  // stale home (deleted folder) -> default root
  assert.deepEqual(effectiveHome({ id: "gone", path: "Old" }, SETTINGS_FOLDERS), {
    id: "toolbar_____",
    path: "Bookmarks Toolbar",
  });
  // no home and no toolbar root -> null
  assert.equal(effectiveHome(null, [{ id: "f1", path: "X" }]), null);
});

Deno.test("settings: pinnedRowIds puts Home at homePinIndex and skips dead ids", () => {
  const ql = [{ id: "f1" }, { id: "f3" }, { id: "gone" }];
  // default: Home first
  assert.deepEqual(pinnedRowIds(ql, { id: "f2" }, SETTINGS_FOLDERS, 0), ["f2", "f1", "f3"]);
  // Home moved to slot 2
  assert.deepEqual(pinnedRowIds(ql, { id: "f2" }, SETTINGS_FOLDERS, 2), ["f1", "f3", "f2"]);
  // Home also listed in quickLinks is not duplicated
  assert.deepEqual(
    pinnedRowIds([{ id: "f2" }, { id: "f1" }], { id: "f2" }, SETTINGS_FOLDERS, 0),
    ["f2", "f1"],
  );
  // out-of-range index is clamped
  assert.deepEqual(pinnedRowIds(ql, { id: "f2" }, SETTINGS_FOLDERS, 99), ["f1", "f3", "f2"]);
  // no Home -> just the live quickLinks
  assert.deepEqual(pinnedRowIds(ql, null, [{ id: "f1" }], 0), ["f1"]);
});

Deno.test("settings: movePin moves within the band and reports no-op at edges", () => {
  const ql = [{ id: "f1" }, { id: "f3" }];
  const home = { id: "f2" };
  const st = movePin(ql, home, SETTINGS_FOLDERS, 0, "f1", 1);
  assert.deepEqual(st.quickLinks.map((x) => x.id), ["f3", "f1"]);
  assert.equal(st.homePinIndex, 0);
  assert.deepEqual(pinnedRowIds(st.quickLinks, home, SETTINGS_FOLDERS, st.homePinIndex), ["f2", "f3", "f1"]);
  // moving Home down
  const st2 = movePin(ql, home, SETTINGS_FOLDERS, 0, "f2", 1);
  assert.equal(st2.homePinIndex, 1);
  assert.deepEqual(pinnedRowIds(st2.quickLinks, home, SETTINGS_FOLDERS, st2.homePinIndex), ["f1", "f2", "f3"]);
  // edges: Home at the top cannot move up; f3 at the bottom cannot move down
  assert.equal(movePin(ql, home, SETTINGS_FOLDERS, 0, "f2", -1), null);
  assert.equal(movePin(ql, home, SETTINGS_FOLDERS, 0, "f3", 1), null);
  assert.equal(movePin(ql, home, SETTINGS_FOLDERS, 0, "nope", 1), null);
});

Deno.test("settings: pinStateFromOrder round-trips a reorder with Home inside", () => {
  const ql = [{ id: "f1" }, { id: "f3" }];
  const home = { id: "f2" };
  const st = pinStateFromOrder(["f3", "f2", "f1"], ql, home);
  assert.equal(st.homePinIndex, 1);
  assert.deepEqual(st.quickLinks.map((x) => x.id), ["f3", "f1"]);
  assert.deepEqual(pinnedRowIds(st.quickLinks, home, SETTINGS_FOLDERS, st.homePinIndex), ["f3", "f2", "f1"]);
});

Deno.test("settings: recentBandIds skips pinned ids and caps at 3", () => {
  const recent = [
    { id: "f1" },
    { id: "f3" },
    { id: "gone" },
    { id: "f2" },
    { id: "f4" },
  ];
  const folders = SETTINGS_FOLDERS.concat([{ id: "f4", path: "Bookmarks Toolbar > Other" }]);
  assert.deepEqual(recentBandIds(recent, ["f1"], folders), ["f3", "f2", "f4"]);
  assert.deepEqual(recentBandIds(recent, [], folders), ["f1", "f3", "f2"]);
});

Deno.test("settings: close delay + time helpers", () => {
  assert.equal(effectiveQuickSaveCloseDelay(0), 0);
  assert.equal(effectiveQuickSaveCloseDelay(299), 0);
  assert.equal(effectiveQuickSaveCloseDelay(300), 300);
  assert.equal(effectiveQuickSaveCloseDelay(9999), 3000);
  assert.equal(hhmmToMinutes("03:00"), 180);
  assert.equal(hhmmToMinutes("23:59"), 1439);
  assert.equal(hhmmToMinutes("bogus"), 0);
  assert.equal(minutesToHhmm(180), "03:00");
  assert.equal(minutesToHhmm(1439), "23:59");
  assert.equal(minutesToHhmm(1440), "00:00");
  assert.equal(exportStamp(new Date(2026, 11, 29, 15, 7)), "2026.12.29, 03.07PM");
  assert.equal(exportStamp(new Date(2026, 0, 2, 0, 5)), "2026.01.02, 12.05AM");
});

// ---------------------------------------------------------------- snapshot

const SNAP_TREE = [
  {
    id: "root________",
    parentId: null,
    type: "folder",
    title: "",
    children: [
      {
        id: "menu________",
        parentId: "root________",
        type: "folder",
        title: "Bookmarks Menu",
        dateAdded: 1700000000000,
        children: [
          { id: "m1", parentId: "menu________", type: "bookmark", title: "A & B", url: "https://a.example/?x=1&y=<2>", dateAdded: 1700000100000 },
          { id: "m2", parentId: "menu________", type: "separator" },
          { id: "m3", parentId: "menu________", type: "bookmark", title: "C", url: "https://c.example/", dateAdded: 1700000200000 },
        ],
      },
      {
        id: "toolbar_____",
        parentId: "root________",
        type: "folder",
        title: "Bookmarks Toolbar",
        dateGroupModified: 1700000300000,
        children: [
          {
            id: "t1",
            parentId: "toolbar_____",
            type: "folder",
            title: "Tools",
            children: [
              { id: "t1a", parentId: "t1", type: "bookmark", title: "wget", url: "https://wget.example/", dateAdded: 1700000400000 },
            ],
          },
        ],
      },
    ],
  },
];

Deno.test("snapshot: cadence throttle per schedule", () => {
  const H = 3600000;
  const now = 1_800_000_000_000;
  assert.equal(isCaptureDue({ snapshotSchedule: "off" }, now), false);
  assert.equal(isCaptureDue({ snapshotSchedule: "daily", snapshotLastRun: "" }, now), true);
  // daily: 22h late = not due, 23h = due (QBF floor 24-1)
  assert.equal(isCaptureDue({ snapshotSchedule: "daily", snapshotLastRun: new Date(now - 22 * H).toISOString() }, now), false);
  assert.equal(isCaptureDue({ snapshotSchedule: "daily", snapshotLastRun: new Date(now - 23 * H).toISOString() }, now), true);
  // weekly / monthly floors
  assert.equal(isCaptureDue({ snapshotSchedule: "weekly", snapshotLastRun: new Date(now - 100 * H).toISOString() }, now), false);
  assert.equal(isCaptureDue({ snapshotSchedule: "weekly", snapshotLastRun: new Date(now - 167 * H).toISOString() }, now), true);
  assert.equal(isCaptureDue({ snapshotSchedule: "monthly", snapshotLastRun: new Date(now - 600 * H).toISOString() }, now), false);
  assert.equal(isCaptureDue({ snapshotSchedule: "monthly", snapshotLastRun: new Date(now - 671 * H).toISOString() }, now), true);
  // garbage lastRun -> due (never silently skip)
  assert.equal(isCaptureDue({ snapshotSchedule: "daily", snapshotLastRun: "not-a-date" }, now), true);
});

Deno.test("snapshot: nextAlarmTime is today or tomorrow at snapshotTime", () => {
  const now = new Date(2026, 11, 29, 5, 30, 0, 0); // 05:30 local
  const today = nextAlarmTime("09:00", now);
  const d1 = new Date(today);
  assert.deepEqual([d1.getFullYear(), d1.getMonth(), d1.getDate(), d1.getHours(), d1.getMinutes()], [2026, 11, 29, 9, 0]);
  const tmrw = nextAlarmTime("03:00", now); // 03:00 already past -> tomorrow
  const d2 = new Date(tmrw);
  assert.deepEqual([d2.getFullYear(), d2.getMonth(), d2.getDate(), d2.getHours(), d2.getMinutes()], [2026, 11, 30, 3, 0]);
  // bogus time string falls back to 03:00
  const d3 = new Date(nextAlarmTime("bogus", now));
  assert.deepEqual([d3.getDate(), d3.getHours()], [30, 3]);
});

Deno.test("snapshot: retention clamp", () => {
  assert.equal(retentionClamp(3), 3);
  assert.equal(retentionClamp(0), 1);
  assert.equal(retentionClamp(99), 30);
  assert.equal(retentionClamp("7"), 7);
  assert.equal(retentionClamp(null, 3), 3);
  assert.equal(retentionClamp(undefined), 3);
  assert.equal(retentionClamp(""), 3);
  assert.equal(retentionClamp("bogus"), 3);
  assert.equal(retentionClamp(4.6), 5);
});

Deno.test("snapshot: Netscape HTML structure and escaping", () => {
  const html = buildNetscapeHtml(SNAP_TREE);
  assert.ok(html.startsWith("<!DOCTYPE NETSCAPE-Bookmark-file-1>"));
  assert.ok(html.includes('<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">'));
  assert.ok(/<DT><H3 ADD_DATE="1700000000">Bookmarks Menu<\/H3>/.test(html));
  assert.ok(html.includes(' PERSONAL_TOOLBAR_FOLDER="true"'));
  // URL escaping (& < > ")
  assert.ok(html.includes('HREF="https://a.example/?x=1&amp;y=&lt;2&gt;"'));
  assert.ok(html.includes("<DT><A"));
  // separator
  assert.ok(html.includes("<HR>"));
  // nested folder + indentation (4 spaces per level; top-level roots at 0)
  assert.ok(html.includes('    <DT><H3>Tools</H3>'));
  // dates in epoch seconds
  assert.ok(html.includes('ADD_DATE="1700000100"'));
  assert.ok(html.includes('LAST_MODIFIED="1700000300"'));
  // no raw root <DL> before the first header (invisible root has no H3)
  assert.ok(!html.includes("<DT><H3></H3>"));
});

Deno.test("snapshot: settings bundle wraps base64 comment", () => {
  const html = buildNetscapeHtml(SNAP_TREE);
  const bundled = appendSettingsBundle(html, '{"snapshotSchedule":"daily"}');
  assert.ok(bundled.startsWith(html));
  assert.ok(bundled.includes("<!--QBF-SETTINGS-START"));
  assert.ok(bundled.includes("QBF-SETTINGS-END-->"));
  // the base64 payload round-trips
  const m = /QBF-SETTINGS-START\n([\s\S]*?)\nQBF-SETTINGS-END/.exec(bundled);
  assert.ok(m);
  const bin = atob(m[1]);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  assert.equal(new TextDecoder().decode(bytes), '{"snapshotSchedule":"daily"}');
  // non-Latin1 content survives
  const bundled2 = appendSettingsBundle("", '{"a":"中文"}');
  const m2 = /QBF-SETTINGS-START\n([\s\S]*?)\nQBF-SETTINGS-END/.exec(bundled2);
  const bytes2 = Uint8Array.from(atob(m2[1]), (c) => c.charCodeAt(0));
  assert.equal(new TextDecoder().decode(bytes2), '{"a":"中文"}');
});

Deno.test("snapshot: keys + pruning lexicographic with settings cleanup", () => {
  const k = snapshotKeys("2026.12.29, 03.07AM", true);
  assert.equal(k.htmlKey, SNAPSHOT_HTML_PREFIX + "2026.12.29, 03.07AM.html");
  assert.equal(k.settingsKey, "qbfSnapshotSettings_2026.12.29, 03.07AM.json");
  assert.equal(snapshotKeys("x", false).settingsKey, null);
  assert.equal(SNAPSHOT_ALARM_NAME, "qbf-snapshot");

  const all = [
    "qbfSnapshot_2026.12.25, 03.00AM.html",
    "qbfSnapshotSettings_2026.12.25, 03.00AM.json",
    "qbfSnapshot_2026.12.26, 03.00AM.html",
    "qbfSnapshot_2026.12.27, 03.00AM.html",
    "qbfSnapshot_2026.12.28, 03.00AM.html",
    "recentFolders",
    "homeFolder",
  ];
  // keep 3 of 4 html snapshots -> prune the oldest + its settings json
  const rm = pruneKeys(all, 3);
  assert.deepEqual(rm, [
    "qbfSnapshot_2026.12.25, 03.00AM.html",
    "qbfSnapshotSettings_2026.12.25, 03.00AM.json",
  ]);
  // under retention -> nothing
  assert.deepEqual(pruneKeys(all, 10), []);
  assert.deepEqual(pruneKeys([], 3), []);
  // the current capture's key is excluded from candidates (5 html, retention 3,
  // current = the 28th -> 4 candidates, prune 1 to leave 3 kept + current)
  const five = [
    "qbfSnapshot_2026.12.24, 03.00AM.html",
    "qbfSnapshot_2026.12.25, 03.00AM.html",
    "qbfSnapshot_2026.12.26, 03.00AM.html",
    "qbfSnapshot_2026.12.27, 03.00AM.html",
    "qbfSnapshot_2026.12.28, 03.00AM.html",
  ];
  const rm2 = pruneKeys(five, 3, ["qbfSnapshot_2026.12.28, 03.00AM.html"]);
  assert.deepEqual(rm2, ["qbfSnapshot_2026.12.24, 03.00AM.html"]);
});

Deno.test("snapshot: export file name uses the QBF stamp", () => {
  assert.equal(bookmarksExportName(new Date(2026, 11, 29, 15, 7)), "2026.12.29, 03.07PM - QBF Bookmarks.html");
});

// ---------------------------------------------------------------- multi save (D6)

Deno.test("save: decideMultiSave skips targets that already hold the URL", () => {
  const existing = new Map([
    ["https://a/", [{ parentId: "f1" }]],
  ]);
  const plan = decideMultiSave({
    targets: [{ id: "f1" }, { id: "f2" }, { id: "f3" }],
    urls: ["https://a/", "https://b/"],
    existingByUrl: existing,
    title: "T",
  });
  // a: f1 skipped (already there), f2/f3 written; b: all three written
  assert.equal(plan.writes.length, 5);
  assert.equal(plan.skipped.length, 1);
  assert.deepEqual(plan.skipped[0], { url: "https://a/", folderId: "f1" });
  // no duplicate (url, folder) pairs within the batch itself
  const seen = new Set();
  for (const w of plan.writes) {
    const k = w.url + "|" + w.folderId;
    assert.ok(!seen.has(k), "duplicate write " + k);
    seen.add(k);
  }
  assert.equal(plan.writes[0].title, "T");
});

Deno.test("save: decideMultiSave per-URL titles", () => {
  const plan = decideMultiSave({
    targets: [{ id: "f1" }, { id: "f2" }],
    urls: ["https://a/", "https://b/"],
    titleForUrl: (u) => (u.includes("a") ? "A title" : "B title"),
  });
  assert.equal(plan.writes.filter((w) => w.title === "A title").length, 2);
  assert.equal(plan.writes.filter((w) => w.title === "B title").length, 2);
});

Deno.test("save: applyMultiSave creates sequentially, one undo removes all", async () => {
  const api = fakeApi();
  const plan = { writes: [
    { folderId: "f1", title: "A", url: "https://a/" },
    { folderId: "f2", title: "A", url: "https://a/" },
    { folderId: "f3", title: "B", url: "https://b/" },
  ] };
  const res = await applyMultiSave(api, plan);
  assert.equal(res.created.length, 3);
  assert.equal(res.failed.length, 0);
  assert.equal(res.undo.kind, "multi_create");
  assert.equal(res.undo.shots.length, 3);
  // writes went out in order
  assert.deepEqual(api.calls[0], ["create", { parentId: "f1", title: "A", url: "https://a/" }]);
  assert.deepEqual(api.calls[2], ["create", { parentId: "f3", title: "B", url: "https://b/" }]);
  // undo removes exactly the created bookmarks
  const api2 = fakeApi();
  await reverseAction(api2, res.undo);
  assert.equal(api2.calls.length, 3);
  assert.deepEqual(api2.calls.map((c) => c[0]), ["remove", "remove", "remove"]);
  assert.deepEqual(api2.calls.map((c) => c[1]), res.undo.shots.map((s) => s.bookmarkId));
});

Deno.test("save: applyMultiSave partial failure keeps undo of the landed writes", async () => {
  const calls = [];
  const api = {
    create: async (d) => {
      calls.push(d);
      if (d.parentId === "gone") throw new Error("no such folder");
      return { id: "bm" + calls.length };
    },
    update: async () => {},
    move: async () => {},
    remove: async () => {},
  };
  const res = await applyMultiSave(api, { writes: [
    { folderId: "f1", title: "A", url: "https://a/" },
    { folderId: "gone", title: "A", url: "https://a/" },
    { folderId: "f2", title: "B", url: "https://b/" },
  ] });
  assert.equal(res.created.length, 2);
  assert.equal(res.failed.length, 1);
  assert.equal(res.failed[0].folderId, "gone");
  assert.equal(res.failed[0].url, "https://a/");
  assert.ok(res.failed[0].error, "failed entry keeps the error message");
  assert.equal(res.undo.shots.length, 2);
});

Deno.test("save: applyMultiSave all-failed undo is null", async () => {
  const api = {
    create: async () => {
      throw new Error("refused");
    },
    update: async () => {},
    move: async () => {},
    remove: async () => {},
  };
  const res = await applyMultiSave(api, { writes: [{ folderId: "f1", title: "A", url: "https://a/" }] });
  assert.equal(res.created.length, 0);
  assert.equal(res.failed.length, 1);
  assert.equal(res.undo, null);
});

// ---------------------------------------------------------------- tabs polish (D7)

Deno.test("tabs: groupTabsByWindow labels + solo + current-window-first", () => {
  const tabs = [
    { id: 1, windowId: 10, index: 1 },
    { id: 2, windowId: 10, index: 0 },
    { id: 3, windowId: 20, index: 0 },
  ];
  // custom name wins; second window keeps its ordinal
  const g = groupTabsByWindow(tabs, { customNames: { "10": "Work" } });
  assert.equal(g[0].label, "Work");
  assert.equal(g[1].label, "Window 2");
  assert.equal(g[0].solo, false);
  assert.deepEqual(g[0].tabs.map((t) => t.id), [2, 1]);
  // current window moves to front
  const g2 = groupTabsByWindow(tabs, { currentWindowId: 20 });
  assert.equal(g2[0].windowId, 20);
  assert.equal(g2[0].label, "Window 1");
  // single window -> "Window" (no ordinal) and solo=true (no header)
  const g3 = groupTabsByWindow([{ id: 1, windowId: 7, index: 0 }], {});
  assert.equal(g3[0].label, "Window");
  assert.equal(g3[0].solo, true);
});

Deno.test("tabs: pruneWindowNames drops dead window ids", () => {
  assert.deepEqual(pruneWindowNames({ "1": "A", "2": "B" }, [1, 2]), { "1": "A", "2": "B" });
  const out = pruneWindowNames({ "1": "A", "9": "stale" }, [1, 2]);
  assert.deepEqual(out, { "1": "A" });
  // unchanged set returns the same reference (no needless write)
  const same = { "1": "A" };
  assert.equal(pruneWindowNames(same, [1, 2]), same);
});

Deno.test("tabs: decorateTabGroups joins group title/color onto rows", () => {
  const tabs = [
    { id: 1, groupId: 5 },
    { id: 2, groupId: -1 },
    { id: 3, groupId: 99 },
  ];
  const groups = [{ id: 5, title: "Research", color: "blue" }];
  const out = decorateTabGroups(tabs, groups);
  assert.deepEqual(out[0].group, { title: "Research", color: "blue" });
  assert.equal(out[1].group, undefined); // ungrouped
  assert.equal(out[2].group, undefined); // group id not present
  // input untouched
  assert.equal(tabs[0].group, undefined);
  // untitled group -> "Group"
  assert.deepEqual(decorateTabGroups([{ id: 1, groupId: 7 }], [{ id: 7 }])[0].group, { title: "Group", color: "" });
});

// ---------------------------------------------------------------- recommend (D8)

Deno.test("recommend: siteOf strips www and lowercases", () => {
  assert.equal(siteOf("https://WWW.Example.com/docs/x"), "example.com");
  assert.equal(siteOf("https://curl.se/docs/manual.html"), "curl.se");
  assert.equal(siteOf("not a url"), "");
});

Deno.test("recommend: pageWords splits, stops, singulars", () => {
  const w = pageWords("Curl — the command line tool", "https://curl.se/docs/manual.html");
  assert.ok(w.has("curl"));
  assert.ok(w.has("command"));
  assert.ok(w.has("tool"));
  assert.equal(w.has("the"), false); // stopword removed
  assert.ok(w.has("manual"));
  assert.ok(w.has("tool"));
  const w2 = pageWords("Hooks guide", "https://react.dev/hooks");
  assert.ok(w2.has("hook")); // singular stem of hooks
});

Deno.test("recommend: folderContentStats + rankFoldersForPage domain signal", () => {
  const nodes = [
    { id: "root", parentId: null, title: "", type: "folder" },
    { id: "f1", parentId: "root", title: "Dev Tools", type: "folder" },
    { id: "b1", parentId: "f1", title: "curl a", url: "https://curl.se/a", type: "bookmark" },
    { id: "b2", parentId: "f1", title: "curl b", url: "https://curl.se/b", type: "bookmark" },
    { id: "f2", parentId: "root", title: "News", type: "folder" },
    { id: "b3", parentId: "f2", title: "某报", url: "https://news.example/1", type: "bookmark" },
  ];
  const stats = folderContentStats(nodes);
  const ranked = rankFoldersForPage({
    pageUrl: "https://curl.se/docs/manual",
    title: "curl manual",
    stats,
  });
  assert.ok(ranked.length >= 1);
  assert.equal(ranked[0].folderId, "f1");
  assert.equal(ranked[0].domain, 1); // 2/2 hosts match
  assert.ok(ranked[0].score > 0);
  // empty folder / foreign folders score 0 on domain but maybe name words
  const ranked2 = rankFoldersForPage({
    pageUrl: "https://zzz.invalid/x",
    title: "Dev Tools overview", // matches folder f1's name words
    stats,
  });
  assert.equal(ranked2[0].folderId, "f1");
  assert.ok(ranked2[0].name > 0 && ranked2[0].domain === 0);
});

Deno.test("recommend: frecency multiplies but cannot beat a clear content lead", () => {
  const nodes = [
    { id: "root", parentId: null, title: "", type: "folder" },
    { id: "a", parentId: "root", title: "Alpha", type: "folder" },
    { id: "bk1", parentId: "a", title: "x", url: "https://s.example/1", type: "bookmark" },
    { id: "b", parentId: "root", title: "Beta", type: "folder" },
    { id: "bk2", parentId: "b", title: "y", url: "https://other.example/1", type: "bookmark" },
  ];
  const stats = folderContentStats(nodes);
  const usage = { b: 1000, a: 0 }; // b heavily used
  const r = rankFoldersForPage({ pageUrl: "https://s.example/p", title: "s", stats, usage });
  assert.equal(r[0].folderId, "a"); // domain 1.0 × modest frecency beats 0.75-only b
});

Deno.test("recommend: guessFolderEnhanced precedence + switch-off path", () => {
  assert.deepEqual(
    guessFolderEnhanced({ existingParentId: "e1", contentRanked: [{ folderId: "c1", score: 9 }] }),
    { folderId: "e1", source: "existing" },
  );
  assert.deepEqual(
    guessFolderEnhanced({ existingParentId: null, contentRanked: [{ folderId: "c1", score: 0.8 }], fallbackId: "f" }),
    { folderId: "c1", source: "content" },
  );
  // below minScore falls back
  assert.deepEqual(
    guessFolderEnhanced({ existingParentId: null, contentRanked: [{ folderId: "c1", score: 0.1 }], fallbackId: "f" }),
    { folderId: "f", source: "fallback" },
  );
  // enhanced off (caller passes []) → fallback, honest source
  assert.deepEqual(
    guessFolderEnhanced({ existingParentId: null, contentRanked: [], fallbackId: "f" }),
    { folderId: "f", source: "fallback" },
  );
  assert.deepEqual(
    guessFolderEnhanced({ existingParentId: null, contentRanked: [], fallbackId: null }),
    { folderId: null, source: "none" },
  );
});
