// Settings: defaults for the live keys, type-checked import, export shape,
// and folder-reference resolution (Home + pins travel by path across profiles).
//
// QBF's own defaults carry ~87 keys, most of them export-only colour keys
// with no UI control in 11.8, and a handful with no live reader at all
// (deleteHoldDelay, holdStayDelay, doubleEscDelay, enterSaveDelay,
// skipDeleteConfirm, skipSaveConfirm, bfShowNonEmpty — Phase 3 §13 and the
// 11.8 sample). This reimplementation only models keys that still drive
// behaviour, plus the snapshot keys D5 consumes.

export const SETTINGS_DEFAULTS = {
  // Saving
  saveCloseDelay: 400, // ms after a save before the main window closes (0-3000)
  qsCloseDelay: 0, // ms after a save before Quick Save closes (0-3000; <300 = off)
  qsEnterAutoSave: true, // false = "Confirm with a second Return"
  suggestEnhanced: true, // content-signal folder guess (D8; off = D1 rule only)
  // Appearance
  uiCornerStyle: "rounded", // capsule | hybrid | rounded
  showBorders: false,
  showModeEmojis: false,
  showButtonTooltips: true,
  themeMode: "system", // light | dark | system
  // Motion
  animationsDisabled: false,
  animationSpeed: 1,
  // Snapshots (the alarm itself is D5; keys persist here so Settings can edit them)
  snapshotSchedule: "off", // off | daily | weekly | monthly
  snapshotTime: "03:00",
  snapshotRetention: 3, // 1-30
  snapshotBundleSettings: false,
  snapshotAutoDownload: false,
  snapshotLastRun: "",
};

export const CORNER_STYLES = ["capsule", "hybrid", "rounded"];
export const THEME_MODES = ["light", "dark", "system"];
export const SNAPSHOT_SCHEDULES = ["off", "daily", "weekly", "monthly"];

export const EXPORT_VERSION = "1.0.0";

function sameType(a, b) {
  if (Array.isArray(b)) return Array.isArray(a);
  if (b === null) return a === null || typeof a === "object";
  if (typeof b === "number") return typeof a === "number" && Number.isFinite(a);
  return typeof a === typeof b;
}

function clampNumber(v, min, max) {
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  return Math.max(min, Math.min(max, v));
}

function isFolderRef(v) {
  return !!v && typeof v === "object" && !Array.isArray(v)
    && (typeof v.id === "string" || typeof v.path === "string");
}

function toFolderRef(v) {
  if (!isFolderRef(v)) return null;
  return {
    id: typeof v.id === "string" ? v.id : "",
    path: typeof v.path === "string" ? v.path : "",
  };
}

/**
 * Validate a parsed settings file against SETTINGS_DEFAULTS' types and the
 * enums/ranges the Settings view enforces. Unknown keys are ignored; values
 * that do not pass are dropped (the stored/default value stands).
 * Returns a partial settings object (only keys present and valid).
 */
export function validateSettings(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, def] of Object.entries(SETTINGS_DEFAULTS)) {
    if (!Object.prototype.hasOwnProperty.call(raw, k)) continue;
    if (!sameType(raw[k], def)) continue;
    out[k] = raw[k];
  }
  if ("saveCloseDelay" in out) out.saveCloseDelay = clampNumber(out.saveCloseDelay, 0, 3000);
  if ("qsCloseDelay" in out) out.qsCloseDelay = clampNumber(out.qsCloseDelay, 0, 3000);
  if ("animationSpeed" in out) out.animationSpeed = clampNumber(out.animationSpeed, 0.05, 10);
  if ("snapshotRetention" in out) {
    out.snapshotRetention = clampNumber(Math.round(out.snapshotRetention), 1, 30);
  }
  if ("uiCornerStyle" in out && !CORNER_STYLES.includes(out.uiCornerStyle)) delete out.uiCornerStyle;
  if ("themeMode" in out && !THEME_MODES.includes(out.themeMode)) delete out.themeMode;
  if ("snapshotSchedule" in out && !SNAPSHOT_SCHEDULES.includes(out.snapshotSchedule)) {
    delete out.snapshotSchedule;
  }
  if ("snapshotTime" in out && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(out.snapshotTime)) delete out.snapshotTime;
  return out;
}

/**
 * Resolve a {id, path} folder reference against the live tree.
 * Same profile: the id is still a live folder, so it stands (and its current
 * path wins). Another profile: ids are minted per profile, so fall back to a
 * path match — and only when exactly one folder owns that path; a missing or
 * ambiguous path resolves to null (never guessed).
 *
 * folders: [{id, path}]
 */
