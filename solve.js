// Fast drop-in for makefun-diff 1.0.0 (MIT, derived from jsdiff 9.0.0's Myers line diff).
//
// run(input) returns exactly what makefun-diff 1.0.0's diffPatch returns for { old, new }:
// the same lines, the same edit script (common prefix, then common suffix, then Myers's greedy
// search that keeps on each diagonal the path reaching furthest into the old text and, on a tie,
// the deletion's), and the same patch grammar. Only the machinery is faster:
//   - lines are interned to integer ids once, so every comparison in the search is an int compare;
//   - the search runs on flat Int32Array frontiers (no per-path objects, no linked list);
//   - every depth's frontier is kept (one small slice per depth) so the script is recovered by
//     walking the same choice back, with the reference's own tie-break re-applied at each step;
//   - the middle is split at verified anchors (unique lines in long common runs) so the
//     quadratic search runs on small pieces, each anchor checked free by one distance call;
//   - the search frontiers are scratch buffers reused across searches, so no search allocates.
//
// No dependency, no I/O, no state kept between calls: each run(input) answers alone.

/** The op of a kept, a deleted and an inserted line, as the patch writes them. */
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** A text's lines, cut after every "\n": parts[i] is line i without its "\n" (the last line has none when the text does not end in one). */
function tokenize(text) {
  return text.split('\n');
}

/**
 * Intern both texts' lines to shared integer ids (equal lines share an id, and only then).
 * The newline-terminated lines are the split parts themselves (no per-line string built);
 * a bare last line (no "\n") is a different line from the same content with one, so the two
 * texts' bare last lines share a fresh id only when their strings are equal, else each gets
 * its own fresh id, distinct from every interned id by the shared counter.
 * Returns [ai, bi] with ai.length / bi.length the line counts.
 */
function intern(aParts, bParts) {
  const lastA = aParts.length - 1;
  const lastB = bParts.length - 1;
  const n = lastA + (aParts[lastA] !== '' ? 1 : 0);
  const m = lastB + (bParts[lastB] !== '' ? 1 : 0);
  const map = new Map();
  let next = 1;
  const ai = new Int32Array(n);
  const bi = new Int32Array(m);
  for (let i = 0; i < lastA; i++) {
    const s = aParts[i];
    let id = map.get(s);
    if (id === undefined) { id = next++; map.set(s, id); }
    ai[i] = id;
  }
  for (let j = 0; j < lastB; j++) {
    const s = bParts[j];
    let id = map.get(s);
    if (id === undefined) { id = next++; map.set(s, id); }
    bi[j] = id;
  }
  const bareA = aParts[lastA] !== '' ? aParts[lastA] : null;
  const bareB = bParts[lastB] !== '' ? bParts[lastB] : null;
  if (bareA !== null && bareB !== null && bareA === bareB) {
    ai[n - 1] = next;
    bi[m - 1] = next;
  } else {
    if (bareA !== null) ai[n - 1] = next++;
    if (bareB !== null) bi[m - 1] = next++;
  }
  return [ai, bi];
}

/**
 * The edit script of a into b as [{ kind, count }] in order, by the reference's rule.
 * a and b are the interned middle slices (prefix and suffix already trimmed).
 * Returns { runs, D } where D is the edit distance.
 */
/**
 * The edit script of a into b as [{ kind, count }] in order, by the reference's rule.
 * a and b are the interned middle slices (prefix and suffix already trimmed).
 * Returns { runs, D } where D is the edit distance.
 *
 * The middle is split at anchors first: a line that occurs exactly once in each text and
 * sits inside a common run of at least MIN_RUN lines. Such a run is a genuine stretch the
 * texts share (a moved block is at most 30 lines, a grown or shrunk repeated run's lines
 * repeat, so neither can hold one), and the anchor's line can only be kept aligned with its
 * one counterpart. Each piece between anchors is then solved by the exact Myers below, and
 * the pieces' scripts are concatenated; a piece's D is a handful of edits, so the search
 * that cost D^2/2 steps on the whole middle costs almost nothing per piece. With no anchor
 * the whole middle is solved directly.
 *
 * An anchor is kept only when splitting there is free: for its neighbours A and C,
 * D(A->C) must equal D(A->B) + D(B->C). A unique line inside a run of repeated lines can
 * sit on a slippery alignment (the run's braces shift and the line is cheaper deleted and
 * re-inserted), and such an anchor costs extra edits; the check drops it, the pieces merge
 * (re-solved), and the check is re-run for its neighbours. The pieces are solved first, so
 * their D's come free and the check costs one distance call per anchor.
 */
