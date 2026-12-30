/**
 * Internal deterministic interval-indexing structures (`O(log N + k)` overlap queries)
 * used by core balance, overlap, and approval primitives.
 *
 * All queries are exact even for inverted intervals (`start > end`):
 * - left-subtree pruning checks `left.maxEnd < qStart` (never assumes `start <= end`)
 * - right-subtree pruning checks `node.start > qEnd` (ordered strictly by `start`)
 * - match checks `node.start <= qEnd && node.end >= qStart`
 */

interface StaticTreeNode<Item> {
  start: bigint;
  end: bigint;
  maxEnd: bigint;
  origIdx: number;
  item: Item;
  left: StaticTreeNode<Item> | null;
  right: StaticTreeNode<Item> | null;
}

/**
 * Perfectly balanced static augmented interval tree built once in `O(N log N)`
 * from an immutable list of intervals. Supports `O(log N + k log k)` overlap
 * queries returned in exact original array index order (`origIdx`).
 */
export class StaticIntervalTree<Item> {
  private readonly root: StaticTreeNode<Item> | null;
  private readonly stack: StaticTreeNode<Item>[] = [];

  constructor(entries: Array<{ start: bigint; end: bigint; origIdx: number; item: Item }>) {
    const len = entries.length;
    if (len === 0) {
      this.root = null;
      return;
    }

    const sorted = entries.slice();
    sorted.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.origIdx - b.origIdx));
    this.root = StaticIntervalTree.build(sorted, 0, len - 1);
  }

  private static build<Item>(
    sorted: Array<{ start: bigint; end: bigint; origIdx: number; item: Item }>,
    lo: number,
    hi: number
  ): StaticTreeNode<Item> | null {
    if (lo > hi) return null;
    const mid = (lo + hi) >>> 1;
    const e = sorted[mid];
    const left = StaticIntervalTree.build(sorted, lo, mid - 1);
    const right = StaticIntervalTree.build(sorted, mid + 1, hi);
    let maxEnd = e.end;
    if (left && left.maxEnd > maxEnd) maxEnd = left.maxEnd;
    if (right && right.maxEnd > maxEnd) maxEnd = right.maxEnd;
    return {
      start: e.start,
      end: e.end,
      maxEnd,
      origIdx: e.origIdx,
      item: e.item,
      left,
      right
    };
  }

  queryOverlapsInOrder(qStart: bigint, qEnd: bigint): Item[] {
    if (!this.root || this.root.maxEnd < qStart) return [];

    const matches: StaticTreeNode<Item>[] = [];
    const stack = this.stack;
    stack.length = 0;
    stack.push(this.root);
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node.maxEnd < qStart) continue;
      if (node.right && node.start <= qEnd && node.right.maxEnd >= qStart) {
        stack.push(node.right);
      }
      if (node.start <= qEnd && node.end >= qStart) {
        matches.push(node);
      }
      if (node.left && node.left.maxEnd >= qStart) {
        stack.push(node.left);
      }
    }

    const mLen = matches.length;
    if (mLen === 0) return [];
    if (mLen === 1) return [matches[0].item];

    matches.sort((a, b) => a.origIdx - b.origIdx);
    const out: Item[] = [];
    for (let i = 0; i < mLen; i++) {
      out.push(matches[i].item);
    }
    return out;
  }

  /**
   * Zero-allocation early-exit overlap check: returns `true` iff any stored interval
   * overlaps `[qStart, qEnd]` and satisfies `predicate(item)`.
   */
  hasOverlapMatching(qStart: bigint, qEnd: bigint, predicate: (item: Item) => boolean): boolean {
    if (!this.root || this.root.maxEnd < qStart) return false;

    const stack = this.stack;
    stack.length = 0;
    stack.push(this.root);
    try {
      while (stack.length > 0) {
        const node = stack.pop()!;
        if (node.maxEnd < qStart) continue;
        if (node.right && node.start <= qEnd && node.right.maxEnd >= qStart) {
          stack.push(node.right);
        }
        if (node.start <= qEnd && node.end >= qStart && predicate(node.item)) {
          return true;
        }
        if (node.left && node.left.maxEnd >= qStart) {
          stack.push(node.left);
        }
      }
      return false;
    } finally {
      stack.length = 0;
    }
  }
}

