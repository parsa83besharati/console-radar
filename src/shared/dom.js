/* console-radar / shared dom.js — minimal keyed list reconciliation.
 *
 * The stream is polled every few seconds. Rebuilding it wholesale
 * destroys scroll position, hover state and text selection even when
 * nothing changed. reconcile() instead keeps existing nodes and only
 * inserts / moves / removes what actually differs.
 */

/**
 * Diff `items` against the children of `container`, keyed by `keyOf`.
 * `create(item)` must return a node carrying `data-key` = keyOf(item).
 * Nodes are reused, reordered, and stale ones dropped.
 *
 * When `sigOf` is supplied, a node whose stored signature changed is
 * rebuilt (used for grouped rows, where the representative entry can
 * change while the group key stays the same).
 */
export function reconcile(container, items, keyOf, create, sigOf) {
  const wanted = new Map();
  for (const item of items) {
    const key = String(keyOf(item));
    if (wanted.has(key)) continue; // duplicate key: first wins
    wanted.set(key, item);
  }

  const existing = new Map();
  // Drop orphans (children with no data-key) BEFORE taking the cursor,
  // otherwise `cursor` can reference a node we just removed.
  for (const child of Array.from(container.children)) {
    const key = child.dataset && child.dataset.key;
    if (key !== undefined) existing.set(String(key), child);
    else container.removeChild(child);
  }

  let cursor = container.firstElementChild;
  for (const [key, item] of wanted) {
    let node = existing.get(key);
    const sig = sigOf ? String(sigOf(item)) : '';
    if (node && sigOf && node.dataset.sig !== sig) {
      // Content changed: replace in place. The old node MUST be
      // removed, or it lingers in the DOM and every re-render adds
      // another copy (the "entries keep coming back" bug).
      if (node === cursor) cursor = node.nextElementSibling;
      if (node.parentNode === container) container.removeChild(node);
      existing.delete(key);
      node = null;
    }
    if (node) {
      existing.delete(key);
    } else {
      node = create(item);
      node.dataset.key = key;
      if (sigOf) node.dataset.sig = sig;
    }
    if (cursor === node) {
      cursor = cursor.nextElementSibling;
      continue;
    }
    // `cursor` may have been detached by the cleanup above; fall back to append
    if (cursor && cursor.parentNode !== container) cursor = null;
    container.insertBefore(node, cursor);
  }
  // anything left in `existing` is gone from the data set
  for (const stale of existing.values()) {
    if (stale.parentNode === container) container.removeChild(stale);
  }
}

/** Cheap signature of a list, used to skip work when nothing changed. */
export function signatureOf(list, pick) {
  let sig = String(list.length);
  for (const item of list) sig += '|' + pick(item);
  return sig;
}