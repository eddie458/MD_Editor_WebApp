// Reading and writing .zip files in the browser, for importing into the library and exporting
// it. Handles what zip tools write by default: stored or deflated entries, UTF-8 or old DOS
// (CP437) names, and ZIP64 sizes. The browser's own Compression/DecompressionStream does the
// (de)compressing, so no library is needed. Nothing here ever runs what is inside a file.

export class ZipError extends Error {}

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_END = 0x06054b50;
const SIG_END64 = 0x06064b50;
const SIG_END64_LOCATOR = 0x07064b50;
const MAX_ENTRIES = 100_000;
const MAX_DIRECTORY = 64 * 1024 * 1024;
const NO_INFLATE = 'This browser can’t unpack .zip files. Try a current version of Chrome, Edge, Firefox or Safari, or unzip it and import the folder.';

// ------------------------------------------------------------------ CRC-32

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// ------------------------------------------------------------------ Names

// Code page 437, the old DOS character set zip tools used for names before UTF-8 (bytes 128–255).
const CP437 = [
  'ÇüéâäàåçêëèïîìÄÅ', 'ÉæÆôöòûùÿÖÜ¢£¥₧ƒ', 'áíóúñÑªº¿⌐¬½¼¡«»', '░▒▓│┤╡╢╖╕╣║╗╝╜╛┐',
  '└┴┬├─┼╞╟╚╔╩╦╠═╬╧', '╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀', 'αßΓπΣσµτΦΘΩδ∞φε∩', `≡±≥≤⌠⌡÷≈°∙·√ⁿ²■${String.fromCharCode(0xa0)}`,
].join('');

export function decodeCp437(bytes) {
  let out = '';
  for (const b of bytes) out += b < 128 ? String.fromCharCode(b) : CP437[b - 128];
  return out;
}

function decodeName(bytes, utf8Flag) {
  if (utf8Flag) return new TextDecoder('utf-8').decode(bytes);
  // Many tools write UTF-8 without saying so; real CP437 names are rarely valid UTF-8.
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return decodeCp437(bytes);
  }
}

/**
 * A path inside a zip or a dropped folder as clean segments: "\" counts as "/", "." and empty
 * parts go, ".." steps up but never above the top, and drive letters are dropped.
 */
export function cleanPath(path) {
  const out = [];
  for (const part of String(path).replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      out.pop();
      continue;
    }
    if (!out.length && /^[a-zA-Z]:$/.test(part)) continue;
    out.push(part);
  }
  return out;
}

// ------------------------------------------------------------------ Reading

const u16 = (view, at) => view.getUint16(at, true);
const u32 = (view, at) => view.getUint32(at, true);
const u64 = (view, at) => view.getUint32(at, true) + view.getUint32(at + 4, true) * 0x100000000;

async function bytesOf(blob, from, to) {
  return new Uint8Array(await blob.slice(from, to).arrayBuffer());
}

