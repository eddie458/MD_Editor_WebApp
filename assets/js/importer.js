// Importing a folder or .zip into the library, keeping its folders. Markdown, text and code
// files become documents; the pictures their Markdown shows are uploaded with them, and the
// links then point at the uploaded copies. Files whose text is already in the library are left
// out unless asked. The same files can also just be opened, pictures and all, without importing.
// Nothing in a folder or .zip is ever run, and nothing is written anywhere but the library.
import { api } from './api.js';
import { emit, folderById, folderPath, refreshLibrary, signedIn, state } from './state.js';
import { errorToast, formatBytes, formatNumber, h, openDialog, progressDialog, toast } from './ui.js';
import { icon } from './icons.js';
import { LIBRARY_MANIFEST, MARKDOWN_EXTS, TEXT_EXTS, extOf, readLocalFile, stripExt } from './files.js';
import { languageForFile } from './languages.js';
import { uploadImage } from './images.js';
import { chooseFolder } from './dialogs.js';
import { navigate } from './routes.js';
import { cleanPath, readZip } from './zip.js';
import { PathIndex, linkTargets, resolveTarget, rewriteTargets } from './mdlinks.js';

const PICTURE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
// Pictures the library can't keep: only PNG, JPEG, GIF and WebP can be uploaded.
const OTHER_PICTURES = ['svg', 'bmp', 'tif', 'tiff', 'heic', 'heif', 'avif', 'ico', 'psd'];
// Plain text formats the code editor has no language for, imported as code files all the same.
const PLAIN_CODE = ['csv', 'tsv', 'ini', 'cfg', 'conf', 'rst', 'adoc', 'asciidoc', 'org', 'tex', 'bib'];
const SKIP_FOLDERS = new Set(['__macosx', 'node_modules', '__pycache__']);
const SKIP_FILES = new Set(['thumbs.db', 'desktop.ini', 'icon\r']);
const MAX_FILES = 100_000;
const MAX_DOCS = 5000;
const MAX_TOTAL = 1024 * 1024 * 1024;
const PICTURE_MAX = 50 * 1024 * 1024;
const MANIFEST_MAX = 8 * 1024 * 1024;
const OPEN_MAX = 20;
const FIND_BATCH = 500;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

const pathOf = (parts) => parts.join('/');
const plural = (n, one, many) => `${formatNumber(n)} ${n === 1 ? one : many}`;

function listText(items) {
  if (items.length < 2) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** A folder name the server accepts: no control characters, one space at a time, 100 at most. */
function cleanFolderName(name) {
  const clean = [...String(name)].filter((c) => c.charCodeAt(0) > 31 && c.charCodeAt(0) !== 127).join('')
    .replace(/\s+/g, ' ')
    .trim();
  return [...clean].slice(0, 100).join('').trim() || 'Folder';
}

/** Why a file failed, for a list that already shows its path ("“a.md” is too large." → "It is too large."). */
function reasonOf(err) {
  return String(err?.message || err).replace(/^“[^”]*” /, 'It ');
}

/** A file's date for the server; zip tools write 1 January 1980 when a file has none. */
function isoTime(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime()) || date.getTime() < Date.UTC(1980, 0, 3)) return undefined;
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function isHidden(parts) {
  const base = parts[parts.length - 1].toLowerCase();
  return SKIP_FILES.has(base) || parts.some((part) => part.startsWith('.') || SKIP_FOLDERS.has(part.toLowerCase()));
}

/** What a file is by its name: markdown, text, code, picture, other-picture, or null. */
function kindOf(name) {
  const ext = extOf(name);
  if (MARKDOWN_EXTS.includes(ext)) return 'markdown';
  if (TEXT_EXTS.includes(ext)) return 'text';
  if (PICTURE_TYPES[ext]) return 'picture';
  if (OTHER_PICTURES.includes(ext)) return 'other-picture';
  if (languageForFile(name) || PLAIN_CODE.includes(ext)) return 'code';
  return null;
}

// ------------------------------------------------------------------ Where the files come from

// Each file is { parts (its path as segments), size, modified (a Date or null), read(maxBytes) }.

function fileItem(file, parts) {
  return {
    parts,
    size: file.size,
    modified: file.lastModified ? new Date(file.lastModified) : null,
    read: async () => new Uint8Array(await file.arrayBuffer()),
  };
}

async function zipItems(file, prefix = []) {
  const items = [];
  for (const entry of await readZip(file)) {
    const parts = cleanPath(entry.name);
    if (entry.directory || !parts.length) continue;
    items.push({
      parts: [...prefix, ...parts],
      size: entry.size,
      modified: entry.modified,
      read: (max) => entry.read(max),
      encrypted: entry.encrypted,
      symlink: entry.symlink,
    });
  }
  return items;
}

