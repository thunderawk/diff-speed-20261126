// Faster drop-in for makefun-diff 1.0.0 (make.fun, MIT).
//
// Same answer on every input, computed differently: the reference runs
// Myers's search with a jsdiff-style linked-list path per diagonal (an
// object per step, a component per run). This version interns every line to
// a small integer once, runs the same greedy search over typed arrays (one
// Int32Array per depth, holding the furthest old-line count reached on each
// diagonal), and rebuilds the edit script by walking those arrays back.
//
// The rule is the reference's, unchanged: common prefix, then common suffix
// of what is left; between them Myers's greedy search from the first lines,
// keeping on each diagonal the path furthest into the old text, the deletion
// winning when both reach one point, never past either text's end, no
// edge-diagonal pruning, following every run of equal lines to its end; the
// first path to reach both ends is the script.

/** The patch's first word. */
export const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
export const CONTEXT = 3;

const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const parts = text.split('\n');
  const lines = [];
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) lines.push(parts[i] + '\n');
  if (parts[last] !== '') lines.push(parts[last]);
  return lines;
}

/**
 * The runs of the edit script of A (n ids) into B (m ids): [{ kind, count }],
 * in order. The V row of every depth is kept (Vs[d] holds, per diagonal k,
 * the old-line count reached plus one, 0 for no path) so the winning path can
 * be walked back; the forward choices are recomputed from it on the way.
 */
function editRuns(A, B, n, m) {
  if (n === 0) return m === 0 ? [] : [{ kind: INSERT, count: m }];
  if (m === 0) return [{ kind: DELETE, count: n }];

  const Vs = [];
  // Depth 0: the opening snake from (0, 0).
  let x = 0;
  let y = 0;
  while (x < n && y < m && A[x] === B[y]) { x++; y++; }
  const v0 = new Int32Array(1);
  v0[0] = x + 1;
  Vs.push(v0);
  if (x === n && y === m) return backtrack(Vs, 0, 0, n, m);

  for (let d = 1; d <= n + m; d++) {
    const prev = Vs[d - 1];
    const cur = new Int32Array(2 * d + 1);
    const last = 2 * d;
    let done = false;
    let doneK = 0;
    // idx = k + d, 0..2d step 2; down reads prev[idx - 2], right reads prev[idx].
    for (let idx = 0; idx <= last; idx += 2) {
      const k = idx - d;
      let xDel = -1;
      if (idx >= 2) {
        const s = prev[idx - 2];
        if (s !== 0) {
          const xp = s - 1;
          if (xp < n) xDel = xp + 1;
        }
      }
      let xIns = -1;
      if (idx <= last - 2) {
        const s = prev[idx];
        if (s !== 0) {
          const xp = s - 1;
          if (xp - k <= m) xIns = xp;
        }
      }
      if (xDel === -1 && xIns === -1) continue;
      // Further into the old text wins; the deletion wins a tie.
      const xMove = (xDel !== -1 && (xIns === -1 || xDel >= xIns)) ? xDel : xIns;
      let xx = xMove;
      let yy = xx - k;
      while (xx < n && yy < m && A[xx] === B[yy]) { xx++; yy++; }
      cur[idx] = xx + 1;
      if (xx === n && yy === m) { done = true; doneK = k; break; }
    }
    Vs.push(cur);
    if (done) return backtrack(Vs, d, doneK, n, m);
  }
  throw new Error('diff-speed: the search ended without reaching both ends');
}

/** Walk the stored V rows back from the end, rebuilding the runs. */
function backtrack(Vs, D, kTerm, n, m) {
  // Segments in reverse: each a run of one kind (snakes keep, edits count 1).
  const segs = [];
  let x = n;
  let y = m;
  let k = kTerm;
  for (let d = D; d >= 1; d--) {
    const prev = Vs[d - 1];
    const idx = k + d;
    let xDel = -1;
    let xIns = -1;
    if (idx >= 2) {
      const s = prev[idx - 2];
      if (s !== 0) {
        const xp = s - 1;
        if (xp < n) xDel = xp + 1;
      }
    }
    if (idx <= 2 * d - 2) {
      const s = prev[idx];
      if (s !== 0) {
        const xp = s - 1;
        if (xp - k <= m) xIns = xp;
      }
    }
    const isDel = xDel !== -1 && (xIns === -1 || xDel >= xIns);
    const xMove = isDel ? xDel : xIns;
    const yMove = xMove - k;
    const keeps = x - xMove;
    if (keeps > 0) segs.push({ kind: KEEP, count: keeps });
    segs.push({ kind: isDel ? DELETE : INSERT, count: 1 });
    if (isDel) { x = xMove - 1; y = yMove; k = k - 1; }
    else { x = xMove; y = yMove - 1; k = k + 1; }
  }
  // The opening snake, from (0, 0) to where depth 1 started.
  if (x > 0) segs.push({ kind: KEEP, count: x });
  // Reverse and merge neighbours of one kind.
  const runs = [];
  for (let i = segs.length - 1; i >= 0; i--) {
    const s = segs[i];
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === s.kind) last.count += s.count;
    else runs.push({ kind: s.kind, count: s.count });
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** make.fun's own patch of input.old into input.new (the header). */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('diff-speed: the input is { old, new }, two strings');
  }
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length;
  const m = b.length;

  // Intern every line to a small integer: the search then compares ints.
  const ids = new Map();
  let nextId = 0;
  const A = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const s = a[i];
    let id = ids.get(s);
    if (id === undefined) { id = nextId++; ids.set(s, id); }
    A[i] = id;
  }
  const B = new Int32Array(m);
  for (let i = 0; i < m; i++) {
    const s = b[i];
    let id = ids.get(s);
    if (id === undefined) { id = nextId++; ids.set(s, id); }
    B[i] = id;
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...editRuns(A.subarray(prefix, n - suffix), B.subarray(prefix, m - suffix), n - prefix - suffix, m - prefix - suffix));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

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
      for (; at < c.o; at++) out.push(written(KEEP, a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, a[at]));
  }
  return out.join('');
}