function dosDate(date, time) {
  if (!date) return null;
  const d = new Date(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * The entries of a .zip (a File or Blob), read from its central directory without loading the
 * whole file. Each entry: { name, size, compressedSize, method, encrypted, directory, symlink,
 * modified, read(maxBytes) } where read() resolves with the file's bytes.
 */
export async function readZip(blob) {
  const size = blob.size;
  if (size < 22) throw new ZipError('This isn’t a .zip file, or it is damaged.');
  const tailStart = Math.max(0, size - 22 - 65535);
  const tail = await bytesOf(blob, tailStart, size);
  const tailView = new DataView(tail.buffer);
  let end = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tailView.getUint32(i, true) === SIG_END) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new ZipError('This isn’t a .zip file, or it is damaged.');

  let count = u16(tailView, end + 10);
  let dirSize = u32(tailView, end + 12);
  let dirOffset = u32(tailView, end + 16);
  if (count === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff) {
    // ZIP64: the real numbers are in another record, found through a locator just before.
    const locatorAt = tailStart + end - 20;
    if (locatorAt < 0) throw new ZipError('This .zip file is damaged.');
    const locator = new DataView((await bytesOf(blob, locatorAt, locatorAt + 20)).buffer);
    if (locator.getUint32(0, true) !== SIG_END64_LOCATOR) throw new ZipError('This .zip file is damaged.');
    const end64At = u64(locator, 8);
    const end64 = new DataView((await bytesOf(blob, end64At, end64At + 56)).buffer);
    if (end64.getUint32(0, true) !== SIG_END64) throw new ZipError('This .zip file is damaged.');
    count = u64(end64, 32);
    dirSize = u64(end64, 40);
    dirOffset = u64(end64, 48);
  }
  if (count > MAX_ENTRIES) throw new ZipError(`This .zip file holds more than ${MAX_ENTRIES.toLocaleString()} files.`);
  if (dirSize > MAX_DIRECTORY || dirOffset + dirSize > size) throw new ZipError('This .zip file is damaged.');

  const dir = await bytesOf(blob, dirOffset, dirOffset + dirSize);
  const view = new DataView(dir.buffer);
  const entries = [];
  let at = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > dir.length || u32(view, at) !== SIG_CENTRAL) throw new ZipError('This .zip file is damaged.');
    const madeBy = u16(view, at + 4);
    const flags = u16(view, at + 8);
    const method = u16(view, at + 10);
    const time = u16(view, at + 12);
    const date = u16(view, at + 14);
    const crc = u32(view, at + 16);
    let compressedSize = u32(view, at + 20);
    let fileSize = u32(view, at + 24);
    const nameLength = u16(view, at + 28);
    const extraLength = u16(view, at + 30);
    const commentLength = u16(view, at + 32);
    const attributes = u32(view, at + 38);
    let localOffset = u32(view, at + 42);
    const nameBytes = dir.subarray(at + 46, at + 46 + nameLength);
    let name = decodeName(nameBytes, (flags & 0x800) !== 0);
    let modified = dosDate(date, time);

    // Extra fields: ZIP64 sizes, a UTF-8 name (Info-ZIP), and the exact modification time.
    let x = at + 46 + nameLength;
    const extraEnd = x + extraLength;
    while (x + 4 <= extraEnd) {
      const id = u16(view, x);
      const length = u16(view, x + 2);
      const data = x + 4;
      if (id === 0x0001) {
        let p = data;
        if (fileSize === 0xffffffff) { fileSize = u64(view, p); p += 8; }
        if (compressedSize === 0xffffffff) { compressedSize = u64(view, p); p += 8; }
        if (localOffset === 0xffffffff) { localOffset = u64(view, p); p += 8; }
      } else if (id === 0x7075 && length > 5 && dir[data] === 1 && u32(view, data + 1) === crc32(nameBytes)) {
        name = new TextDecoder('utf-8').decode(dir.subarray(data + 5, data + length));
      } else if (id === 0x5455 && length >= 5 && (dir[data] & 1)) {
        modified = new Date(u32(view, data + 1) * 1000);
      }
      x = data + length;
    }
    at = extraEnd + commentLength;

    const entry = {
      name,
      size: fileSize,
      compressedSize,
      method,
      encrypted: (flags & 1) !== 0,
      directory: name.endsWith('/') || name.endsWith('\\'),
      // A Unix symbolic link: its "content" is the path it points to, so it is never imported.
      symlink: madeBy >> 8 === 3 && ((attributes >>> 16) & 0o170000) === 0o120000,
      modified,
      read: (maxBytes = Infinity) => readEntry(blob, { localOffset, compressedSize, fileSize, method, crc, encrypted: (flags & 1) !== 0, name }, maxBytes),
    };
    entries.push(entry);
  }
  return entries;
}