interface AppendNode<Item> {
  start: bigint;
  end: bigint;
  maxEnd: bigint;
  uid: number;
  prio: number;
  item: Item;
  left: AppendNode<Item> | null;
  right: AppendNode<Item> | null;
}

function appendPull<Item>(n: AppendNode<Item>): void {
  let maxE = n.end;
  if (n.left && n.left.maxEnd > maxE) maxE = n.left.maxEnd;
  if (n.right && n.right.maxEnd > maxE) maxE = n.right.maxEnd;
  n.maxEnd = maxE;
}

function appendRotateRight<Item>(y: AppendNode<Item>): AppendNode<Item> {
  const x = y.left!;
  y.left = x.right;
  x.right = y;
  appendPull(y);
  appendPull(x);
  return x;
}

function appendRotateLeft<Item>(x: AppendNode<Item>): AppendNode<Item> {
  const y = x.right!;
  x.right = y.left;
  y.left = x;
  appendPull(x);
  appendPull(y);
  return y;
}

function appendInsert<Item>(root: AppendNode<Item> | null, node: AppendNode<Item>): AppendNode<Item> {
  if (!root) return node;
  if (node.start < root.start || (node.start === root.start && node.uid < root.uid)) {
    root.left = appendInsert(root.left, node);
    if (root.left.prio > root.prio) {
      return appendRotateRight(root);
    }
  } else {
    root.right = appendInsert(root.right, node);
    if (root.right.prio > root.prio) {
      return appendRotateLeft(root);
    }
  }
  appendPull(root);
  return root;
}

/**
 * Append-only augmented interval treap (`O(log N)` append, `O(log N + k log k)`
 * overlap queries returned in exact insertion order `uid`).
 */
export class AppendOnlyIntervalIndex<Item> {
  private root: AppendNode<Item> | null = null;
  private nextUid = 0;
  private rngState = 0x9e3779b9;
  private readonly stack: AppendNode<Item>[] = [];

  private nextPrio(): number {
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return this.rngState;
  }

  append(start: bigint, end: bigint, item: Item): void {
    const node: AppendNode<Item> = {
      start,
      end,
      maxEnd: end,
      uid: this.nextUid++,
      prio: this.nextPrio(),
      item,
      left: null,
      right: null
    };
    this.root = appendInsert(this.root, node);
  }

  queryOverlapsInOrder(qStart: bigint, qEnd: bigint): Item[] {
    if (!this.root || this.root.maxEnd < qStart) return [];

    const matches: AppendNode<Item>[] = [];
    const stack = this.stack;
    stack.length = 0;
    stack.push(this.root);
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node.maxEnd < qStart) continue;
      if (node.right && node.start <= qEnd && node.right.maxEnd >= qStart) {
        stack.push(node.right);
      }
      if (node.start <= qEnd && node.end >= qStart) {
        matches.push(node);
      }
      if (node.left && node.left.maxEnd >= qStart) {
        stack.push(node.left);
      }
    }

    const mLen = matches.length;
    if (mLen === 0) return [];
    if (mLen === 1) return [matches[0].item];

    matches.sort((a, b) => a.uid - b.uid);
    const out: Item[] = [];
    for (let i = 0; i < mLen; i++) {
      out.push(matches[i].item);
    }
    return out;
  }
}

export interface OrderedIntervalNode<Item> {
  start: bigint;
  end: bigint;
  item: Item;
  uid: number;
  // Interval-keyed treap fields (ordered by (start, uid))
  iLeft: OrderedIntervalNode<Item> | null;
  iRight: OrderedIntervalNode<Item> | null;
  iMaxEnd: bigint;
  iPrio: number;
  // Implicit sequence-order treap fields (in-order = exact list order)
  oLeft: OrderedIntervalNode<Item> | null;
  oRight: OrderedIntervalNode<Item> | null;
  oParent: OrderedIntervalNode<Item> | null;
  oSize: number;
  oPrio: number;
}

function iPull<Item>(n: OrderedIntervalNode<Item>): void {
  let maxE = n.end;
  if (n.iLeft && n.iLeft.iMaxEnd > maxE) maxE = n.iLeft.iMaxEnd;
  if (n.iRight && n.iRight.iMaxEnd > maxE) maxE = n.iRight.iMaxEnd;
  n.iMaxEnd = maxE;
}

function iRotateRight<Item>(y: OrderedIntervalNode<Item>): OrderedIntervalNode<Item> {
  const x = y.iLeft!;
  y.iLeft = x.iRight;
  x.iRight = y;
  iPull(y);
  iPull(x);
  return x;
}

