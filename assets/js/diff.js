// What changed between two texts, line by line, and word by word inside a changed line.
// Myers' O(ND) algorithm in linear space (the "middle snake"), after trimming what the texts
// share at the start and end. Very different, very large texts stop after a time budget and
// fall back to "these lines removed, those added", which is still correct, just coarser.

const TIME_BUDGET_MS = 1500;

/**
 * Compare two texts line by line. Returns blocks in order:
 *   { type: 'same', a: [from, to), b: [from, to) }      lines found in both texts
 *   { type: 'change', a: [from, to), b: [from, to) }    lines removed from a and/or added in b
 * plus the split lines of both texts. With ignoreWhitespace, lines that differ only in
 * spaces count as the same (and are shown from b).
 */
export function diffLines(aText, bText, { ignoreWhitespace = false } = {}) {
  const aLines = splitLines(aText);
  const bLines = splitLines(bText);
  const ids = new Map();
  const key = ignoreWhitespace ? (line) => line.trim().replace(/\s+/g, ' ') : (line) => line;
  const toIds = (lines) => {
    const out = new Int32Array(lines.length);
    lines.forEach((line, i) => {
      const k = key(line);
      let id = ids.get(k);
      if (id === undefined) {
        id = ids.size;
        ids.set(k, id);
      }
      out[i] = id;
    });
    return out;
  };
  const aIds = toIds(aLines);
  const bIds = toIds(bLines);
  // Nothing in common at all: no need to search.
  const inA = new Set(aIds);
  if (aLines.length && bLines.length && !bIds.some((id) => inA.has(id))) {
    return { blocks: [{ type: 'change', a: [0, aLines.length], b: [0, bLines.length] }], aLines, bLines };
  }
  return { blocks: toBlocks(diffSequences(aIds, bIds)), aLines, bLines };
}