/** Files chosen with the browser's folder picker. */
function folderSource(files) {
  if (files.length > MAX_FILES) throw new Error(`This folder holds more than ${formatNumber(MAX_FILES)} files. Import the folders in it one at a time.`);
  return { kind: 'folder', name: '', items: files.map((file) => fileItem(file, cleanPath(file.webkitRelativePath || file.name))) };
}

async function zipSource(file) {
  return { kind: 'zip', name: stripExt(file.name), items: await zipItems(file) };
}

const entryFile = (entry) => new Promise((resolve, reject) => entry.file(resolve, reject));
const readEntries = (reader) => new Promise((resolve, reject) => reader.readEntries(resolve, reject));

/**
 * What was dropped: folders (read all the way down, without hidden ones such as .git),
 * files and .zip files. `entries` come from webkitGetAsEntry() during the drop; without them
 * (an older browser) only the dropped files themselves are used.
 */
async function dropSource(entries, files) {
  if (entries.length === 1 && entries[0].isFile && /\.zip$/i.test(entries[0].name)) {
    return zipSource(await entryFile(entries[0]));
  }
  const items = [];
  let hidden = 0;
  const addFile = async (file, parts) => {
    if (parts.length === 1 && /\.zip$/i.test(file.name)) items.push(...await zipItems(file, [stripExt(file.name)]));
    else items.push(fileItem(file, parts));
  };
  const walk = async (entry) => {
    if (items.length > MAX_FILES) throw new Error(`There are more than ${formatNumber(MAX_FILES)} files here. Import the folders one at a time.`);
    if (entry.isDirectory) {
      if (entry.name.startsWith('.') || SKIP_FOLDERS.has(entry.name.toLowerCase())) {
        hidden++;
        return;
      }
      const reader = entry.createReader();
      for (let batch = await readEntries(reader); batch.length; batch = await readEntries(reader)) {
        for (const child of batch) await walk(child);
      }
    } else if (entry.isFile) {
      await addFile(await entryFile(entry), cleanPath(entry.fullPath));
    }
  };
  if (entries.length) {
    for (const entry of entries) await walk(entry);
  } else {
    for (const file of files) await addFile(file, [file.name]);
  }
  const single = entries.length === 1 && entries[0].isDirectory;
  return { kind: single ? 'folder' : 'drop', name: single ? entries[0].name : 'Imported files', items, hidden };
}

// ------------------------------------------------------------------ What will be imported

function cleanMeta(doc) {
  const str = (v) => (typeof v === 'string' ? v : null);
  // The pictures the export pointed this document's links at (see pictureFilter()).
  const pictures = new PathIndex();
  for (const path of Array.isArray(doc.pictures) ? doc.pictures : []) {
    if (typeof path === 'string') pictures.add(cleanPath(path), true);
  }
  return {
    pictures,
    title: str(doc.title)?.slice(0, 200) || null,
    title_auto: doc.title_auto === true,
    tags: Array.isArray(doc.tags) ? doc.tags.filter((t) => typeof t === 'string').slice(0, 100) : null,
    favorite: doc.favorite === true,
    locked: doc.locked === true,
    language: str(doc.language),
    created_at: ISO_TIME.test(str(doc.created_at) || '') ? doc.created_at : null,
    updated_at: ISO_TIME.test(str(doc.updated_at) || '') ? doc.updated_at : null,
    font: doc.font && typeof doc.font === 'object' && !Array.isArray(doc.font) ? doc.font : null,
  };
}

/** The md-editor.json of an MD Editor export, or null when it isn't one. */
async function readManifest(item) {
  try {
    const data = JSON.parse(new TextDecoder().decode(await item.read(MANIFEST_MAX)));
    if (data?.app !== 'MD Editor' || data.format !== 1) return null;
    const docs = new PathIndex();
    for (const doc of Array.isArray(data.documents) ? data.documents : []) {
      if (doc && typeof doc.path === 'string') docs.add(cleanPath(doc.path), cleanMeta(doc));
    }
    const media = new PathIndex();
    const pictures = data.media && typeof data.media === 'object' ? data.media : {};
    for (const [path, name] of Object.entries(pictures)) {
      if (typeof name === 'string' && /^[a-f0-9]{32}\.(png|jpg|gif|webp)$/.test(name)) media.add(cleanPath(path), name);
    }
    const folders = (Array.isArray(data.folders) ? data.folders : [])
      .filter((f) => typeof f === 'string')
      .map((f) => cleanPath(f))
      .filter((parts) => parts.length);
    return { docs, media, folders };
  } catch {
    return null; // Then it is imported as an ordinary folder.
  }
}

