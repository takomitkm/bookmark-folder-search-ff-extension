// Bookmark tree flattening: paths and parent links from bookmarks.getTree().

const INVISIBLE_ROOT_IDS = new Set(["0", "root________", "root"]);

/**
 * Flatten the array returned by browser.bookmarks.getTree().
 *
 * Each entry: { id, parentId, index, title, url, type, dateAdded,
 *               pathParts: [ancestor titles..., own title], path: "a > b" }
 * The invisible root node is not included; its children are top-level.
 * Order follows the tree (document order).
 */
export function flattenTree(roots) {
  const list = Array.isArray(roots) ? roots : [roots];
  const nodes = [];
  const byId = new Map();

  for (const root of list) {
    if (!root) continue;
    const isInvisibleRoot = root.parentId == null
      && (INVISIBLE_ROOT_IDS.has(root.id) || root.type === "folder" && !root.parentId);
    if (isInvisibleRoot) {
      // children of the invisible root have no path prefix of their own
      for (const c of root.children || []) visit(c, null, [], nodes, byId);
    } else {
      visit(root, null, [], nodes, byId);
    }
  }
  return { nodes, byId, folders: nodes.filter((n) => n.type === "folder") };
}

function visit(node, parentId, parentParts, nodes, byId) {
  const title = node.title || "";
  const parts = title ? parentParts.concat(title) : parentParts.slice();
  const type = node.type || (node.url ? "bookmark" : "folder");
  const entry = {
    id: node.id,
    parentId: node.parentId == null ? parentId : node.parentId,
    index: node.index || 0,
    title,
    url: node.url || null,
    type,
    dateAdded: node.dateAdded || 0,
    pathParts: parts,
    path: parts.join(" > "),
  };
  nodes.push(entry);
  byId.set(entry.id, entry);
  if (type === "folder") {
    for (const c of node.children || []) visit(c, entry.id, parts, nodes, byId);
  }
}

/** Ancestor chain [top-most folder, ..., folder] for the path bar. */
export function ancestorChain(byId, id) {
  const out = [];
  let cur = byId.get(id);
  const seen = new Set();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    out.unshift(cur);
    cur = cur.parentId ? byId.get(cur.parentId) : null;
  }
  return out;
}

/** Direct children of a folder id, in tree order. */
export function childrenOf(nodes, folderId) {
  return nodes.filter((n) => n.parentId === folderId);
}
