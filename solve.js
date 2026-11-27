// diff-speed: a faster drop-in for makefun-diff 1.0.0.
//
// run(input) returns, for input { old, new }, exactly the patch makefun-diff
// 1.0.0 returns: the header line, then hunks of kept/deleted/inserted lines.
// The algorithm is the one the competition states: lines cut after every
// "\n" (a "\r" is part of its line; a last line with no "\n" is a line too),
// the common prefix kept, then the common suffix of what is left, then
// Myers's greedy search between them (furthest point per diagonal, the
// deletion when deletion and insertion reach the same point, no move past
// either text's end, no edge-diagonal pruning, every run of equal lines
// followed as far as it goes; the first path to reach both ends is the
// script), then hunks with 3 kept lines of context, runs at most 6 kept
// lines apart sharing a hunk, deletions before insertions in each run, and
// a "%" line after a line written with an added newline.
//
// This module is an independent implementation of that rule. It is fast
// because the search keeps no path objects and compares no strings: every
// line is interned once to a small integer (its text, plus whether it ends
// in a newline), so the hot loop compares integers out of flat Int32Arrays;
// the furthest old position per diagonal lives in one flat Int32Array
// (depth d's slice starts at d*d), the search writes each depth once and
// rebuilds the edit script by backtracking through those slices, so the hot
// loop allocates nothing and the garbage collector stays out of the way.
// The patch is built as array pieces joined once, never one string
// concatenation per line.

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** Run kinds, as small integers so runs are plain [kind, count] pairs. */
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** No diagonal stored here: -2 is not an old position (positions are -1 and up). */
const NONE = -2;

/**
 * The furthest old positions, one slice per depth. Depth d's slice starts
 * at d*d and holds diagonals -d..d, so diagonal k of depth d lives at
 * d*d + (k + d). Reused across calls; grown, never shrunk.
 */
let vBuf = new Int32Array(1 << 20);

/** Grow the buffer to hold at least `cap` entries, keeping what is stored. */
function vEnsure(cap) {
  if (vBuf.length >= cap) return;
  const next = new Int32Array(Math.max(cap, vBuf.length * 2));
  next.set(vBuf);
  vBuf = next;
}

/** The stored old position of depth d's diagonal k, or NONE outside it. */
function vAt(d, k) {
  if (k < -d || k > d) return NONE;
  return vBuf[d * d + (k + d)];
}

/** A text's lines: the split parts, how many lines there are, and whether it ends in a newline. */
function tokenize(text) {
  const parts = text.split('\n');
  const trailing = text.length > 0 && text.charCodeAt(text.length - 1) === 10;
  const nLines = text.length === 0 ? 0 : parts.length - (trailing ? 1 : 0);
  return { parts, nLines, trailing };
}

/**
 * Both texts' lines interned to small integers, one shared table per case:
 * a line's id is its text's id times two, plus one when the line ends its
 * text without a newline — so two lines share an id exactly when they are
 * equal as makefun-diff counts equality (same code units, newline or its
 * absence included).
 */
function internLines(A, B) {
  const table = new Map();
  let next = 0;
  const idA = new Int32Array(A.nLines);
  const idB = new Int32Array(B.nLines);
  for (let i = 0; i < A.nLines; i++) {
    const s = A.parts[i];
    let base = table.get(s);
    if (base === undefined) {
      base = next++;
      table.set(s, base);
    }
    idA[i] = base * 2 + (i < A.nLines - 1 || A.trailing ? 0 : 1);
  }
  for (let i = 0; i < B.nLines; i++) {
    const s = B.parts[i];
    let base = table.get(s);
    if (base === undefined) {
      base = next++;
      table.set(s, base);
    }
    idB[i] = base * 2 + (i < B.nLines - 1 || B.trailing ? 0 : 1);
  }
  return { idA, idB };
}

/**
 * The edit runs of the middle slices: [kind, count] pairs in order, kinds
 * KEEP/DELETE/INSERT. `idA`/`idB` are the interned line ids, `a0`/`a1` and
 * `b0`/`b1` the slices' absolute line ranges (both start at the common
 * prefix, so their offsets agree and a diagonal is x - y in absolute
 * positions too). The search is Myers's greedy one with makefun-diff's
 * tie-break; the runs come from backtracking the stored furthest points,
 * so no path object is ever built.
 */