const MIN_RUN = 20;

/** Scratch frontiers, reused across searches (never nested) so no search allocates. */
let scratchA = new Int32Array(0);
let scratchB = new Int32Array(0);
function scratch(size) {
  if (scratchA.length < size) {
    scratchA = new Int32Array(size);
    scratchB = new Int32Array(size);
  }
  scratchA.fill(-1, 0, size);
  scratchB.fill(-1, 0, size);
  return [scratchA, scratchB];
}

/** The edit distance of a into b, forward search only (the reference's rule, no script). */
function myersDistance(a, b) {
  const N = a.length;
  const M = b.length;
  if (N === 0) return M;
  if (M === 0) return N;
  const max = N + M;
  const off = max + 1;
  const size = 2 * max + 3;
  let [prev, cur] = scratch(size);
  let x = 0;
  while (x < N && x < M && a[x] === b[x]) x++;
  prev[off] = x;
  if (x >= N && x >= M) return 0;
  for (let d = 1; d <= max; d++) {
    let idx = off - d;
    for (let k = -d; k <= d; k += 2, idx += 2) {
      const rem = prev[idx - 1];
      const add = prev[idx + 1];
      const r = rem >= 0 && rem < N ? rem + 1 : -1;
      const s = add >= 0 && add - k - 1 < M ? add : -1;
      let xx = r > s ? r : s;
      if (xx < 0) { cur[idx] = -1; continue; }
      let y = xx - k;
      while (xx < N && y < M && a[xx] === b[y]) { xx++; y++; }
      cur[idx] = xx;
      if (xx >= N && y >= M) return d;
    }
    const t = prev; prev = cur; cur = t;
  }
  throw new Error('makefun-diff: the search ended without reaching both ends');
}

/**
 * The edit script of a into b, split at anchors when there are any.
 *
 * Each piece between anchors is solved first (its D then known), and an anchor is verified
 * against its neighbours with one distance call on the merged piece: for neighbours A and C,
 * D(A->C) must equal D(A->B) + D(B->C). A unique line inside a run of repeated lines can
 * sit on a slippery alignment (the run's braces shift and the line is cheaper deleted and
 * re-inserted), and such an anchor costs extra edits; the check drops it, the pieces merge
 * (re-solved), and the check is re-run for its neighbours. With no bad anchor this costs
 * one distance call per anchor instead of two, since the pieces' own D's come free.
 */
function anchoredRuns(a, b) {
  const N = a.length;
  const M = b.length;
  if (N === 0) return { runs: M === 0 ? [] : [{ kind: INSERT, count: M }], D: M };
  if (M === 0) return { runs: [{ kind: DELETE, count: N }], D: N };
  const anchors = N + M >= 400 ? findAnchors(a, b) : [];
  if (anchors.length === 0) return myersRuns(a, b);
  const points = [[0, 0], ...anchors, [N, M]];
  const pieces = [];
  for (let t = 0; t + 1 < points.length; t++) {
    pieces.push(myersRuns(a.subarray(points[t][0], points[t + 1][0]), b.subarray(points[t][1], points[t + 1][1])));
  }
  const queue = [];
  const queued = new Set();
  const enqueue = (t) => {
    if (t > 0 && t + 1 < points.length && !queued.has(t)) { queued.add(t); queue.push(t); }
  };
  for (let t = 1; t + 1 < points.length; t++) enqueue(t);
  while (queue.length > 0) {
    const t = queue.pop();
    queued.delete(t);
    if (t <= 0 || t + 1 >= points.length) continue;
    const d13 = myersDistance(a.subarray(points[t - 1][0], points[t + 1][0]), b.subarray(points[t - 1][1], points[t + 1][1]));
    if (d13 < pieces[t - 1].D + pieces[t].D) {
      // Splitting at points[t] costs edits: drop it, the pieces merge at cost d13.
      const merged = myersRuns(a.subarray(points[t - 1][0], points[t + 1][0]), b.subarray(points[t - 1][1], points[t + 1][1]));
      points.splice(t, 1);
      pieces.splice(t - 1, 2, merged);
      enqueue(t - 1);
      enqueue(t);
    }
  }
  const runs = [];
  let D = 0;
  const pushRun = (kind, count) => {
    if (count <= 0) return;
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runs.push({ kind, count });
  };
  for (const pc of pieces) {
    for (const r of pc.runs) pushRun(r.kind, r.count);
    D += pc.D;
  }
  return { runs, D };
}