async function makePlan(source) {
  let items = source.items.filter((item) => item.parts.length);
  let name = source.name;
  // Everything in one folder at the top (a zipped folder): that folder is what is imported.
  const top = items[0]?.parts[0];
  if (top && items.every((item) => item.parts.length > 1 && item.parts[0] === top)) {
    items = items.map((item) => ({ ...item, parts: item.parts.slice(1) }));
    name = top;
  }
  const plan = {
    kind: source.kind,
    name: cleanFolderName(name || 'Imported files'),
    docs: [],
    counts: { markdown: 0, text: 0, code: 0 },
    pictures: new PathIndex(),
    otherPictures: new PathIndex(),
    skipped: [],
    hidden: source.hidden || 0,
    folders: new Set(),
    totalBytes: 0,
    manifest: null,
  };
  const manifestItem = items.find((item) => item.parts.length === 1 && item.parts[0].toLowerCase() === LIBRARY_MANIFEST);
  if (manifestItem) plan.manifest = await readManifest(manifestItem);

  for (const item of items) {
    if (item === manifestItem && plan.manifest) continue;
    const path = pathOf(item.parts);
    if (isHidden(item.parts)) {
      plan.hidden++;
      continue;
    }
    const skip = (reason) => plan.skipped.push({ path, reason });
    if (item.symlink) {
      skip('It is a link to another file.');
      continue;
    }
    if (item.encrypted) {
      skip('It is protected with a password.');
      continue;
    }
    const kind = kindOf(item.parts[item.parts.length - 1]);
    if (kind === 'picture') {
      plan.pictures.add(item.parts, { ...item, path, mime: PICTURE_TYPES[extOf(path)] });
    } else if (kind === 'other-picture') {
      plan.otherPictures.add(item.parts, { path });
    } else if (!kind) {
      skip('Only Markdown, text and code files can be imported.');
    } else if (item.size > state.limits.document) {
      skip(`It is ${formatBytes(item.size)}; documents can be up to ${formatBytes(state.limits.document)}.`);
    } else {
      plan.docs.push({ ...item, path, type: kind });
      plan.counts[kind]++;
      plan.totalBytes += item.size;
    }
  }
  plan.docs.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' }));
  for (const doc of plan.docs) {
    for (let i = 1; i < doc.parts.length; i++) plan.folders.add(pathOf(doc.parts.slice(0, i)).toLowerCase());
  }
  return plan;
}

/** Read a document from the folder or .zip like a file from the computer (see files.js). */
async function readDoc(doc) {
  const limit = state.limits.document;
  const bytes = await doc.read(limit);
  const file = new File([bytes], doc.parts[doc.parts.length - 1], { lastModified: doc.modified?.getTime?.() || Date.now() });
  return readLocalFile(file, limit);
}

// ------------------------------------------------------------------ Pictures

