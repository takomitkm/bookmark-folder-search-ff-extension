# QBF Reimplementation (Firefox-native-first)

A clean, independent reimplementation of the user-visible QBF (Quick Bookmark
Filer) experience on top of Firefox's native WebExtension APIs. It does **not**
copy QBF's code, algorithms or data structures — see `docs/phase3`/`docs/phase5`
for the behavior spec this implements.

Firefox is the backend: bookmarks (`bookmarks.*`), tabs (`tabs.*`), history
(`history.*`), sessions (`sessions.*`), commands/menus and `storage.*` are
used directly. No third-party runtime dependencies; no bookmark data is copied
or shadowed.

## Status

| Diff | Scope | State |
|---|---|---|
| D1 | Skeleton + core modules + background + **Quick Save** popup + unit tests | done |
| D2 | Main window: **Save** + **Find** modes, shared undo, `#tag` chips, toggle-qbf + context menu | done |
| D3 | Main window: **Tabs** + **History** modes (window grouping, filters, day groups, close/undo) | done |
| D4 | **Settings view** (live keys; JSON export/import with cross-profile path resolution), Home folder + **Pinned/Recent bands** with pin reorder + undo, "Confirm with a second Return", save auto-close | done |
| D5 | **Snapshots/backup**: daily/weekly/monthly alarm + catch-up, Netscape HTML, retention pruning, optional auto-download, Snapshot now / Bookmarks Export | done |
| D6 | **Batch save**: multi-tab (⌘/Space select + Shift-range) and "Also save to" multi-folder, one `multi_create` undo removes the whole batch | done |
| D7 | **Tabs polish**: foldable window headers (session-persisted), custom window names (storage, stale-pruned), tab-group title + color dot | done |

## Loading (Firefox 142+)

The extension is MV3 with an ES-module event page (`background.scripts` +
`"type": "module"`; Firefox does not support MV3 `service_worker`).

- Temporarily: `about:debugging#/runtime/this-firefox` → *Load Temporary
  Add-on…* → pick `manifest.json` (or zip this directory and use
  `webExtension.install` over WebDriver BiDi).
- The toolbar button opens **Quick Save** (`Alt+Shift+D`).

## Layout

```
manifest.json
quicksave.html / src/quicksave.js   Quick Save popup
window.html / src/window.js         Main window (Save/Find/Tabs/History/Settings)
src/background.js                   folder index (getTree), change invalidation, title fetch
src/core/util.js                    text/url/tag/day helpers (pure)
src/core/paths.js                   flatten bookmarks.getTree() into paths
src/core/search.js                  folder + bookmark matching and ranking (pure)
src/core/save.js                    duplicate-safe save planning (pure)
src/core/undo.js                    undo stack + reversal (pure)
src/core/store.js                   recent folders, usage counts, guess rule (pure)
src/core/history.js                 tabs/history helpers: filters, day groups (pure)
src/core/settings.js                settings validation/import-export, pin bands, Home (pure)
src/core/snapshot.js                snapshot cadence/retention/Netscape HTML (pure)
tests/core_test.js                  Deno unit tests for src/core/*
qbf.css                             shared styles (light/dark)
```

## Tests

```bash
deno test reimpl/tests/
```

## Behavior notes (what is implemented)

- **Folder search**: whitespace-token AND over folder title or full path,
  case/accent-insensitive; ranking steps exact (5) → prefix (4) → word start
  (3) → title contains (2) → path only (1); frecency boost
  `1 + log2(count+1)*0.3` never crosses a step.
- **Save**: `bookmarks.search({url})` for existing copies; same folder + same
  title = noop, same folder + new title = rename, other folder = move
  (+rename), none = create. Duplicates are moved, never copied.
- **Undo**: per-popup stack (max 20) + `storage.session.lastSave` (10 min TTL)
  for a single cross-open undo; also reverses pin-band reorders, Home changes
  and settings resets.
- **Tags**: QBF stores tags as trailing `#tokens` inside the bookmark title;
  `parseTitleTags`/`composeTitle` round-trip that format.
- **Guess**: existing bookmark parent → most-used recent folder → home folder
  → none (simple explainable rule; a new design, not QBF's learned scorer).
- **URL save**: a URL field in Quick Save with `normalizeUrl` + title fetch via
  the background page.
- **Settings**: only keys with a live effect in QBF 11.8 (dead keys are left
  out — see phase3 §13). Import validates types/enums/ranges and resolves
  Home/pin folder references by id first, then by unique path, so a file
  travels across profiles; unresolvable refs are dropped and counted.
- **Pinned band** (Save tree + Quick Save list): Home sits at `homePinIndex`
  and is a pin like the others (never unpinnable); roots cannot be pinned;
  ⌃/⌘+Alt+↑/↓ moves a pin one place; the Recent band shows the first 3
  recents not already pinned.
- **Enter family** (Save): Enter saves; with "Confirm with a second Return"
  the first Enter only chooses the folder and the second saves. After a save
  the main window auto-closes after `saveCloseDelay` (any key cancels).
- **Snapshots**: a daily/weekly/monthly alarm (armed from storage on install
  and startup, plus a page-load safety net) captures Netscape Bookmark HTML
  into `storage.local` (`qbfSnapshot_<stamp>.html`), pruned to the retention
  count; a startup catch-up relies on the cadence guard (daily 23h floor).
  Settings can snapshot now, export the bookmark HTML, and bundle the
  settings JSON (base64 comment, write-only). No restore code — Firefox's
  own import consumes the file.
- **Batch save**: in Tabs mode ⌘/Ctrl-click (or Space) ticks rows and Shift↓
  extends the range; the Save button becomes "Save N tabs" and writes them
  into the guessed folder as one `multi_create`. In Save mode ⌘-click marks
  extra "Also save to" folders (the mark does not move the primary
  selection); the path bar turns into one removable token per folder and the
  page is written to all targets, duplicate-safe. A single Ctrl+Z removes the
  whole batch.
- **Tabs polish**: tabs group under foldable window headers (the current
  window leads; a lone window draws no header); a header click folds just
  that window and ⌥-click folds all, persisted per window in the session
  store (it vanishes when the window closes); double-click renames a window
  (names persist in `storage.local` and stale ids are pruned). Tabs in a
  Firefox tab group show the group title and a colored dot.

## License

Apache-2.0 (same as this repository). QBF itself is MIT-licensed by its
author (Philip); only observable behavior was referenced.