function myersRuns(idA, a0, a1, idB, b0, b1) {
  if (a0 === a1 && b0 === b1) return [];
  // Depth 0: the snake from before both slices' first lines.
  let x = a0 - 1;
  let y = b0 - 1;
  while (x + 1 < a1 && y + 1 < b1 && idA[x + 1] === idB[y + 1]) {
    x++;
    y++;
  }
  vEnsure(1);
  vBuf[0] = x;
  if (x + 1 >= a1 && y + 1 >= b1) return [];
  const maxEdit = (a1 - a0) + (b1 - b0);
  let wd = -1;
  let wk = 0;
  outer: for (let d = 1; d <= maxEdit; d++) {
    vEnsure((d + 1) * (d + 1));
    const base = (d - 1) * (d - 1);
    const dd = d * d;
    for (let k = -d; k <= d; k += 2) {
      const vDown = k >= -d + 2 ? vBuf[base + k + d - 2] : NONE;
      const vUp = k <= d - 2 ? vBuf[base + k + d] : NONE;
      const canRemove = vDown !== NONE && vDown + 1 < a1;
      const canAdd = vUp !== NONE && vUp - k < b1;
      if (!canRemove && !canAdd) {
        vBuf[dd + k + d] = NONE;
        continue;
      }
      // The deletion when both reach the same point into the old text.
      let px;
      let py;
      if (canRemove && (!canAdd || vDown + 1 >= vUp)) {
        px = vDown + 1;
        py = px - k;
      } else {
        px = vUp;
        py = px - k;
      }
      x = px;
      y = py;
      while (x + 1 < a1 && y + 1 < b1 && idA[x + 1] === idB[y + 1]) {
        x++;
        y++;
      }
      vBuf[dd + k + d] = x;
      if (x + 1 >= a1 && y + 1 >= b1) {
        wd = d;
        wk = k;
        break outer;
      }
    }
  }
  if (wd < 0) throw new Error('diff-speed: the search ended without reaching both ends');
  // Backtrack from the winning point, recomputing each step's choice from
  // the stored depths, so the runs are the winning path's own.
  const rev = [];
  const push = (kind, count) => {
    if (count <= 0) return;
    const last = rev[rev.length - 1];
    if (last !== undefined && last[0] === kind) last[1] += count;
    else rev.push([kind, count]);
  };
  let cx = vAt(wd, wk);
  let cy = cx - wk;
  for (let d = wd; d >= 1; d--) {
    const k = cx - cy;
    const vDown = vAt(d - 1, k - 1);
    const vUp = vAt(d - 1, k + 1);
    const canRemove = vDown !== NONE && vDown + 1 < a1;
    const canAdd = vUp !== NONE && vUp - k < b1;
    let px;
    let py;
    let kind;
    if (canRemove && (!canAdd || vDown + 1 >= vUp)) {
      px = vDown + 1;
      py = px - k;
      kind = DELETE;
    } else {
      px = vUp;
      py = px - k;
      kind = INSERT;
    }
    push(KEEP, cx - px);
    push(kind, 1);
    if (kind === DELETE) {
      cx = px - 1;
      cy = py;
    } else {
      cx = px;
      cy = py - 1;
    }
  }
  push(KEEP, cx - a0 + 1);
  rev.reverse();
  return rev;
}

/** One patch line as three pieces: its op, the line, and its ending. */
function pushLine(out, op, parts, idx, hasNewline) {
  out.push(op, parts[idx], hasNewline ? '\n' : '\n%\n');
}

/** makefun-diff 1.0.0's answer for one case's input { old, new }. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('diff-speed: the input is { old, new }, two strings');
  }
  const A = tokenize(input.old);
  const B = tokenize(input.new);
  const pa = A.parts;
  const pb = B.parts;
  const n = A.nLines;
  const m = B.nLines;
  const { idA, idB } = internLines(A, B);
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && idA[prefix] === idB[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && idA[n - 1 - suffix] === idB[m - 1 - suffix]) suffix++;
  const a0 = prefix;
  const a1 = n - suffix;
  const b0 = prefix;
  const b1 = m - suffix;
  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  for (const r of myersRuns(idA, a0, a1, idB, b0, b1)) runs.push(r);
  if (suffix > 0) runs.push([KEEP, suffix]);

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    const kind = r[0];
    const count = r[1];
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) pushLine(out, '=', pa, at, at < n - 1 || A.trailing);
      for (let i = 0; i < c.dels; i++) pushLine(out, '-', pa, c.o + i, c.o + i < n - 1 || A.trailing);
      for (let i = 0; i < c.ins; i++) pushLine(out, '+', pb, c.p + i, c.p + i < m - 1 || B.trailing);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) pushLine(out, '=', pa, at, at < n - 1 || A.trailing);
  }
  return out.join('');
}