/** Lines of a text. A final line break does not start another (empty) line. */
export function splitLines(text) {
  const t = String(text ?? '');
  if (t === '') return [];
  const lines = t.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Counts for a summary: changed places, lines added, lines removed. */
export function diffStats(blocks) {
  let changes = 0;
  let added = 0;
  let removed = 0;
  for (const block of blocks) {
    if (block.type !== 'change') continue;
    changes++;
    removed += block.a[1] - block.a[0];
    added += block.b[1] - block.b[0];
  }
  return { changes, added, removed };
}

// Words, runs of spaces, and single other characters.
const TOKEN = /[\p{L}\p{N}_]+|\s+|[^\s\p{L}\p{N}_]/gu;

/**
 * Word-level differences between an old and a new line: { a: [[from, to]...], b: [...] }
 * character ranges to mark in each. Null when the lines have too little in common for
 * marks to help (then the whole lines are shown as removed and added).
 */
export function diffWords(oldLine, newLine) {
  if (oldLine === newLine) return { a: [], b: [] };
  if (oldLine.length + newLine.length > 20000) return null;
  const aTokens = oldLine.match(TOKEN) || [];
  const bTokens = newLine.match(TOKEN) || [];
  const ids = new Map();
  const toIds = (tokens) => Int32Array.from(tokens, (t) => {
    let id = ids.get(t);
    if (id === undefined) {
      id = ids.size;
      ids.set(t, id);
    }
    return id;
  });
  const ops = diffSequences(toIds(aTokens), toIds(bTokens), 200);
  const aStarts = offsets(aTokens);
  const bStarts = offsets(bTokens);
  const a = [];
  const b = [];
  let same = 0;
  for (const op of ops) {
    if (op.type === 'same') {
      same += aStarts[op.a[1]] - aStarts[op.a[0]];
      continue;
    }
    if (op.a[1] > op.a[0]) addRange(a, aStarts[op.a[0]], aStarts[op.a[1]]);
    if (op.b[1] > op.b[0]) addRange(b, bStarts[op.b[0]], bStarts[op.b[1]]);
  }
  // Mostly rewritten: marking nearly every word only makes the line harder to read.
  const longer = Math.max(oldLine.length, newLine.length);
  if (longer > 0 && same / longer < 0.4) return null;
  return { a, b };
}

function offsets(tokens) {
  const starts = new Array(tokens.length + 1);
  let pos = 0;
  for (let i = 0; i < tokens.length; i++) {
    starts[i] = pos;
    pos += tokens[i].length;
  }
  starts[tokens.length] = pos;
  return starts;
}

function addRange(list, from, to) {
  const last = list[list.length - 1];
  if (last && last[1] === from) last[1] = to;
  else list.push([from, to]);
}

// ------------------------------------------------------------------ Myers

/**
 * Edit script between two integer sequences, as runs:
 * { type: 'same' | 'removed' | 'added', a: [from, to), b: [from, to) }.
 */
function diffSequences(a, b, budgetMs = TIME_BUDGET_MS) {
  const out = [];
  const deadline = performance.now() + budgetMs;
  diffRange(a, 0, a.length, b, 0, b.length, out, deadline);
  return out;
}

function push(out, type, aFrom, aTo, bFrom, bTo) {
  if (aFrom === aTo && bFrom === bTo) return;
  const last = out[out.length - 1];
  if (last && last.type === type && last.a[1] === aFrom && last.b[1] === bFrom) {
    last.a[1] = aTo;
    last.b[1] = bTo;
    return;
  }
  out.push({ type, a: [aFrom, aTo], b: [bFrom, bTo] });
}

function diffRange(a, aLo, aHi, b, bLo, bHi, out, deadline) {
  let start = 0;
  while (aLo + start < aHi && bLo + start < bHi && a[aLo + start] === b[bLo + start]) start++;
  push(out, 'same', aLo, aLo + start, bLo, bLo + start);
  aLo += start;
  bLo += start;
  let end = 0;
  while (aHi - end > aLo && bHi - end > bLo && a[aHi - 1 - end] === b[bHi - 1 - end]) end++;
  const aEnd = aHi - end;
  const bEnd = bHi - end;

  if (aLo === aEnd) {
    push(out, 'added', aLo, aLo, bLo, bEnd);
  } else if (bLo === bEnd) {
    push(out, 'removed', aLo, aEnd, bLo, bLo);
  } else {
    const split = middleSnake(a, aLo, aEnd, b, bLo, bEnd, deadline);
    if (split) {
      diffRange(a, aLo, split[0], b, bLo, split[1], out, deadline);
      diffRange(a, split[0], aEnd, b, split[1], bEnd, out, deadline);
    } else {
      push(out, 'removed', aLo, aEnd, bLo, bLo);
      push(out, 'added', aEnd, aEnd, bLo, bEnd);
    }
  }
  push(out, 'same', aEnd, aHi, bEnd, bHi);
}

/**
 * Where an optimal edit script crosses the middle (Myers 1986, section 4b), searching from
 * both ends at once. Returns [x, y] to split at, or null when out of time (or nothing matches).
 */
function middleSnake(a, aLo, aHi, b, bLo, bHi, deadline) {
  const n = aHi - aLo;
  const m = bHi - bLo;
  const max = Math.ceil((n + m) / 2);
  const offset = max;
  const size = 2 * max + 2;
  const v1 = new Int32Array(size).fill(-1);
  const v2 = new Int32Array(size).fill(-1);
  v1[offset + 1] = 0;
  v2[offset + 1] = 0;
  const delta = n - m;
  const front = delta % 2 !== 0; // Which search can meet the other first.
  let k1start = 0;
  let k1end = 0;
  let k2start = 0;
  let k2end = 0;
  for (let d = 0; d < max; d++) {
    if ((d & 15) === 0 && performance.now() > deadline) return null;
    for (let k1 = -d + k1start; k1 <= d - k1end; k1 += 2) {
      const i1 = offset + k1;
      let x1 = k1 === -d || (k1 !== d && v1[i1 - 1] < v1[i1 + 1]) ? v1[i1 + 1] : v1[i1 - 1] + 1;
      let y1 = x1 - k1;
      while (x1 < n && y1 < m && a[aLo + x1] === b[bLo + y1]) {
        x1++;
        y1++;
      }
      v1[i1] = x1;
      if (x1 > n) k1end += 2;
      else if (y1 > m) k1start += 2;
      else if (front) {
        const i2 = offset + delta - k1;
        if (i2 >= 0 && i2 < size && v2[i2] !== -1 && x1 >= n - v2[i2]) return [aLo + x1, bLo + y1];
      }
    }
    for (let k2 = -d + k2start; k2 <= d - k2end; k2 += 2) {
      const i2 = offset + k2;
      let x2 = k2 === -d || (k2 !== d && v2[i2 - 1] < v2[i2 + 1]) ? v2[i2 + 1] : v2[i2 - 1] + 1;
      let y2 = x2 - k2;
      while (x2 < n && y2 < m && a[aLo + n - x2 - 1] === b[bLo + m - y2 - 1]) {
        x2++;
        y2++;
      }
      v2[i2] = x2;
      if (x2 > n) k2end += 2;
      else if (y2 > m) k2start += 2;
      else if (!front) {
        const i1 = offset + delta - k2;
        if (i1 >= 0 && i1 < size && v1[i1] !== -1) {
          const x1 = v1[i1];
          const y1 = offset + x1 - i1;
          if (x1 >= n - x2) return [aLo + x1, bLo + y1];
        }
      }
    }
  }
  return null;
}

/** Runs into blocks: neighbouring removed and added runs become one change. */
function toBlocks(ops) {
  const blocks = [];
  for (const op of ops) {
    const last = blocks[blocks.length - 1];
    if (op.type === 'same') {
      blocks.push({ type: 'same', a: [...op.a], b: [...op.b] });
    } else if (last && last.type === 'change') {
      last.a[1] = op.a[1];
      last.b[1] = op.b[1];
    } else {
      blocks.push({ type: 'change', a: [...op.a], b: [...op.b] });
    }
  }
  return blocks;
}