async function sha256(bytes) {
  if (!globalThis.crypto?.subtle) return null; // Only on https (and localhost).
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * What the pictures of one import (or one saved file) share, so each picture is read and
 * uploaded once: stored maps a picture to { media } or { error: { path, reason } }.
 */
function pictureContext(index, others = null, manifest = null) {
  return { index, others, manifest, stored: new Map(), otherSeen: new Map() };
}

/**
 * Which pictures a document's links may show, or null for all of them. In an MD Editor export,
 * a picture the export wrote belongs to the documents whose links it pointed at: another
 * document's link that happens to lead to it (one that led nowhere in the library) stays as it
 * was. Pictures put in the folder since then can be shown by any document, as in any folder.
 */
function pictureFilter(manifest, docParts) {
  const meta = manifest?.docs.get(docParts);
  if (!meta) return null;
  return (pic) => !manifest.media.get(pic.parts) || !!meta.pictures.get(pic.parts);
}

function pictureFailed(ctx, pic, reason) {
  ctx.stored.set(pic, { error: { path: pic.path, reason } });
}

/** Upload pictures, or find them on the server when they are there already. */
async function storePictures(pictures, ctx) {
  const ready = [];
  for (const pic of pictures) {
    try {
      if (pic.size > PICTURE_MAX) throw new Error(`It is ${formatBytes(pic.size)}; pictures can be up to ${formatBytes(PICTURE_MAX)}.`);
      const bytes = await pic.read(PICTURE_MAX);
      ready.push({ pic, bytes, hash: await sha256(bytes) });
    } catch (err) {
      pictureFailed(ctx, pic, reasonOf(err));
    }
  }
  const ask = ready.filter((r) => r.hash);
  for (let i = 0; i < ask.length; i += FIND_BATCH) {
    const batch = ask.slice(i, i + FIND_BATCH);
    try {
      const res = await api.post('media.find', {
        items: batch.map((r) => ({ hash: r.hash, size: r.bytes.length, name: ctx.manifest?.media.get(r.pic.parts) ?? undefined })),
      });
      res.media.forEach((media, j) => {
        if (media) ctx.stored.set(batch[j].pic, { media });
      });
    } catch (err) {
      if (err.status === 401 || err.status === 0) throw err;
      // Then they are uploaded; the server still keeps one copy of each picture.
    }
  }
  for (const r of ready) {
    if (ctx.stored.has(r.pic)) continue;
    try {
      const file = new File([r.bytes], r.pic.parts[r.pic.parts.length - 1], { type: r.pic.mime });
      ctx.stored.set(r.pic, { media: await uploadImage(file, null, { quiet: true }) });
    } catch (err) {
      if (err.status === 401 || err.status === 0) throw err;
      pictureFailed(ctx, r.pic, reasonOf(err));
    }
  }
}

/**
 * The pictures a Markdown document (at docParts) shows from its folder go to the server, and
 * its links to them point at the uploaded copies. Resolves with { content, media, problems }:
 * the names of the pictures it now shows, and the pictures of it that couldn't be added.
 */
async function bringPictures(content, docParts, ctx) {
  const dir = docParts.slice(0, -1);
  const allow = pictureFilter(ctx.manifest, docParts);
  const lookup = (url) => {
    const pic = ctx.index.get(resolveTarget(dir, url));
    return pic && (!allow || allow(pic)) ? pic : null;
  };
  const fresh = [];
  const problems = new Set();
  for (const { url } of linkTargets(content)) {
    const pic = lookup(url);
    if (pic) {
      if (!ctx.stored.has(pic) && !fresh.includes(pic)) fresh.push(pic);
      continue;
    }
    const other = ctx.others?.get(resolveTarget(dir, url));
    if (other) {
      if (!ctx.otherSeen.has(other)) {
        ctx.otherSeen.set(other, { path: other.path, reason: `${extOf(other.path).toUpperCase()} pictures can’t be added (only PNG, JPEG, GIF and WebP), so the link to it was left as it was.` });
      }
      problems.add(ctx.otherSeen.get(other));
    }
  }
  if (fresh.length) await storePictures(fresh, ctx);
  const media = new Set();
  const out = rewriteTargets(content, (url) => {
    const stored = ctx.stored.get(lookup(url));
    if (stored?.error) problems.add(stored.error);
    if (!stored?.media) return null;
    media.add(stored.media.name);
    return stored.media.url;
  });
  return { content: out, media: [...media], problems: [...problems] };
}

/**
 * Pictures beside documents opened from a folder or .zip without importing them. The Read and
 * Edit views show them (as blob: URLs), and saving a document to the library uploads them.
 * Documents opened together share one; it lets go of the pictures when the last one closes.
 */
export class LocalPictures {
  constructor(index, others = null, manifest = null) {
    this.index = index;
    this.others = others;
    this.manifest = manifest;
    this.urls = new Map();
    this.users = 0;
  }

  /** A URL showing the picture a link in the document at docParts points to, or null. */
  url(docParts, url) {
    const pic = this.index.get(resolveTarget(docParts.slice(0, -1), url));
    const allow = pic && pictureFilter(this.manifest, docParts);
    if (!pic || (allow && !allow(pic))) return Promise.resolve(null);
    if (!this.urls.has(pic)) {
      this.urls.set(pic, pic.read(PICTURE_MAX)
        .then((bytes) => URL.createObjectURL(new Blob([bytes], { type: pic.mime })))
        .catch(() => null));
    }
    return this.urls.get(pic);
  }

  retain() {
    this.users++;
  }

  release() {
    this.users = Math.max(0, this.users - 1);
    if (this.users) return;
    for (const url of this.urls.values()) url.then((u) => u && URL.revokeObjectURL(u));
    this.urls.clear();
  }
}

/**
 * For saving a document opened from a folder to the library (local: the file, with path and
 * pictures). Resolves with { content, media, problems }.
 */
export function bringLocalPictures(content, local) {
  return bringPictures(content, local.path, pictureContext(local.pictures.index, local.pictures.others, local.pictures.manifest));
}

// ------------------------------------------------------------------ Folders

function existingFolder(parentId, name) {
  const lower = name.toLowerCase();
  return state.library.folders.find((f) => (f.parent_id ?? null) === (parentId ?? null) && f.name.toLowerCase() === lower) || null;
}

function uniqueFolderName(name, parentId) {
  let candidate = name;
  for (let n = 2; existingFolder(parentId, candidate); n++) candidate = `${[...name].slice(0, 94).join('')} (${n})`;
  return candidate;
}

/** Note a folder this import made, so it can go again if nothing ends up in it. */
function made(ctx, id, parentId) {
  ctx.made.push(id);
  ctx.parentOf.set(id, parentId);
  return id;
}

/** A document went into this folder: it and the folders above it that the import made stay. */
function markUsed(ctx, folderId) {
  for (let id = folderId; id != null && ctx.parentOf.has(id) && !ctx.used.has(id); id = ctx.parentOf.get(id)) ctx.used.add(id);
}

/** Folders the import made that nothing went into (all duplicates, say) are deleted again. */
async function removeUnused(ctx) {
  for (const id of [...ctx.made].reverse()) {
    if (ctx.used.has(id)) continue;
    try {
      await api.post('folder.delete', { id });
    } catch {
      // It stays; it is only an empty folder.
    }
  }
}

/** The new folder the import goes into; "(2)" is added when the name is taken. */
async function createTopFolder(name, parentId, ctx) {
  const clean = cleanFolderName(name);
  for (let n = 1; n <= 100; n++) {
    const candidate = n === 1 ? clean : `${[...clean].slice(0, 94).join('')} (${n})`;
    try {
      return made(ctx, (await api.post('folder.create', { name: candidate, parent_id: parentId })).folder.id, parentId);
    } catch (err) {
      if (err.code !== 'name_taken') throw err;
    }
  }
  throw new Error('Choose another name for the new folder.');
}

async function makeFolder(name, parentId, ctx) {
  try {
    return made(ctx, (await api.post('folder.create', { name, parent_id: parentId })).folder.id, parentId);
  } catch (err) {
    if (err.code !== 'name_taken') throw err;
    await refreshLibrary(); // Made meanwhile, in another tab perhaps: use that one.
    const existing = existingFolder(parentId, name);
    if (!existing) throw err;
    return existing.id;
  }
}

/** The library folder for a folder of the import, made when needed (folders with the same name are shared). */
async function folderFor(dirParts, ctx) {
  let parent = ctx.rootId;
  let key = '';
  for (const part of dirParts) {
    const name = cleanFolderName(part);
    key += `/${name.toLowerCase()}`;
    let id = ctx.folders.get(key);
    if (id === undefined) {
      id = existingFolder(parent, name)?.id ?? await makeFolder(name, parent, ctx);
      ctx.folders.set(key, id);
    }
    parent = id;
  }
  return parent;
}

// ------------------------------------------------------------------ Dialogs

function summaryText(plan) {
  const { markdown, text, code } = plan.counts;
  const parts = [];
  if (markdown) parts.push(plural(markdown, 'Markdown document', 'Markdown documents'));
  if (text) parts.push(plural(text, 'text file', 'text files'));
  if (code) parts.push(plural(code, 'code file', 'code files'));
  return listText(parts);
}

function leftOutText(plan) {
  const parts = [];
  if (plan.skipped.length) parts.push(plural(plan.skipped.length, 'file that can’t be imported', 'files that can’t be imported'));
  if (plan.hidden) parts.push(plural(plan.hidden, 'hidden or system file', 'hidden or system files'));
  return parts.length ? `Left out: ${listText(parts)}.` : '';
}

function detailsList(rows, label) {
  if (!rows.length) return null;
  const shown = rows.slice(0, 300);
  return h('details', { class: 'import-details' },
    h('summary', { text: label }),
    h('ul', {}, shown.map((row) => h('li', {}, h('span', { class: 'import-path', text: row.path }), h('span', { class: 'muted', text: ` — ${row.reason}` }))),
      rows.length > shown.length ? h('li', { class: 'muted', text: `and ${formatNumber(rows.length - shown.length)} more` }) : null));
}

/** Ask where to import, or whether to just open. Resolves with the choice, or null. */
async function planDialog(plan) {
  const authed = signedIn();
  const tooMuch = plan.docs.length > MAX_DOCS
    ? `This holds ${formatNumber(plan.docs.length)} documents; up to ${formatNumber(MAX_DOCS)} can be imported at once. Import the folders in it one at a time.`
    : plan.totalBytes > MAX_TOTAL
      ? `These documents come to ${formatBytes(plan.totalBytes)}; up to ${formatBytes(MAX_TOTAL)} can be imported at once. Import the folders in it one at a time.`
      : '';
  let parentId = null;
  let nameEdited = false;
  const pictureCount = plan.pictures.size;

  const facts = [];
  if (plan.folders.size) facts.push(`In ${plural(plan.folders.size, 'folder', 'folders')}, which are kept.`);
  if (pictureCount) facts.push(`${plural(pictureCount, 'picture', 'pictures')}: the ones the documents show are uploaded with them.`);
  if (plan.manifest) facts.push('Exported from MD Editor, so tags, favorites and dates come back too.');
  const leftOut = leftOutText(plan);

  const content = h('div', { class: 'import-plan' },
    h('div', { class: 'import-summary' },
      icon(plan.kind === 'zip' ? 'archive' : 'folder', 22),
      h('div', {},
        h('p', { class: 'import-count', text: summaryText(plan) }),
        facts.map((fact) => h('p', { class: 'hint', text: fact })))),
    leftOut ? h('p', { class: 'hint', text: leftOut }) : null,
    detailsList(plan.skipped, 'Show which files can’t be imported'));

  const nameInput = h('input', {
    type: 'text',
    maxlength: '100',
    'aria-label': 'Name of the new folder',
    autocomplete: 'off',
    spellcheck: 'false',
    onInput: () => { nameEdited = true; },
  });
  const inFolder = h('input', { type: 'checkbox', id: 'import-in-folder', checked: !plan.manifest });
  const whereText = h('span', { class: 'import-where-path' });
  const whereIcon = h('span', { class: 'import-where-icon' });
  const duplicates = h('input', { type: 'checkbox', id: 'import-duplicates' });
  const showWhere = () => {
    whereIcon.replaceChildren(icon(parentId ? 'folder' : 'library', 16));
    whereText.textContent = parentId ? folderPath(parentId).map((f) => f.name).join(' › ') : 'Top level of the library';
    if (!nameEdited) nameInput.value = uniqueFolderName(plan.name, parentId);
    nameInput.disabled = !inFolder.checked;
  };
  inFolder.addEventListener('change', showWhere);
  showWhere();

  if (authed && !tooMuch) {
    content.append(
      h('div', { class: 'field import-where' },
        h('span', { class: 'field-label', text: 'Import into' }),
        h('div', { class: 'import-where-row' },
          whereIcon,
          whereText,
          h('button', {
            type: 'button',
            class: 'btn btn-small',
            text: 'Change…',
            onClick: async () => {
              const picked = await chooseFolder({ title: 'Import into', current: parentId, confirmLabel: 'Choose' });
              if (picked === undefined) return;
              parentId = picked;
              showWhere();
            },
          })),
        h('div', { class: 'import-new-folder' },
          h('label', { class: 'checkbox', for: 'import-in-folder' }, inFolder, 'In a new folder called'),
          nameInput),
        h('p', { class: 'hint', text: plan.manifest
          ? 'Without a new folder, the folders come back as they were, next to what is there already.'
          : 'Without a new folder, the files and folders go straight in; folders with the same name are shared.' })),
      h('div', { class: 'field' },
        h('label', { class: 'checkbox', for: 'import-duplicates' }, duplicates, 'Also import files that are already in the library'),
        h('p', { class: 'hint', text: 'A file whose text is exactly the same as a document in the library is left out.' })));
  } else if (tooMuch) {
    content.append(h('p', { class: 'form-error', text: tooMuch }));
  } else {
    content.append(h('p', { class: 'hint', text: 'Sign in to import them into your library. Opening them works without signing in.' }));
  }

  const openLabel = plan.docs.length > OPEN_MAX ? `Open the first ${OPEN_MAX}` : 'Just open them';
  return openDialog({
    title: authed ? `Import “${plan.name}”` : `Open “${plan.name}”`,
    content,
    buttons: [
      { label: 'Cancel', cancel: true },
      { label: authed ? openLabel : (plan.docs.length > OPEN_MAX ? openLabel : 'Open them'), value: 'open', primary: !authed || !!tooMuch },
      authed && !tooMuch ? { label: 'Import', value: 'import', primary: true } : null,
    ].filter(Boolean),
    onOpen: () => {
      if (authed && !tooMuch) content.closest('form')?.querySelector('.btn-primary')?.focus();
    },
    onSubmit: (value) => {
      if (value === 'import' && inFolder.checked && !nameInput.value.trim()) throw new Error('Give the new folder a name.');
      return {
        action: value,
        parentId,
        folderName: value === 'import' && inFolder.checked ? nameInput.value.trim() : null,
        allowDuplicates: duplicates.checked,
      };
    },
  });
}

async function reportDialog(plan, ctx) {
  const created = ctx.created.size;
  const pictures = ctx.pictureNames.size;
  const pictureProblems = [...ctx.pictureProblems];
  const where = ctx.rootId ? `“${folderById(ctx.rootId)?.name || plan.name}”` : 'the library';
  const notDone = plan.docs.length - ctx.handled;
  const lines = [];
  if (ctx.duplicates) lines.push(`${plural(ctx.duplicates, 'file was', 'files were')} already in the library.`);
  if (ctx.sameAsOther) lines.push(`${plural(ctx.sameAsOther, 'file was the same as another one', 'files were the same as other ones')} in the import.`);
  if (ctx.failed.length) lines.push(`${plural(ctx.failed.length, 'file couldn’t be imported', 'files couldn’t be imported')}.`);
  if (pictureProblems.length) lines.push(`${plural(pictureProblems.length, 'picture couldn’t be added', 'pictures couldn’t be added')}.`);
  if (plan.skipped.length) lines.push(`${plural(plan.skipped.length, 'file isn’t', 'files aren’t')} Markdown, text or code.`);
  if (plan.hidden) lines.push(`${plural(plan.hidden, 'hidden or system file was', 'hidden or system files were')} left out.`);
  const unused = ctx.stopped || ctx.fatal ? 0 : plan.pictures.size - ctx.pictures.stored.size;
  if (unused > 0) lines.push(`${plural(unused, 'picture isn’t', 'pictures aren’t')} shown by any document, so ${unused === 1 ? 'it was' : 'they were'} left out.`);
  if (notDone > 0 && (ctx.stopped || ctx.fatal)) lines.push(`${plural(notDone, 'file wasn’t', 'files weren’t')} imported because the import stopped.`);

  const content = h('div', { class: 'import-report' },
    h('div', { class: 'import-summary' },
      icon(created ? 'check' : 'info', 22),
      h('div', {},
        h('p', { class: 'import-count', text: created ? `Added ${plural(created, 'document', 'documents')} to ${where}.` : 'No documents were added.' }),
        pictures ? h('p', { class: 'hint', text: `With ${plural(pictures, 'picture', 'pictures')}.` }) : null)),
    ctx.fatal ? h('p', { class: 'form-error', text: ctx.fatal.message }) : null,
    lines.length ? h('ul', { class: 'import-lines' }, lines.map((line) => h('li', { text: line }))) : null,
    detailsList([...ctx.failed, ...pictureProblems], 'Show what went wrong'),
    detailsList(plan.skipped, 'Show the files that aren’t Markdown, text or code'));

  const open = created ? { label: ctx.rootId ? 'Open the folder' : 'Show the library', value: 'open', primary: true } : null;
  const choice = await openDialog({
    title: ctx.stopped ? 'Import stopped' : ctx.fatal ? 'Import interrupted' : 'Import finished',
    content,
    buttons: [{ label: 'Close', cancel: true }, open].filter(Boolean),
  });
  if (choice === 'open') navigate(ctx.rootId ? `#/folder/${ctx.rootId}` : '#/');
}

// ------------------------------------------------------------------ Importing and opening

/** Try again after a moment when the server or the connection hiccups. */
async function withRetry(fn) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const passing = err.status === 0 || err.status >= 500;
      if (!passing || attempt >= 2) throw err;
      await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
    }
  }
}

