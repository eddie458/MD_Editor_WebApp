// The pictures and files a Markdown document links to: ![alt](path), [text](path), reference
// definitions ([id]: path) and <img src="path">, outside code blocks and `code`. Used to bring
// a folder's pictures along when it is imported, or when a file from it is saved to the library.

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const INLINE = /\]\(\s*(<[^<>\n]*>|(?:[^\s()\\]|\\.|\((?:[^\s()\\]|\\.)*\))+)/g;
const REFERENCE = /^ {0,3}\[(?:[^\]\\]|\\.)+\]:[ \t]*(<[^<>\n]*>|\S+)/;
const IMG_TAG = /<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;

/** Inline code spans become spaces, so links inside them are not found (positions stay the same). */
function maskCode(line) {
  if (!line.includes('`')) return line;
  return line.replace(/(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g, (m) => ' '.repeat(m.length));
}

function decodeTarget(raw) {
  const inner = raw.startsWith('<') && raw.endsWith('>') ? raw.slice(1, -1) : raw;
  return inner.replace(/\\([!-/:-@[-`{-~])/g, '$1').replace(/&amp;/g, '&');
}

/**
 * Every link target in the text, in order: { start, end, url }. start and end are positions in
 * `markdown` (the whole target, with any <angle brackets>); url is the target as written, with
 * Markdown's escapes undone.
 */
export function linkTargets(markdown) {
  const found = [];
  let fence = null;
  let offset = 0;
  for (const line of String(markdown).split('\n')) {
    const lineStart = offset;
    offset += line.length + 1;
    const open = FENCE.exec(line);
    if (fence) {
      if (open && open[1][0] === fence.char && open[1].length >= fence.length && !line.slice(open[0].length).trim()) fence = null;
      continue;
    }
    if (open && !(open[1][0] === '`' && line.slice(open[0].length).includes('`'))) {
      fence = { char: open[1][0], length: open[1].length };
      continue;
    }
    const text = maskCode(line);
    const add = (start, raw) => found.push({ start: lineStart + start, end: lineStart + start + raw.length, url: decodeTarget(raw) });

    const ref = REFERENCE.exec(text);
    if (ref) add(ref[0].length - ref[1].length, ref[1]);
    for (const m of text.matchAll(INLINE)) add(m.index + m[0].length - m[1].length, m[1]);
    for (const m of text.matchAll(IMG_TAG)) {
      const quoted = m[1] ?? m[2];
      const value = quoted ?? m[3];
      const end = m.index + m[0].length - (quoted !== undefined ? 1 : 0);
      found.push({ start: lineStart + end - value.length, end: lineStart + end, url: value.replace(/&amp;/g, '&') });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

/** The text with link targets replaced: `replace(url)` gives the new target, or null to keep it. */
export function rewriteTargets(markdown, replace) {
  const parts = [];
  let at = 0;
  for (const target of linkTargets(markdown)) {
    if (target.start < at) continue;
    const next = replace(target.url);
    if (next == null || next === target.url) continue;
    parts.push(markdown.slice(at, target.start), next);
    at = target.end;
  }
  if (!parts.length) return markdown;
  parts.push(markdown.slice(at));
  return parts.join('');
}

/**
 * The file a link points to, as path segments, from the folder `dir` (segments) the document is
 * in. "/x.png" starts at the top of the folder or .zip. Web links, in-page links and paths that
 * go above the top give null.
 */
export function resolveTarget(dir, url) {
  if (!url || /^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('//') || url.startsWith('#')) return null;
  let path = url.replace(/[?#].*$/, '');
  try {
    path = decodeURIComponent(path);
  } catch {
    // Use it as it is.
  }
  const parts = path.startsWith('/') || path.startsWith('\\') ? [] : [...dir];
  for (const part of path.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return null;
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return parts.length ? parts : null;
}

/** Files by path (segments). A path in another case is found too, as on Windows and macOS. */
export class PathIndex {
  constructor() {
    this.exact = new Map();
    this.folded = new Map();
  }

  get size() {
    return this.exact.size;
  }

  add(parts, value) {
    const key = parts.join('/');
    this.exact.set(key, value);
    const folded = key.toLowerCase();
    if (!this.folded.has(folded)) this.folded.set(folded, value);
  }

  get(parts) {
    if (!parts) return null;
    const key = parts.join('/');
    return this.exact.get(key) ?? this.folded.get(key.toLowerCase()) ?? null;
  }

  values() {
    return this.exact.values();
  }
}
