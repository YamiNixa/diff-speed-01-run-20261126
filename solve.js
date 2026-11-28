// Fast drop-in for makefun-diff 1.0.0: run({ old, new }) returns exactly the
// patch makefun-diff/1 prints for the two texts.
//
// How it works, in brief:
//  - Lines are cut after every "\n" (a trailing line with no newline is a line
//    too) and interned to small integer ids, so every later comparison is a
//    single integer compare. A bare last line lives in its own id space, so it
//    never compares equal to the same text followed by a newline.
//  - The shared prefix and suffix are trimmed first; the search only runs on
//    what is left between them.
//  - The edit script is Myers's greedy search, with make.fun's exact rules:
//    on each diagonal the path reaching furthest into the old text wins, a
//    deletion wins a tie, no move steps past either text's end, no diagonal is
//    pruned, and every run of equal lines is followed to its end. Furthest
//    x per (d, k) is kept in one flat triangular Int32Array (x + 1 stored, 0
//    meaning "no path here"), shared across calls so the big buffer is
//    allocated once, and the script is rebuilt by walking that table back.
//  - The patch is then printed from the runs: deletions before insertions in
//    each change run, 3 kept lines of context, runs at most 6 kept lines apart
//    sharing a hunk, and a "%" line after any line the text ends without a
//    newline.

const KEEP = 0;
const DEL = 1;
const INS = 2;

// Ids for bare last lines start here, far above any interned-line id, so a
// bare line can never collide with a newline-terminated line of the same text.
const BARE_BASE = 1 << 30;

// The Myers table, reused between calls: rows are packed triangularly, row d
// starting at d * (d + 1) / 2, holding d + 1 entries. It starts big enough
// for the edit distances this competition draws (a few thousand) and only
// grows if a case ever needs more.
let Fcap = 1 << 23;
let F = new Int32Array(Fcap);

/** Split a text into its lines (without their "\n") and intern them to ids. */
function internLines(text, map, bareMap, nextBare) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const bare = parts[last] !== '';
  const count = bare ? parts.length : parts.length - 1;
  const ids = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    if (i === count - 1 && bare) {
      let id = bareMap.get(parts[i]);
      if (id === undefined) {
        id = nextBare.value++;
        bareMap.set(parts[i], id);
      }
      ids[i] = id;
    } else {
      let id = map.get(parts[i]);
      if (id === undefined) {
        id = map.size;
        map.set(parts[i], id);
      }
      ids[i] = id;
    }
  }
  return { parts, bare, count, ids };
}

