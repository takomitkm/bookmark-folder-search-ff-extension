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