export function resolveFolderRef(ref, folders) {
  if (!isFolderRef(ref)) return null;
  const id = typeof ref.id === "string" ? ref.id : "";
  const path = typeof ref.path === "string" ? ref.path : "";
  const list = Array.isArray(folders) ? folders : [];
  if (id) {
    const byId = list.find((f) => f && f.id === id);
    if (byId) return { id: byId.id, path: byId.path || path };
  }
  if (!path) return null;
  const matches = list.filter((f) => f && f.path === path);
  if (matches.length !== 1) return null;
  return { id: matches[0].id, path: matches[0].path || path };
}

/**
 * Resolve a list of pin refs, dropping unresolved ones and duplicate ids.
 * Returns { refs, missing } (missing = refs that named no live folder).
 */
export function resolvePinRefs(refs, folders) {
  const out = [];
  let missing = 0;
  for (const raw of Array.isArray(refs) ? refs : []) {
    const ref = toFolderRef(raw);
    const hit = ref ? resolveFolderRef(ref, folders) : null;
    if (!hit) {
      missing++;
      continue;
    }
    if (!out.some((p) => p.id === hit.id)) out.push(hit);
  }
  return { refs: out, missing };
}

/**
 * Build the exported settings object: every default key (the stored value
 * where present and valid, else the default), the Home / pin folder
 * references under `_homeFolder` / `_quickLinks` (by id + path), the Home
 * pin slot, and an export stamp.
 */
export function buildSettingsExport(stored, folders, now = new Date()) {
  const src = stored && typeof stored === "object" ? stored : {};
  const out = {};
  for (const [k, def] of Object.entries(SETTINGS_DEFAULTS)) {
    if (Object.prototype.hasOwnProperty.call(src, k) && sameType(src[k], def)) out[k] = src[k];
    else out[k] = def;
  }
  const list = Array.isArray(folders) ? folders : [];
  const home = src.homeFolder ? resolveFolderRef(src.homeFolder, list) : null;
  const pins = Array.isArray(src.quickLinks) ? resolvePinRefs(src.quickLinks, list).refs : [];
  out._homeFolder = home ? { id: home.id, path: home.path } : null;
  out._quickLinks = pins.map((p) => ({ id: p.id, path: p.path }));
  out._homePinIndex = typeof src.homePinIndex === "number" && src.homePinIndex >= 0
    ? Math.floor(src.homePinIndex)
    : 0;
  out._exportVersion = EXPORT_VERSION;
  out._exportDate = now.toISOString();
  return out;
}

/**
 * Apply an imported settings file: validate types, then resolve folder refs
 * against the live tree. Returns { values, home, pins, pinsMissing, homePinIndex }.
 *   - values: plain settings keys only
 *   - home: {id, path} or null (null = file named no folder / unresolvable)
 *   - pins: resolved pin refs, or null when the file carried no _quickLinks list
 */
export function importSettings(raw, folders) {
  const values = validateSettings(raw);
  const list = Array.isArray(folders) ? folders : [];
  let home = null;
  if (raw && typeof raw === "object") {
    const homeRaw = raw._homeFolder !== undefined ? raw._homeFolder : raw.homeFolder;
    if (homeRaw != null) home = resolveFolderRef(homeRaw, list);
  }
  let pins = null;
  let pinsMissing = 0;
  if (raw && typeof raw === "object") {
    const pinSource = Array.isArray(raw._quickLinks)
      ? raw._quickLinks
      : Array.isArray(raw.quickLinks)
      ? raw.quickLinks
      : null;
    if (pinSource) {
      const r = resolvePinRefs(pinSource, list);
      pins = r.refs;
      pinsMissing = r.missing;
    }
  }
  let homePinIndex = null;
  if (raw && typeof raw === "object" && typeof raw._homePinIndex === "number" && raw._homePinIndex >= 0) {
    homePinIndex = Math.floor(raw._homePinIndex);
  }
  return { values, home, pins, pinsMissing, homePinIndex };
}

/** Reorder pin refs so they follow `ids`; refs not named in `ids` keep their order after. */
export function reorderPins(quickLinks, ids) {
  const byId = new Map();
  for (const r of quickLinks || []) if (r && r.id) byId.set(r.id, r);
  const next = [];
  for (const id of ids || []) {
    if (byId.has(id)) {
      next.push(byId.get(id));
      byId.delete(id);
    }
  }
  for (const r of quickLinks || []) if (r && r.id && byId.has(r.id)) next.push(r);
  return next;
}

/**
 * The effective Home folder: the chosen Home when it is a live folder, else
 * the Bookmarks Toolbar root when present (QBF's default Home), else null.
 */
