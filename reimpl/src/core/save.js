// Duplicate-safe save planning and execution (browser.bookmarks.* via an adapter).

/**
 * Decide what to do given the existing bookmarks for the page URL, the target
 * folder and the desired title. Never creates a second copy.
 *
 * existing: [{ id, parentId, title }]
 * returns { action: "noop"|"rename"|"move"|"move_rename"|"create",
 *           bookmarkId?, prevTitle?, prevParentId? }
 */
export function decideSave({ existing, folderId, title }) {
  const want = String(title == null ? "" : title);
  const list = existing || [];
  const inFolder = list.find((b) => b.parentId === folderId);
  if (inFolder) {
    if (String(inFolder.title || "") === want) {
      return { action: "noop", bookmarkId: inFolder.id };
    }
    return { action: "rename", bookmarkId: inFolder.id, prevTitle: inFolder.title || "" };
  }
  if (list.length > 0) {
    const b = list[0];
    const sameTitle = String(b.title || "") === want;
    return {
      action: sameTitle ? "move" : "move_rename",
      bookmarkId: b.id,
      prevTitle: b.title || "",
      prevParentId: b.parentId,
    };
  }
  return { action: "create" };
}

/**
 * Execute a plan via adapter api {create(details), update(id, changes), move(id, dest)}.
 * Returns { action, bookmarkId, undo } where undo is null for a noop.
 */
export async function applySave(api, plan, { folderId, title, url }) {
  const want = String(title == null ? "" : title);
  switch (plan.action) {
    case "noop":
      return { action: "noop", bookmarkId: plan.bookmarkId, undo: null };
    case "rename": {
      await api.update(plan.bookmarkId, { title: want });
      return {
        action: "rename",
        bookmarkId: plan.bookmarkId,
        undo: { kind: "rename", bookmarkId: plan.bookmarkId, prevTitle: plan.prevTitle },
      };
    }
    case "move": {
      await api.move(plan.bookmarkId, { parentId: folderId });
      return {
        action: "move",
        bookmarkId: plan.bookmarkId,
        undo: {
          kind: "move",
          bookmarkId: plan.bookmarkId,
          prevParentId: plan.prevParentId,
          prevTitle: plan.prevTitle,
        },
      };
    }
    case "move_rename": {
      await api.move(plan.bookmarkId, { parentId: folderId });
      await api.update(plan.bookmarkId, { title: want });
      return {
        action: "move_rename",
        bookmarkId: plan.bookmarkId,
        undo: {
          kind: "move_rename",
          bookmarkId: plan.bookmarkId,
          prevParentId: plan.prevParentId,
          prevTitle: plan.prevTitle,
        },
      };
    }
    case "create": {
      const node = await api.create({ parentId: folderId, title: want, url });
      const bookmarkId = node && node.id;
      return {
        action: "create",
        bookmarkId,
        undo: { kind: "create", bookmarkId, parentId: folderId },
      };
    }
    default:
      throw new Error("Unknown save action: " + plan.action);
  }
}

/**
 * Batch save planning (QBF's multi_create semantics): one URL to several
 * folders, or several URLs to one folder. Targets that already hold the URL
 * (for the per-target check, pass their existing bookmarks) are skipped, not
 * copied twice. Returns { writes: [{folderId, title, url}], skipped: [...] }.
 *
 * targets: [{id, path}]
 * existingByUrl: Map<url, [{parentId}]> — where the URLs already live
 * titleForUrl: (url) => title (defaults to one title for all)
 */
export function decideMultiSave({
  targets,
  urls,
  existingByUrl = new Map(),
  title,
  titleForUrl = null,
}) {
  const writes = [];
  const skipped = [];
  const list = (urls || []).filter(Boolean);
  for (const url of list) {
    const want = titleForUrl ? titleForUrl(url) : title;
    const parents = new Set(
      (existingByUrl.get(url) || []).map((b) => b && b.parentId),
    );
    for (const t of targets || []) {
      if (!t || !t.id) continue;
      if (parents.has(t.id)) {
        skipped.push({ url, folderId: t.id });
      } else {
        writes.push({ folderId: t.id, title: want, url });
        parents.add(t.id); // one copy per (url, folder) even within the batch
      }
    }
  }
  return { writes, skipped };
}

/**
 * Execute a multi-save plan sequentially (one bookmarks.create per write so
 * partial failures don't reject the batch). Returns
 * { created: [{bookmarkId, url, folderId}], failed: [{folderId, url, title}] }
 * with a single multi_create undo record (null when nothing was written).
 */
export async function applyMultiSave(api, plan) {
  const created = [];
  const failed = [];
  for (const w of plan.writes || []) {
    try {
      const node = await api.create({ parentId: w.folderId, title: w.title, url: w.url });
      if (node && node.id) {
        created.push({ bookmarkId: node.id, url: w.url, folderId: w.folderId });
      } else {
        failed.push({ ...w, error: "no node id returned" });
      }
    } catch (e) {
      failed.push({ ...w, error: String((e && e.message) || e) });
    }
  }
  const undo = created.length
    ? {
        kind: "multi_create",
        shots: created.map((c) => ({ bookmarkId: c.bookmarkId, url: c.url, folderId: c.folderId })),
      }
    : null;
  return { created, failed, undo };
}