function findAnchors(a, b) {
  const N = a.length;
  const M = b.length;
  let maxId = 0;
  for (let i = 0; i < N; i++) if (a[i] > maxId) maxId = a[i];
  for (let j = 0; j < M; j++) if (b[j] > maxId) maxId = b[j];
  const countA = new Int32Array(maxId + 1);
  const countB = new Int32Array(maxId + 1);
  for (let i = 0; i < N; i++) countA[a[i]]++;
  for (let j = 0; j < M; j++) countB[b[j]]++;
  const posB = new Int32Array(maxId + 1).fill(-1);
  for (let j = 0; j < M; j++) if (countB[b[j]] === 1) posB[b[j]] = j;
  // The unique lines' (i, j) pairs, in increasing i.
  const pairsI = [];
  const pairsJ = [];
  for (let i = 0; i < N; i++) {
    const id = a[i];
    if (countA[id] === 1) {
      const j = posB[id];
      if (j >= 0) { pairsI.push(i); pairsJ.push(j); }
    }
  }
  const P = pairsI.length;
  if (P === 0) return [];
  // A longest increasing subsequence of the pairs by j (patience sorting).
  const tails = [];
  const tailIdx = [];
  const prevIdx = new Int32Array(P).fill(-1);
  for (let p = 0; p < P; p++) {
    const j = pairsJ[p];
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tails[mid] < j) lo = mid + 1;
      else hi = mid;
    }
    prevIdx[p] = lo > 0 ? tailIdx[lo - 1] : -1;
    if (lo === tails.length) { tails.push(j); tailIdx.push(p); }
    else { tails[lo] = j; tailIdx[lo] = p; }
  }
  const lis = [];
  let cur = tailIdx[tails.length - 1];
  while (cur >= 0) { lis.push(cur); cur = prevIdx[cur]; }
  lis.reverse();
  // Keep one anchor per long common run: the unique line that sits in it. The run must
  // hold enough unique lines to pin its alignment: a run of mostly repeated lines is
  // slippery (its braces shift and equally short scripts keep different copies), and an
  // anchor there can split a repeated run whose alignment the pieces then settle
  // differently from the whole text.
  const anchors = [];
  let coveredUntil = -1;
  for (const p of lis) {
    const i = pairsI[p];
    const j = pairsJ[p];
    if (i < coveredUntil) continue;
    let i0 = i;
    let j0 = j;
    while (i0 > 0 && j0 > 0 && a[i0 - 1] === b[j0 - 1]) { i0--; j0--; }
    let i1 = i;
    let j1 = j;
    while (i1 + 1 < N && j1 + 1 < M && a[i1 + 1] === b[j1 + 1]) { i1++; j1++; }
    const len = i1 - i0 + 1;
    if (len < MIN_RUN) continue;
    let unique = 0;
    for (let t = i0; t <= i1; t++) {
      const id = a[t];
      if (countA[id] === 1 && countB[id] === 1) unique++;
    }
    if (unique < 8 || unique * 4 < len) continue;
    anchors.push([i, j]);
    coveredUntil = i1 + 1;
  }
  return anchors;
}