export function effectiveHome(homeFolder, folders) {
  const list = (folders || []).filter(Boolean);
  if (homeFolder && homeFolder.id) {
    const hit = list.find((f) => f.id === homeFolder.id);
    if (hit) return { id: hit.id, path: hit.path || homeFolder.path || "" };
  }
  const toolbar = list.find((f) => f.id === "toolbar_____");
  return toolbar ? { id: toolbar.id, path: toolbar.path || "" } : null;
}

/**
 * The Pinned band's row ids: quickLinks in stored order with Home inserted at
 * homePinIndex (clamped), skipping ids that are not live folders and dropping
 * duplicates. Home's id never repeats from quickLinks.
 *
 * quickLinks: [{id, path}], homeFolder: {id, path}|null or already an
 * effective home, folders: [{id, path}]
 */
export function pinnedRowIds(quickLinks, homeFolder, folders, homePinIndex = 0) {
  const live = new Set((folders || []).map((f) => f && f.id).filter(Boolean));
  const home = effectiveHome(homeFolder, folders);
  const homeId = home && live.has(home.id) ? home.id : null;
  const ids = [];
  for (const r of quickLinks || []) {
    if (!r || !r.id || !live.has(r.id)) continue;
    if (homeId && r.id === homeId) continue;
    if (!ids.includes(r.id)) ids.push(r.id);
  }
  if (homeId) {
    const at = Math.max(0, Math.min(Number.isFinite(homePinIndex) ? homePinIndex : 0, ids.length));
    ids.splice(at, 0, homeId);
  }
  return ids;
}

/**
 * From a full band order (ids, Home included) derive the stored quickLinks
 * array and Home's slot. Refs not in `ids` keep their previous order at the end.
 */
export function pinStateFromOrder(ids, quickLinks, homeFolder) {
  const homeId = homeFolder && homeFolder.id ? homeFolder.id : null;
  const homeAt = homeId ? ids.indexOf(homeId) : -1;
  return {
    quickLinks: reorderPins(quickLinks, ids),
    homePinIndex: homeAt >= 0 ? homeAt : 0,
  };
}

/**
 * Move one pin id by `delta` places within the band (⌥⌘↑ / ⌥⌘↓).
 * Returns { quickLinks, homePinIndex } or null when nothing moved.
 */
export function movePin(quickLinks, homeFolder, folders, homePinIndex, id, delta) {
  const ids = pinnedRowIds(quickLinks, homeFolder, folders, homePinIndex);
  const at = ids.indexOf(id);
  if (at < 0) return null;
  const to = at + delta;
  if (to < 0 || to >= ids.length) return null;
  ids.splice(at, 1);
  ids.splice(to, 0, id);
  return pinStateFromOrder(ids, quickLinks, homeFolder);
}

/**
 * The Recent band: the first 3 recent folders that are live and not already
 * in the Pinned band.
 */
export function recentBandIds(recentFolders, pinnedIds, folders) {
  const live = new Set((folders || []).map((f) => f && f.id).filter(Boolean));
  const seen = new Set(pinnedIds || []);
  const out = [];
  for (const r of recentFolders || []) {
    if (!r || !r.id || !live.has(r.id) || seen.has(r.id)) continue;
    seen.add(r.id);
    out.push(r.id);
    if (out.length >= 3) break;
  }
  return out;
}

/**
 * Quick Save's close delay: below 300 ms counts as off (0), else capped at 3000.
 * (Same rule QBF applies when it loads/uses qsCloseDelay.)
 */
export function effectiveQuickSaveCloseDelay(ms, max = 3000) {
  const n = Number(ms) || 0;
  if (n < 300) return 0;
  return Math.min(max, n);
}

/** "HH:MM" -> minutes since midnight (0..1439). */
export function hhmmToMinutes(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || ""));
  if (!m) return 0;
  const h = Number(m[1]) % 24;
  const min = Number(m[2]) % 60;
  return h * 60 + min;
}

/** Minutes since midnight -> "HH:MM". */
export function minutesToHhmm(n) {
  const v = ((Math.round(Number(n) || 0) % 1440) + 1440) % 1440;
  const h = Math.floor(v / 60);
  const m = v % 60;
  return String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0");
}

/**
 * The export filename stamp QBF uses for settings/snapshot files:
 * "YYYY.MM.DD, HH.MMam/pm" in local time.
 */
export function exportStamp(d = new Date()) {
  const pad2 = (n) => String(n).padStart(2, "0");
  let h = d.getHours();
  const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12;
  if (h === 0) h = 12;
  return d.getFullYear() + "." + pad2(d.getMonth() + 1) + "." + pad2(d.getDate())
    + ", " + pad2(h) + "." + pad2(d.getMinutes()) + ampm;
}