async function importOne(doc, plan, choice, ctx) {
  let file;
  try {
    file = await readDoc(doc);
  } catch (err) {
    ctx.failed.push({ path: doc.path, reason: reasonOf(err) });
    return;
  }
  const meta = plan.manifest?.docs.get(doc.parts) ?? null;
  let content = file.content;
  let media = [];
  let problems = [];
  if (file.type === 'markdown' && (plan.pictures.size || plan.otherPictures.size)) {
    ({ content, media, problems } = await bringPictures(content, doc.parts, ctx.pictures));
  }
  let folderId;
  try {
    folderId = await withRetry(() => folderFor(doc.parts.slice(0, -1), ctx));
  } catch (err) {
    if (err.status === 401 || err.status === 0) throw err;
    ctx.failed.push({ path: doc.path, reason: reasonOf(err) });
    return;
  }
  const body = {
    type: file.type,
    ext: file.ext,
    // A title that followed the first heading keeps doing so.
    title: meta?.title_auto && file.type !== 'code' ? '' : meta?.title || file.title,
    language: meta?.language ?? null,
    content,
    eol: file.eol === 'crlf' ? 'crlf' : 'lf',
    folder_id: folderId,
    imported: true,
    updated_at: meta?.updated_at || isoTime(doc.modified),
    created_at: meta?.created_at || undefined,
    tags: meta?.tags || undefined,
    favorite: meta?.favorite || undefined,
    locked: meta?.locked || undefined,
    font: meta?.font || undefined,
    media,
    allow_duplicate: choice.allowDuplicates,
  };
  try {
    const res = await withRetry(() => api.post('document.create', body));
    ctx.created.add(res.document.id);
    markUsed(ctx, folderId);
    for (const name of media) ctx.pictureNames.add(name);
    for (const problem of problems) ctx.pictureProblems.add(problem);
  } catch (err) {
    if (err.code === 'duplicate') {
      const ids = (err.extra?.duplicates || []).map((d) => d.id);
      if (ids.some((id) => ctx.created.has(id))) ctx.sameAsOther++;
      else ctx.duplicates++;
      return;
    }
    if (err.status === 401 || err.status === 0) throw err;
    ctx.failed.push({ path: doc.path, reason: reasonOf(err) });
  }
}