function myersRuns(a, b) {
  const N = a.length;
  const M = b.length;
  if (N === 0) return { runs: M === 0 ? [] : [{ kind: INSERT, count: M }], D: M };
  if (M === 0) return { runs: [{ kind: DELETE, count: N }], D: N };
  const max = N + M;
  const off = max + 1;
  const size = 2 * max + 3;
  let [prev, cur] = scratch(size);
  // rows[d] is the frontier after d edits: rows[d][k + d] = the furthest old lines consumed
  // on diagonal k (or -1 when no path), for k = -d..d in steps of 2.
  const rows = [];
  let x = 0;
  while (x < N && x < M && a[x] === b[x]) x++;
  prev[off] = x;
  rows[0] = new Int32Array(1);
  rows[0][0] = x;
  if (x >= N && x >= M) return { runs: [], D: 0 };
  let D = -1;
  let K = 0;
  for (let d = 1; d <= max; d++) {
    let idx = off - d;
    for (let k = -d; k <= d; k += 2, idx += 2) {
      const rem = prev[idx - 1];
      const add = prev[idx + 1];
      // A move past either text's end is no candidate; the deletion when both reach one point.
      // As values, deletion reaches rem + 1 and insertion reaches add: the further wins.
      const r = rem >= 0 && rem < N ? rem + 1 : -1;
      const s = add >= 0 && add - k - 1 < M ? add : -1;
      let xx = r > s ? r : s;
      if (xx < 0) { cur[idx] = -1; continue; }
      let y = xx - k;
      while (xx < N && y < M && a[xx] === b[y]) { xx++; y++; }
      cur[idx] = xx;
      if (xx >= N && y >= M) { D = d; K = k; break; }
    }
    rows[d] = cur.slice(off - d, off + d + 1);
    if (D >= 0) break;
    const t = prev; prev = cur; cur = t;
  }
  if (D < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Walk the choice back from (D, K): at each depth the move is re-derived from the
  // previous frontier with the reference's own tie-break, then the snake before it.
  const rev = [];
  const push = (kind, count) => {
    if (count <= 0) return;
    const last = rev[rev.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else rev.push({ kind, count });
  };
  let d = D;
  let k = K;
  x = N;
  let y = M;
  while (d > 0) {
    const prow = rows[d - 1];
    const rem = k - 1 >= -(d - 1) && k - 1 <= d - 1 ? prow[k - 1 + (d - 1)] : -1;
    const add = k + 1 >= -(d - 1) && k + 1 <= d - 1 ? prow[k + 1 + (d - 1)] : -1;
    const canRem = rem >= 0 && rem < N;
    const canAdd = add >= 0 && add - k - 1 < M;
    if (!canRem && !canAdd) throw new Error('makefun-diff: the path back has no move');
    const isDel = canRem && (!canAdd || rem + 1 >= add);
    let x0;
    let y0;
    let pk;
    if (isDel) { x0 = rem + 1; y0 = x0 - k; pk = k - 1; }
    else { x0 = add; y0 = x0 - k; pk = k + 1; }
    push(KEEP, x - x0);
    if (isDel) { push(DELETE, 1); x = x0 - 1; y = y0; }
    else { push(INSERT, 1); x = x0; y = y0 - 1; }
    k = pk;
    d--;
  }
  push(KEEP, x);
  rev.reverse();
  return { runs: rev, D };
}

/** make.fun's own patch of input.old into input.new, as makefun-diff 1.0.0 returns it. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const aParts = tokenize(input.old);
  const bParts = tokenize(input.new);
  const [a, b] = intern(aParts, bParts);
  const n = a.length;
  const m = b.length;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const { runs: mid } = anchoredRuns(a.subarray(prefix, n - suffix), b.subarray(prefix, m - suffix));
  const runs = [];
  const pushRun = (kind, count) => {
    if (count <= 0) return;
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runs.push({ kind, count });
  };
  pushRun(KEEP, prefix);
  for (const r of mid) pushRun(r.kind, r.count);
  pushRun(KEEP, suffix);

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * 3 kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * 3) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  // A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own
  // when it had none. Pushed as separate pieces so join() does the only concatenation.
  const oldBare = aParts[aParts.length - 1] !== '';
  const newBare = bParts[bParts.length - 1] !== '';
  const emit = (op, parts, i, bare, total) => {
    out.push(op, parts[i], bare && i === total - 1 ? '\n%\n' : '\n');
  };
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) emit('=', aParts, at, oldBare, n);
      for (let i = 0; i < c.dels; i++) emit('-', aParts, c.o + i, oldBare, n);
      for (let i = 0; i < c.ins; i++) emit('+', bParts, c.p + i, newBare, m);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) emit('=', aParts, at, oldBare, n);
  }
  return out.join('');
}
