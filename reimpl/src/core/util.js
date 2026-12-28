// Shared pure helpers for QBF reimplementation (no browser APIs here).

/** NFD-decompose and drop combining marks so "café" matches "cafe". */
export function stripDiacritics(s) {
  return String(s == null ? "" : s).normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/** Case- and accent-insensitive comparison form. */
export function norm(s) {
  return stripDiacritics(String(s == null ? "" : s).toLowerCase());
}

/** Frequency boost used for folder ranking: 1 + log2(count + 1) * 0.3. */
export function frecencyBoost(count) {
  return 1 + Math.log2((Number(count) || 0) + 1) * 0.3;
}

const TAG_TAIL = /(?:\s+#[^\s#]+)+\s*$/;

/**
 * QBF stores bookmark "tags" as trailing #tokens inside the title.
 * Returns { title, tags } where title has the trailing tags removed.
 */
export function parseTitleTags(text) {
  const s = String(text == null ? "" : text);
  const m = s.match(TAG_TAIL);
  if (!m) return { title: s, tags: [] };
  const tags = [];
  for (const tok of m[0].trim().split(/\s+/)) {
    if (tok.length > 1 && tok[0] === "#") tags.push(tok.slice(1));
  }
  const title = s.slice(0, s.length - m[0].length).replace(/\s+$/, "");
  return { title, tags };
}

/** Inverse of parseTitleTags: append " #tag" for each tag. */
export function composeTitle(title, tags) {
  let base = String(title == null ? "" : title).trim();
  for (const t of tags || []) {
    const clean = String(t == null ? "" : t).replace(/^#+/, "").trim();
    if (clean) base += " #" + clean;
  }
  return base;
}

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
const HOSTISH_RE = /^[^\s/]+\.[^\s/]+/;

/**
 * Normalize a user-typed URL: trim, add https:// when no scheme is present.
 * Returns null for anything that is not a usable http(s)/ftp/file URL.
 */
export function normalizeUrl(raw) {
  let s = String(raw == null ? "" : raw).trim();
  if (!s) return null;
  if (!SCHEME_RE.test(s)) {
    if (!HOSTISH_RE.test(s)) return null;
    s = "https://" + s;
  }
  try {
    const u = new URL(s);
    if (!/^(https?|ftp|file):$/.test(u.protocol)) return null;
    return u.href;
  } catch {
    return null;
  }
}

/** Whether a tab URL is something a bookmark can be made for. */
export function isSaveableUrl(url) {
  return /^(https?|file):/i.test(String(url == null ? "" : url));
}

/** Local-calendar day key (YYYY-MM-DD) for grouping by day. */
export function dayKey(ts) {
  const d = ts instanceof Date ? ts : new Date(ts);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return d.getFullYear() + "-" + m + "-" + day;
}

/** Human label: Today / Yesterday / YYYY-MM-DD. */
export function dayLabel(ts, now = Date.now()) {
  const k = dayKey(ts);
  const today = dayKey(now);
  const yest = dayKey(now - 24 * 60 * 60 * 1000);
  if (k === today) return "Today";
  if (k === yest) return "Yesterday";
  return k;
}

/** Group items by local day, newest day first (stable within a day). */
export function groupByDay(items, getTs, now = Date.now()) {
  const map = new Map();
  for (const item of items || []) {
    const ts = getTs(item);
    const k = dayKey(ts);
    if (!map.has(k)) map.set(k, { key: k, label: dayLabel(ts, now), items: [] });
    map.get(k).items.push(item);
  }
  return [...map.values()].sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0));
}

/** Decode the small set of HTML entities that show up in <title> tags. */
export function decodeHtmlEntities(s) {
  return String(s == null ? "" : s)
    .replace(/&(#x?[0-9a-f]+|amp|quot|apos|lt|gt|nbsp);/gi, (whole, ent) => {
      const e = ent.toLowerCase();
      if (e === "amp") return "&";
      if (e === "quot") return '"';
      if (e === "apos") return "'";
      if (e === "lt") return "<";
      if (e === "gt") return ">";
      if (e === "nbsp") return " ";
      const code = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    });
}

/** Extract a title from raw HTML (first <title>, else og:title / twitter:title). */
export function titleFromHtml(html) {
  const h = String(html == null ? "" : html);
  const t = h.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (t && t[1].trim()) return decodeHtmlEntities(t[1].replace(/\s+/g, " ")).trim();
  const og = h.match(/<meta[^>]+(?:property|name)=["'](?:og|twitter):title["'][^>]*content=["']([^"']*)["']/i)
    || h.match(/<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["'](?:og|twitter):title["']/i);
  if (og && og[1].trim()) return decodeHtmlEntities(og[1]).trim();
  return "";
}