function iRotateLeft<Item>(x: OrderedIntervalNode<Item>): OrderedIntervalNode<Item> {
  const y = x.iRight!;
  x.iRight = y.iLeft;
  y.iLeft = x;
  iPull(x);
  iPull(y);
  return y;
}

function iInsert<Item>(root: OrderedIntervalNode<Item> | null, node: OrderedIntervalNode<Item>): OrderedIntervalNode<Item> {
  if (!root) return node;
  if (node.start < root.start || (node.start === root.start && node.uid < root.uid)) {
    root.iLeft = iInsert(root.iLeft, node);
    if (root.iLeft.iPrio > root.iPrio) {
      return iRotateRight(root);
    }
  } else {
    root.iRight = iInsert(root.iRight, node);
    if (root.iRight.iPrio > root.iPrio) {
      return iRotateLeft(root);
    }
  }
  iPull(root);
  return root;
}

function iRemove<Item>(root: OrderedIntervalNode<Item> | null, node: OrderedIntervalNode<Item>): OrderedIntervalNode<Item> | null {
  if (!root) return null;
  if (node.start < root.start || (node.start === root.start && node.uid < root.uid)) {
    root.iLeft = iRemove(root.iLeft, node);
    iPull(root);
    return root;
  }
  if (node.start > root.start || (node.start === root.start && node.uid > root.uid)) {
    root.iRight = iRemove(root.iRight, node);
    iPull(root);
    return root;
  }
  if (!root.iLeft) return root.iRight;
  if (!root.iRight) return root.iLeft;
  if (root.iLeft.iPrio > root.iRight.iPrio) {
    const next = iRotateRight(root);
    next.iRight = iRemove(next.iRight, node);
    iPull(next);
    return next;
  } else {
    const next = iRotateLeft(root);
    next.iLeft = iRemove(next.iLeft, node);
    iPull(next);
    return next;
  }
}

function oPull<Item>(n: OrderedIntervalNode<Item>): void {
  let sz = 1;
  if (n.oLeft) {
    sz += n.oLeft.oSize;
    n.oLeft.oParent = n;
  }
  if (n.oRight) {
    sz += n.oRight.oSize;
    n.oRight.oParent = n;
  }
  n.oSize = sz;
}

interface SplitBox<Item> {
  left: OrderedIntervalNode<Item> | null;
  right: OrderedIntervalNode<Item> | null;
}

function oSplitInto<Item>(n: OrderedIntervalNode<Item> | null, k: number, out: SplitBox<Item>): void {
  if (!n) {
    out.left = null;
    out.right = null;
    return;
  }
  const leftSize = n.oLeft ? n.oLeft.oSize : 0;
  if (k <= leftSize) {
    oSplitInto(n.oLeft, k, out);
    const a = out.left;
    n.oLeft = out.right;
    oPull(n);
    if (a) a.oParent = null;
    n.oParent = null;
    out.left = a;
    out.right = n;
  } else {
    oSplitInto(n.oRight, k - leftSize - 1, out);
    const b = out.right;
    n.oRight = out.left;
    oPull(n);
    n.oParent = null;
    if (b) b.oParent = null;
    out.left = n;
    out.right = b;
  }
}

function oMerge<Item>(
  a: OrderedIntervalNode<Item> | null,
  b: OrderedIntervalNode<Item> | null
): OrderedIntervalNode<Item> | null {
  if (!a) {
    if (b) b.oParent = null;
    return b;
  }
  if (!b) {
    a.oParent = null;
    return a;
  }
  if (a.oPrio > b.oPrio) {
    a.oRight = oMerge(a.oRight, b);
    oPull(a);
    a.oParent = null;
    return a;
  } else {
    b.oLeft = oMerge(a, b.oLeft);
    oPull(b);
    b.oParent = null;
    return b;
  }
}

function oRank<Item>(node: OrderedIntervalNode<Item>): number {
  let rank = node.oLeft ? node.oLeft.oSize : 0;
  let cur = node;
  while (cur.oParent !== null) {
    const p = cur.oParent;
    if (cur === p.oRight) {
      rank += (p.oLeft ? p.oLeft.oSize : 0) + 1;
    }
    cur = p;
  }
  return rank;
}