async function runImport(plan, choice) {
  const ctx = {
    rootId: choice.parentId ?? null,
    folders: new Map(),
    made: [],
    parentOf: new Map(),
    used: new Set(),
    pictureNames: new Set(),
    pictureProblems: new Set(),
    pictures: pictureContext(plan.pictures, plan.otherPictures, plan.manifest),
    created: new Set(),
    handled: 0,
    duplicates: 0,
    sameAsOther: 0,
    failed: [],
    stopped: false,
    fatal: null,
  };
  const progress = progressDialog({ title: `Importing “${plan.name}”`, onStop: () => { ctx.stopped = true; } });
  try {
    if (choice.folderName) ctx.rootId = await createTopFolder(choice.folderName, ctx.rootId, ctx);
    for (const doc of plan.docs) {
      if (ctx.stopped) break;
      progress.set(ctx.handled, plan.docs.length, `Importing ${formatNumber(ctx.handled + 1)} of ${formatNumber(plan.docs.length)}…`, doc.path);
      await importOne(doc, plan, choice, ctx);
      ctx.handled++;
    }
    // Empty folders of an MD Editor export come back too (when anything was imported at all).
    if (!ctx.stopped && plan.manifest && ctx.created.size) {
      for (const parts of plan.manifest.folders) {
        await folderFor(parts, ctx).then((id) => markUsed(ctx, id), () => {});
      }
    }
  } catch (err) {
    ctx.fatal = err.status === 401
      ? new Error('You were signed out, so the import stopped. Sign in and import again: what is already in the library is left out.')
      : err.status === 0
        ? new Error('The connection to the server was lost, so the import stopped. Import again when you are back online: what is already in the library is left out.')
        : err;
  } finally {
    await removeUnused(ctx);
    if (ctx.rootId != null && ctx.parentOf.has(ctx.rootId) && !ctx.used.has(ctx.rootId)) ctx.rootId = choice.parentId ?? null;
    progress.close();
  }
  await refreshLibrary().catch(() => {});
  emit('docs-changed');
  await reportDialog(plan, ctx);
}

