// Reading files from the computer (any common text encoding and line ending) and saving
// documents back to the computer in a chosen encoding and line ending.
import { formatBytes, h } from './ui.js';
import { languageForFile } from './languages.js';

export const MARKDOWN_EXTS = ['md', 'markdown', 'mdown', 'mkd', 'mkdn'];
export const TEXT_EXTS = ['txt', 'text', 'log'];

export const ENCODINGS = [
  { id: 'utf-8', label: 'UTF-8' },
  { id: 'utf-8-bom', label: 'UTF-8 with BOM' },
  { id: 'utf-16le', label: 'UTF-16 LE' },
  { id: 'utf-16be', label: 'UTF-16 BE' },
  { id: 'windows-1252', label: 'Windows-1252 (ANSI)' },
  { id: 'iso-8859-1', label: 'ISO-8859-1 (Latin-1)' },
];

export const EOLS = [
  { id: 'lf', label: 'LF', long: 'LF (Linux, macOS)' },
  { id: 'crlf', label: 'CRLF', long: 'CRLF (Windows)' },
  { id: 'cr', label: 'CR', long: 'CR (classic Mac OS)' },
];

export function encodingLabel(id) {
  return ENCODINGS.find((e) => e.id === id)?.label || id;
}

export function eolLabel(id) {
  if (id === 'mixed') return 'Mixed';
  return EOLS.find((e) => e.id === id)?.label || 'LF';
}

export function extOf(name) {
  const match = /\.([^./\\]+)$/.exec(name || '');
  return match ? match[1].toLowerCase() : '';
}

/** Markdown and .txt files by extension; any other file is opened as code (if it is text). */
export function typeForName(name) {
  const ext = extOf(name);
  if (MARKDOWN_EXTS.includes(ext)) return 'markdown';
  if (TEXT_EXTS.includes(ext)) return 'text';
  return 'code';
}

export function stripExt(name) {
  return String(name || '').replace(/\.[^./\\]+$/, '');
}

/** The file an MD Editor export keeps tags, favorites and dates in (see exporter.js, importer.js). */
export const LIBRARY_MANIFEST = 'md-editor.json';

/** A name that is safe as a file or folder name on Windows, macOS and Linux (may be empty). */
export function safeName(name) {
  return String(name || '')
    .replace(/[\\/:*?"<>|\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 120);
}

/** A safe file name for downloads. */
export function fileNameFor(title, ext) {
  return `${safeName(title) || 'Untitled'}.${ext}`;
}

/** The download name for a document: code files keep their own name ("main.py"). */
export function downloadNameFor(doc) {
  if (doc.type === 'code') return safeName(doc.title) || 'untitled.txt';
  return fileNameFor(doc.title, doc.ext);
}

// ------------------------------------------------------------------ Reading

function guessUtf16(bytes) {
  // Mostly-ASCII UTF-16 text without a byte order mark has a zero in every other byte.
  const n = Math.min(bytes.length, 4000) & ~1;
  if (n < 4) return null;
  let evenZero = 0;
  let oddZero = 0;
  for (let i = 0; i < n; i += 2) {
    if (bytes[i] === 0) evenZero++;
    if (bytes[i + 1] === 0) oddZero++;
  }
  const pairs = n / 2;
  if (oddZero > pairs * 0.4 && evenZero < pairs * 0.05) return 'utf-16le';
  if (evenZero > pairs * 0.4 && oddZero < pairs * 0.05) return 'utf-16be';
  return null;
}

/** Decode bytes, recognising byte order marks, UTF-16, UTF-8 and Windows-1252. */
export function decodeBytes(bytes) {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'utf-8-bom' };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'utf-16le' };
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'utf-16be' };
  }
  const utf16 = guessUtf16(bytes);
  if (utf16) return { text: new TextDecoder(utf16).decode(bytes), encoding: utf16 };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8' };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'windows-1252' };
  }
}

/** ISO-8859-1 maps each byte to the same code point (browsers decode "iso-8859-1" as Windows-1252). */
function latin1(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return out;
}

/** Decode bytes as one of ENCODINGS, for reopening a file that was read in the wrong one. */
export function decodeAs(bytes, encoding) {
  switch (encoding) {
    case 'utf-8':
    case 'utf-8-bom':
      return new TextDecoder('utf-8').decode(bytes); // Leaves out a byte order mark.
    case 'utf-16le':
    case 'utf-16be':
      return new TextDecoder(encoding).decode(bytes);
    case 'iso-8859-1':
      return latin1(bytes);
    default:
      return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** A file from the computer read again in another encoding (see readLocalFile). */
export function rereadLocalFile(file, encoding) {
  const text = decodeAs(file.bytes, encoding);
  const { eol, mixed } = detectEol(text);
  return { ...file, content: toLf(text), eol, mixedEol: mixed, encoding };
}

/** The line ending a text mostly uses: lf, crlf, cr, or mixed when no kind is clearly ahead. */
export function detectEol(text) {
  let crlf = 0;
  let lf = 0;
  let cr = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 13) {
      if (text.charCodeAt(i + 1) === 10) {
        crlf++;
        i++;
      } else {
        cr++;
      }
    } else if (c === 10) {
      lf++;
    }
  }
  const kinds = [['lf', lf], ['crlf', crlf], ['cr', cr]].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  if (kinds.length === 0) return { eol: 'lf', mixed: false };
  return { eol: kinds[0][0], mixed: kinds.length > 1 };
}