export function run(input) {
  if (
    input === null ||
    typeof input !== 'object' ||
    typeof input.old !== 'string' ||
    typeof input.new !== 'string'
  ) {
    throw new TypeError('the input is { old, new }, two strings');
  }
  const map = new Map();
  const bareMap = new Map();
  const nextBare = { value: BARE_BASE };
  const a = internLines(input.old, map, bareMap, nextBare);
  const b = internLines(input.new, map, bareMap, nextBare);
  const n = a.count;
  const m = b.count;
  const aIds = a.ids;
  const bIds = b.ids;

  // Shared prefix, then shared suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < n - prefix &&
    suffix < m - prefix &&
    aIds[n - 1 - suffix] === bIds[m - 1 - suffix]
  ) suffix++;

  const aLen = n - prefix - suffix;
  const bLen = m - prefix - suffix;
  // The trimmed slices, each with a sentinel past its end (-1 and -2 can never
  // match each other or a real id), so the snake loop needs no bounds checks.
  const A = new Int32Array(aLen + 1);
  A.set(aIds.subarray(prefix, prefix + aLen));
  A[aLen] = -1;
  const B = new Int32Array(bLen + 1);
  B.set(bIds.subarray(prefix, prefix + bLen));
  B[bLen] = -2;

  // Myers forward search. F holds x + 1 (lines of the old text consumed after
  // the snake) per (d, k); 0 means that diagonal holds no path at that d.
  let x = 0;
  let y = 0;
  while (A[x] === B[y]) {
    x++;
    y++;
  }
  F[0] = x + 1;
  let D = 0;
  let kEnd = 0;
  let done = x >= aLen && y >= bLen;
  for (let d = 1; !done; d++) {
    const base = (d * (d + 1)) >> 1;
    const need = base + d + 1;
    if (need > Fcap) {
      let nc = Fcap * 2;
      while (nc < need) nc *= 2;
      const NF = new Int32Array(nc);
      NF.set(F);
      F = NF;
      Fcap = nc;
    }
    const pb = ((d - 1) * d) >> 1;
    const bLim = bLen + 1;
    const dk = aLen - bLen;
    // k = -d: only an insertion can reach here.
    {
      const addS = F[pb];
      if (addS > 0 && addS + d <= bLim) {
        let xx = addS - 1;
        let yy = xx + d;
        while (A[xx] === B[yy]) {
          xx++;
          yy++;
        }
        F[base] = xx + 1;
        if (xx === aLen && -d === dk) {
          D = d;
          kEnd = -d;
          done = true;
        }
      } else {
        F[base] = 0;
      }
    }
    // Interior diagonals: both neighbours exist; the insertion's x is the
    // next diagonal's deletion neighbour, so carry it across.
    let carry = F[pb];
    for (let j = 1; !done && j < d; j++) {
      const k = 2 * j - d;
      const remS = carry;
      const addS = F[pb + j];
      carry = addS;
      // The deletion's x is remS, the insertion's is addS - 1; the larger
      // wins, the deletion on a tie (strict > for the insertion).
      let xx = -1;
      if (remS > 0 && remS <= aLen) xx = remS;
      if (addS > 0 && addS - k <= bLim) {
        const xi = addS - 1;
        if (xi > xx) xx = xi;
      }
      if (xx < 0) {
        F[base + j] = 0;
        continue;
      }
      let yy = xx - k;
      while (A[xx] === B[yy]) {
        xx++;
        yy++;
      }
      F[base + j] = xx + 1;
      if (xx === aLen && k === dk) {
        D = d;
        kEnd = k;
        done = true;
        break;
      }
    }
    // k = d: only a deletion can reach here.
    if (!done) {
      const remS = carry;
      if (remS > 0 && remS <= aLen) {
        let xx = remS;
        let yy = xx - d;
        while (A[xx] === B[yy]) {
          xx++;
          yy++;
        }
        F[base + d] = xx + 1;
        if (xx === aLen && d === dk) {
          D = d;
          kEnd = d;
          done = true;
        }
      } else {
        F[base + d] = 0;
      }
    }
  }

  // Walk the table back from (D, kEnd) to rebuild the runs, then reverse.
  const runs = [];
  const pushRun = (kind, count) => {
    const l = runs.length - 1;
    if (l >= 0 && runs[l][0] === kind) runs[l][1] += count;
    else runs.push([kind, count]);
  };
  const segs = [];
  let k = kEnd;
  for (let d = D; d >= 1; d--) {
    const base = (d * (d + 1)) >> 1;
    const pb = ((d - 1) * d) >> 1;
    const j = (k + d) >> 1;
    const remS = j > 0 ? F[pb + j - 1] : 0;
    const addS = j < d ? F[pb + j] : 0;
    const canDel = remS > 0 && remS <= aLen;
    const canIns = addS > 0 && addS - k <= bLen + 1;
    const del = canDel && (!canIns || remS >= addS - 1);
    const x0 = del ? remS : addS - 1;
    const snake = F[base + j] - 1 - x0;
    if (snake > 0) segs.push([KEEP, snake]);
    segs.push([del ? DEL : INS, 1]);
    k = del ? k - 1 : k + 1;
  }
  const k0 = F[0] - 1;
  if (k0 > 0) segs.push([KEEP, k0]);
  segs.reverse();
  if (prefix > 0) pushRun(KEEP, prefix);
  for (const s of segs) pushRun(s[0], s[1]);
  if (suffix > 0) pushRun(KEEP, suffix);

  // Change runs: consecutive deletions/insertions at one old/new position.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let ri = 0; ri < runs.length; ri++) {
    const kind = runs[ri][0];
    const count = runs[ri][1];
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (!c || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DEL) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // Hunks: runs at most 6 kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 6) h.push(c);
    else hunks.push([c]);
  }

  const out = [
    `makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`,
  ];
  const aLastIdx = n - 1;
  const bLastIdx = m - 1;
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
      for (; at < c.o; at++) {
        out.push('=', a.parts[at], at === aLastIdx && a.bare ? '\n%\n' : '\n');
      }
      for (let i = 0; i < c.dels; i++) {
        const idx = c.o + i;
        out.push('-', a.parts[idx], idx === aLastIdx && a.bare ? '\n%\n' : '\n');
      }
      for (let i = 0; i < c.ins; i++) {
        const idx = c.p + i;
        out.push('+', b.parts[idx], idx === bLastIdx && b.bare ? '\n%\n' : '\n');
      }
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) {
      out.push('=', a.parts[at], at === aLastIdx && a.bare ? '\n%\n' : '\n');
    }
  }
  return out.join('');
}