async function openPlan(plan) {
  const { openLocal } = await import('./tabs.js');
  const pictures = plan.pictures.size ? new LocalPictures(plan.pictures, plan.otherPictures, plan.manifest) : null;
  for (const doc of plan.docs.slice(0, OPEN_MAX)) {
    try {
      const file = await readDoc(doc);
      openLocal({ ...file, path: doc.parts, pictures: file.type === 'markdown' ? pictures : null });
    } catch (err) {
      toast(err.message, { type: 'error', timeout: 8000 });
    }
  }
  if (plan.docs.length > OPEN_MAX) {
    toast(`Only the first ${OPEN_MAX} of ${formatNumber(plan.docs.length)} files were opened.`, { type: 'warning' });
  }
}

async function start(load) {
  const notice = toast('Reading the files…', { timeout: 0 });
  let plan;
  try {
    const source = await load();
    if (signedIn()) await refreshLibrary().catch(() => {});
    plan = await makePlan(source);
  } catch (err) {
    errorToast(err, 'The files could not be read.');
    return;
  } finally {
    notice.close();
  }
  if (!plan.docs.length) {
    const leftOut = leftOutText(plan);
    toast(`There are no Markdown, text or code files in “${plan.name}”.${leftOut ? ` ${leftOut}` : ''}`, { type: 'warning', timeout: 8000 });
    return;
  }
  const choice = await planDialog(plan);
  if (!choice) return;
  if (choice.action === 'open') await openPlan(plan);
  else await runImport(plan, choice);
}

function pickFiles({ directory = false, accept = '' } = {}) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept: accept || null, style: { display: 'none' } });
    if (directory) {
      input.webkitdirectory = true;
      input.multiple = true;
    }
    const done = (files) => {
      input.remove();
      resolve(files);
    };
    input.addEventListener('change', () => done([...input.files]));
    input.addEventListener('cancel', () => done([]));
    document.body.append(input);
    input.click();
  });
}

/** "Import a folder…": the browser's folder picker. */
export async function importFolder() {
  const files = await pickFiles({ directory: true });
  if (files.length) await start(() => folderSource(files));
}

/** "Import a .zip file…" */
export async function importZip() {
  const [file] = await pickFiles({ accept: '.zip,application/zip,application/x-zip-compressed' });
  if (file) await start(() => zipSource(file));
}

/** Folders, .zip files or many files dropped on the page (entries from webkitGetAsEntry). */
export function importDropped(entries, files) {
  return start(() => dropSource(entries, files));
}