/**
 * Dual-treap dynamic interval list maintaining BOTH:
 * 1. Exact sequence order (for in-place node replacement and ordered scans), and
 * 2. Augmented interval-tree indexing on `[start, end]` (`O(log N + k log N)` overlap queries).
 */
export class OrderedIntervalList<Item> {
  private iRoot: OrderedIntervalNode<Item> | null = null;
  private oRoot: OrderedIntervalNode<Item> | null = null;
  private nextUid = 0;
  private rngState = 0x85ebca6b;
  private readonly stack: OrderedIntervalNode<Item>[] = [];
  private readonly splitBox: SplitBox<Item> = { left: null, right: null };

  private nextPrio(): number {
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return this.rngState;
  }

  private createNode(start: bigint, end: bigint, item: Item): OrderedIntervalNode<Item> {
    return {
      start,
      end,
      item,
      uid: this.nextUid++,
      iLeft: null,
      iRight: null,
      iMaxEnd: end,
      iPrio: this.nextPrio(),
      oLeft: null,
      oRight: null,
      oParent: null,
      oSize: 1,
      oPrio: this.nextPrio()
    };
  }

  get size(): number {
    return this.oRoot ? this.oRoot.oSize : 0;
  }

  append(start: bigint, end: bigint, item: Item): void {
    const node = this.createNode(start, end, item);
    this.iRoot = iInsert(this.iRoot, node);
    this.oRoot = oMerge(this.oRoot, node);
  }

  queryOverlapsInOrder(qStart: bigint, qEnd: bigint): OrderedIntervalNode<Item>[] {
    if (!this.iRoot || this.iRoot.iMaxEnd < qStart) return [];

    const matches: OrderedIntervalNode<Item>[] = [];
    const stack = this.stack;
    stack.length = 0;
    stack.push(this.iRoot);
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node.iMaxEnd < qStart) continue;
      if (node.iRight && node.start <= qEnd && node.iRight.iMaxEnd >= qStart) {
        stack.push(node.iRight);
      }
      if (node.start <= qEnd && node.end >= qStart) {
        matches.push(node);
      }
      if (node.iLeft && node.iLeft.iMaxEnd >= qStart) {
        stack.push(node.iLeft);
      }
    }

    const mLen = matches.length;
    if (mLen <= 1) return matches;

    // Precompute ranks once so sort comparator is O(1)
    const ranked: Array<{ node: OrderedIntervalNode<Item>; rank: number }> = [];
    for (let i = 0; i < mLen; i++) {
      ranked.push({ node: matches[i], rank: oRank(matches[i]) });
    }
    ranked.sort((a, b) => a.rank - b.rank);
    for (let i = 0; i < mLen; i++) {
      matches[i] = ranked[i].node;
    }
    return matches;
  }

  /**
   * Replaces `node` in-place at its exact sequence position with 0 or more replacement items.
   */
  replaceNode(
    node: OrderedIntervalNode<Item>,
    items: readonly Item[],
    getStart: (item: Item) => bigint,
    getEnd: (item: Item) => bigint
  ): void {
    this.iRoot = iRemove(this.iRoot, node);
    node.iLeft = null;
    node.iRight = null;

    const r = oRank(node);
    const box = this.splitBox;
    oSplitInto(this.oRoot, r, box);
    const leftPart = box.left;
    const nodeAndRight = box.right;
    oSplitInto(nodeAndRight, 1, box);
    const removed = box.left;
    const rightPart = box.right;
    box.left = null;
    box.right = null;
    if (removed) {
      removed.oLeft = null;
      removed.oRight = null;
      removed.oParent = null;
    }

    let midPart: OrderedIntervalNode<Item> | null = null;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const repNode = this.createNode(getStart(item), getEnd(item), item);
      this.iRoot = iInsert(this.iRoot, repNode);
      midPart = oMerge(midPart, repNode);
    }

    this.oRoot = oMerge(oMerge(leftPart, midPart), rightPart);
  }

  toArray(): Item[] {
    const total = this.size;
    if (total === 0) return [];
    const out: Item[] = [];
    const stack = this.stack;
    stack.length = 0;
    let cur: OrderedIntervalNode<Item> | null = this.oRoot;
    while (cur !== null || stack.length > 0) {
      while (cur !== null) {
        stack.push(cur);
        cur = cur.oLeft;
      }
      cur = stack.pop()!;
      out.push(cur.item);
      cur = cur.oRight;
    }
    return out;
  }
}
