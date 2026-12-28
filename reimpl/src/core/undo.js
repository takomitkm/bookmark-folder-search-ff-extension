// Single-step / LIFO undo stack and reversal of recorded actions.

/** LIFO stack with a size cap (default 20, matching observed QBF behavior). */
export class UndoStack {
  constructor(limit = 20) {
    this.limit = limit;
    this.items = [];
  }

  push(action) {
    if (!action) return;
    this.items.push(action);
    while (this.items.length > this.limit) this.items.shift();
  }

  pop() {
    return this.items.pop() || null;
  }

  peek() {
    return this.items.length ? this.items[this.items.length - 1] : null;
  }

  get size() {
    return this.items.length;
  }

  clear() {
    this.items = [];
  }
}

/** Reverse one recorded action via adapter api {create, update, move, remove}. */
export async function reverseAction(api, action) {
  switch (action.kind) {
    case "create":
      await api.remove(action.bookmarkId);
      return;
    case "rename":
      await api.update(action.bookmarkId, { title: action.prevTitle || "" });
      return;
    case "move":
      await api.move(action.bookmarkId, { parentId: action.prevParentId });
      return;
    case "move_rename":
      await api.move(action.bookmarkId, { parentId: action.prevParentId });
      await api.update(action.bookmarkId, { title: action.prevTitle || "" });
      return;
    case "delete":
      await api.create({ parentId: action.parentId, title: action.title, url: action.url });
      return;
    case "delete_batch":
      for (const d of action.shots || []) {
        await api.create({ parentId: d.parentId, title: d.title, url: d.url });
      }
      return;
    case "multi_create":
      // undo a batch save: remove every bookmark the batch wrote
      for (const s of action.shots || []) {
        await api.remove(s.bookmarkId);
      }
      return;
    default:
      throw new Error("Unknown undo action: " + action.kind);
  }
}