export function toLf(text) {
  return text.replace(/\r\n?/g, '\n');
}

function looksBinary(text) {
  const sample = text.slice(0, 8000);
  let control = 0;
  for (let i = 0; i < sample.length; i++) {
    const c = sample.charCodeAt(i);
    if (c === 0) return true;
    if (c < 32 && c !== 9 && c !== 10 && c !== 13 && c !== 12) control++;
  }
  return sample.length > 0 && control / sample.length > 0.1;
}

/** Read a Markdown, text or code file from the computer. Throws an Error with a friendly message. */
export async function readLocalFile(file, maxBytes) {
  const type = typeForName(file.name);
  if (file.size > maxBytes) {
    throw new Error(`“${file.name}” is ${formatBytes(file.size)}; files can be up to ${formatBytes(maxBytes)}.`);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { text, encoding } = decodeBytes(bytes);
  if (looksBinary(text)) {
    throw new Error(`“${file.name}” isn’t a text file, so it can’t be opened here.`);
  }
  const { eol, mixed } = detectEol(text);
  return {
    name: file.name,
    // Code files are known by their full name; documents by their name without ".md".
    title: type === 'code' ? file.name : (stripExt(file.name) || file.name),
    type,
    ext: extOf(file.name),
    language: type === 'code' ? languageForFile(file.name) : null,
    content: toLf(text),
    eol,
    mixedEol: mixed,
    encoding,
    size: file.size,
    // Kept to read the file again in another encoding.
    bytes,
  };
}

// ------------------------------------------------------------------ Writing

// Windows-1252 bytes 0x80–0x9F as Unicode (undefined bytes are left out).
const CP1252_HIGH = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87,
  0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91,
  0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98,
  0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
};
const CP1252_PASSTHROUGH = new Set([0x81, 0x8d, 0x8f, 0x90, 0x9d]);

function singleByte(text, kind) {
  const out = new Uint8Array(text.length);
  let lost = 0;
  let j = 0;
  for (let i = 0; i < text.length; i++) {
    let c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) i++; // One character, two code units.
    let byte;
    if (c < 0x80 || (c >= 0xa0 && c <= 0xff)) byte = c;
    else if (kind === 'iso-8859-1' && c <= 0xff) byte = c;
    else if (kind === 'windows-1252' && CP1252_HIGH[c] !== undefined) byte = CP1252_HIGH[c];
    else if (kind === 'windows-1252' && CP1252_PASSTHROUGH.has(c)) byte = c;
    else {
      byte = 0x3f; // "?"
      lost++;
    }
    out[j++] = byte;
  }
  return { bytes: out.subarray(0, j), lost };
}

function utf16(text, littleEndian) {
  const out = new Uint8Array(2 + text.length * 2);
  out[0] = littleEndian ? 0xff : 0xfe;
  out[1] = littleEndian ? 0xfe : 0xff;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const hi = c >> 8;
    const lo = c & 0xff;
    out[2 + i * 2] = littleEndian ? lo : hi;
    out[3 + i * 2] = littleEndian ? hi : lo;
  }
  return out;
}

/** Encode text with the given encoding and line ending. `lost` counts characters that became "?". */
export function encodeText(text, encoding = 'utf-8', eol = 'lf') {
  let t = toLf(text);
  if (eol === 'crlf') t = t.replace(/\n/g, '\r\n');
  else if (eol === 'cr') t = t.replace(/\n/g, '\r');
  switch (encoding) {
    case 'utf-8-bom': {
      const body = new TextEncoder().encode(t);
      const out = new Uint8Array(body.length + 3);
      out.set([0xef, 0xbb, 0xbf]);
      out.set(body, 3);
      return { bytes: out, lost: 0 };
    }
    case 'utf-16le':
      return { bytes: utf16(t, true), lost: 0 };
    case 'utf-16be':
      return { bytes: utf16(t, false), lost: 0 };
    case 'windows-1252':
    case 'iso-8859-1':
      return singleByte(t, encoding);
    default:
      return { bytes: new TextEncoder().encode(t), lost: 0 };
  }
}

/** How many characters the encoding can't store (they would become "?"). */
export function countUnencodable(text, encoding) {
  if (encoding !== 'windows-1252' && encoding !== 'iso-8859-1') return 0;
  return singleByte(text, encoding).lost;
}

export function downloadBytes(bytes, filename, mime = 'application/octet-stream') {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const link = h('a', { href: url, download: filename, style: { display: 'none' } });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function mimeFor(type) {
  return type === 'markdown' ? 'text/markdown' : 'text/plain';
}

/** Save text as a file on the computer (UTF-8). */
export function downloadText(text, filename, mime = 'text/plain') {
  downloadBytes(new TextEncoder().encode(text), filename, `${mime};charset=utf-8`);
}