async function readEntry(blob, e, maxBytes) {
  if (e.encrypted) throw new ZipError(`“${e.name}” is protected with a password.`);
  if (e.method !== 0 && e.method !== 8) throw new ZipError(`“${e.name}” is compressed in a way the browser can’t unpack.`);
  if (e.fileSize > maxBytes) throw new ZipError(`“${e.name}” is too large.`);
  const header = new DataView((await bytesOf(blob, e.localOffset, e.localOffset + 30)).buffer);
  if (header.byteLength < 30 || header.getUint32(0, true) !== SIG_LOCAL) throw new ZipError('This .zip file is damaged.');
  const start = e.localOffset + 30 + u16(header, 26) + u16(header, 28);
  if (start + e.compressedSize > blob.size) throw new ZipError('This .zip file is damaged.');
  const raw = await bytesOf(blob, start, start + e.compressedSize);
  let bytes;
  if (e.method === 0) {
    if (raw.length !== e.fileSize) throw new ZipError('This .zip file is damaged.');
    bytes = raw;
  } else {
    bytes = await inflate(raw, e.fileSize);
  }
  if (crc32(bytes) !== e.crc) throw new ZipError(`“${e.name}” is damaged inside the .zip file.`);
  return bytes;
}

/** Unpack deflated bytes; stops as soon as there is more than the zip said there would be. */
async function inflate(data, expected) {
  let stream;
  try {
    stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  } catch {
    throw new ZipError(NO_INFLATE);
  }
  const reader = stream.getReader();
  const out = new Uint8Array(expected);
  let pos = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (pos + value.length > expected) {
        reader.cancel().catch(() => {});
        throw new ZipError('This .zip file is damaged.');
      }
      out.set(value, pos);
      pos += value.length;
    }
  } catch (err) {
    if (err instanceof ZipError) throw err;
    throw new ZipError('This .zip file is damaged.');
  }
  if (pos !== expected) throw new ZipError('This .zip file is damaged.');
  return out;
}

// ------------------------------------------------------------------ Writing

async function deflate(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null; // Then the file is stored as it is.
  }
}

function toDos(date) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) && date.getFullYear() >= 1980 ? date : new Date(1980, 0, 1);
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** Builds a .zip in memory: add() files, then blob(). Names are stored as UTF-8. */
export class ZipWriter {
  constructor() {
    this.parts = [];
    this.central = [];
    this.offset = 0;
    this.count = 0;
    this.encoder = new TextEncoder();
  }

  /** Add a file. `compress`: deflate it if that makes it smaller (not for pictures). */
  async add(path, bytes, { modified = new Date(), compress = true } = {}) {
    const name = this.encoder.encode(path);
    const crc = crc32(bytes);
    let data = bytes;
    let method = 0;
    if (compress && bytes.length > 64) {
      const packed = await deflate(bytes);
      if (packed && packed.length < bytes.length) {
        data = packed;
        method = 8;
      }
    }
    const { time, date } = toDos(modified);
    const seconds = Math.max(0, Math.floor((modified?.getTime?.() || 0) / 1000));
    // The exact time (UTC) as well as the DOS one, which has 2-second steps and no time zone.
    const extra = new Uint8Array(9);
    const ev = new DataView(extra.buffer);
    ev.setUint16(0, 0x5455, true);
    ev.setUint16(2, 5, true);
    extra[4] = 1;
    ev.setUint32(5, seconds, true);

    const local = new Uint8Array(30 + name.length + extra.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, SIG_LOCAL, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x800, true);
    lv.setUint16(8, method, true);
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, bytes.length, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, extra.length, true);
    local.set(name, 30);
    local.set(extra, 30 + name.length);

    const central = new Uint8Array(46 + name.length + extra.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, SIG_CENTRAL, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x800, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, bytes.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint16(30, extra.length, true);
    cv.setUint32(42, this.offset, true);
    central.set(name, 46);
    central.set(extra, 46 + name.length);

    if (this.offset + local.length + data.length > 0xffffffff || this.count >= 0xffff) {
      throw new ZipError('The library is too big for one .zip file.');
    }
    this.parts.push(local, data);
    this.central.push(central);
    this.offset += local.length + data.length;
    this.count++;
  }

  /** The finished .zip. */
  blob() {
    const dirSize = this.central.reduce((n, c) => n + c.length, 0);
    const end = new Uint8Array(22);
    const v = new DataView(end.buffer);
    v.setUint32(0, SIG_END, true);
    v.setUint16(8, this.count, true);
    v.setUint16(10, this.count, true);
    v.setUint32(12, dirSize, true);
    v.setUint32(16, this.offset, true);
    return new Blob([...this.parts, ...this.central, end], { type: 'application/zip' });
  }
}
