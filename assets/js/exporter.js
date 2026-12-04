// Exporting the whole library as one .zip file: every document in its folders (Markdown as .md,
// text as .txt, code files under their own names), the pictures the documents show in an
// "images" folder beside them, and md-editor.json with what files can't hold (tags, favorites,
// dates, fonts). Importing the .zip brings it all back (see importer.js), so it is a backup too.
// Documents in the trash are left out.
import { api } from './api.js';
import { errorToast, formatBytes, formatNumber, h, openDialog, progressDialog, toast } from './ui.js';
import { icon } from './icons.js';
import { LIBRARY_MANIFEST, downloadBytes, downloadNameFor, encodeText, extOf, safeName, stripExt } from './files.js';
import { ZipWriter } from './zip.js';
import { linkTargets, resolveTarget, rewriteTargets } from './mdlinks.js';

const BATCH_DOCS = 100;
const BATCH_BYTES = 20 * 1024 * 1024;
const MEDIA_LINK = /^(?:\.\/)?media\/([a-f0-9]{32}\.(png|jpg|gif|webp))(?:[?#].*)?$/;

const plural = (n, one, many) => `${formatNumber(n)} ${n === 1 ? one : many}`;

/** Names in one folder of the .zip, kept apart the way Windows and macOS see them (case ignored). */
class NameSet {
  constructor() {
    this.used = new Set();
  }

  /** The name, or "name (2).ext" and so on when it is taken (or `avoid(name)` says to). */
  claim(name, avoid = null) {
    const ext = extOf(name);
    const base = ext ? name.slice(0, -(ext.length + 1)) : name;
    let candidate = name;
    for (let n = 2; this.used.has(candidate.toLowerCase()) || avoid?.(candidate); n++) candidate = ext ? `${base} (${n}).${ext}` : `${base} (${n})`;
    this.used.add(candidate.toLowerCase());
    return candidate;
  }
}

/** A path for a link: each part percent-encoded, so spaces and brackets can't break the link. */
function linkPath(parts) {
  return parts.map((part) => encodeURIComponent(part).replace(/[()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)).join('/');
}

function localDate(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The documents to fetch, in requests of at most 100 documents and about 20 MB. */
function batches(docs) {
  const out = [];
  let batch = [];
  let bytes = 0;
  for (const doc of docs) {
    if (batch.length && (batch.length >= BATCH_DOCS || bytes + doc.size > BATCH_BYTES)) {
      out.push(batch);
      batch = [];
      bytes = 0;
    }
    batch.push(doc);
    bytes += doc.size;
  }
  if (batch.length) out.push(batch);
  return out;
}

async function fetchPicture(name) {
  try {
    const res = await fetch(new URL(`media/${name}`, document.baseURI), { credentials: 'same-origin' });
    if (!res.ok) return null;
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    return null;
  }
}

/**
 * Build the .zip. Resolves with { blob, docs, pictures, missing } or null when stopped.
 * `progress` is a progressDialog; `stopped()` says whether Stop was pressed.
 */
async function buildZip(list, progress, stopped) {
  const zip = new ZipWriter();
  const names = new Map(); // folder path in the .zip ("" is the top) → NameSet
  const nameSet = (path) => {
    if (!names.has(path)) names.set(path, new NameSet());
    return names.get(path);
  };
  nameSet('').claim(LIBRARY_MANIFEST);

  // Folders: the library's tree, with names that are safe on every computer.
  const byId = new Map(list.folders.map((f) => [f.id, f]));
  const folderParts = new Map();
  const partsOf = (id, depth = 0) => {
    if (id == null || !byId.has(id) || depth > 100) return [];
    if (!folderParts.has(id)) {
      const folder = byId.get(id);
      const parent = partsOf(folder.parent_id, depth + 1);
      folderParts.set(id, [...parent, nameSet(parent.join('/')).claim(safeName(folder.name) || 'Folder')]);
    }
    return folderParts.get(id);
  };
  const sortedFolders = [...list.folders].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  for (const folder of sortedFolders) partsOf(folder.id);

  // Documents, in their folders, in name order (so "Plan.md" gets its name before "Plan (2).md").
  const docs = [...list.documents].sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }) || a.id - b.id);
  const docParts = new Map();
  for (const doc of docs) {
    const dir = partsOf(doc.folder_id);
    docParts.set(doc.id, [...dir, nameSet(dir.join('/')).claim(downloadNameFor(doc))]);
  }

  const manifest = {
    app: 'MD Editor',
    format: 1,
    exported_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    folders: sortedFolders.map((f) => partsOf(f.id).join('/')),
    documents: [],
    media: {},
  };
  const pictureBytes = new Map(); // stored name → bytes (null when missing)
  const pictureAt = new Map(); // "<folder>|<stored name>" → path parts in the .zip
  const imagesFolder = new Map(); // folder path → name of its pictures folder
  let pictures = 0;
  const missing = new Set();
  let done = 0;

  /**
   * The pictures a document shows go beside it, and its links point at them. Resolves with the
   * new text and the paths of those pictures (for md-editor.json). A picture never gets a path
   * that one of the document's other links points to: a link to a picture that never made it
   * into the library must still lead nowhere when the .zip is imported again.
   */
  const bringPictures = async (content, dir) => {
    const wanted = new Set();
    const taken = new Set(); // where its other links point, case ignored
    for (const { url } of linkTargets(content)) {
      const match = MEDIA_LINK.exec(url);
      if (match) {
        wanted.add(match[1]);
      } else {
        const target = resolveTarget(dir, url);
        if (target) taken.add(target.join('/').toLowerCase());
      }
    }
    if (!wanted.size) return { content, pictures: [] };
    const dirKey = dir.join('/');
    const mine = new Map(); // stored name → path parts in the .zip
    for (const name of wanted) {
      if (missing.has(name)) continue;
      const key = `${dirKey}|${name}`;
      const placed = pictureAt.get(key);
      if (placed && !taken.has(placed.join('/').toLowerCase())) {
        mine.set(name, placed);
        continue;
      }
      if (!pictureBytes.has(name)) pictureBytes.set(name, await fetchPicture(name));
      const bytes = pictureBytes.get(name);
      if (!bytes) {
        missing.add(name);
        continue;
      }
      if (!imagesFolder.has(dirKey)) imagesFolder.set(dirKey, nameSet(dirKey).claim('images'));
      const folder = [...dir, imagesFolder.get(dirKey)];
      const original = safeName(stripExt(list.media?.[name] || '')) || 'image';
      const file = nameSet(folder.join('/')).claim(`${original}.${extOf(name)}`, (candidate) => taken.has([...folder, candidate].join('/').toLowerCase()));
      const parts = [...folder, file];
      await zip.add(parts.join('/'), bytes, { compress: false });
      if (!placed) pictureAt.set(key, parts);
      manifest.media[parts.join('/')] = name;
      mine.set(name, parts);
      pictures++;
    }
    const out = rewriteTargets(content, (url) => {
      const match = MEDIA_LINK.exec(url);
      const parts = match && mine.get(match[1]);
      return parts ? linkPath(parts.slice(dir.length)) : null;
    });
    return { content: out, pictures: [...mine.values()].map((parts) => parts.join('/')) };
  };

  for (const batch of batches(docs)) {
    if (stopped()) return null;
    const res = await api.get('export.contents', { ids: batch.map((d) => d.id).join(',') });
    const contents = new Map(res.documents.map((d) => [d.id, d.content]));
    for (const doc of batch) {
      if (stopped()) return null;
      progress.set(done, docs.length, `Adding ${formatNumber(done + 1)} of ${formatNumber(docs.length)} documents…`, doc.title);
      const parts = docParts.get(doc.id);
      let content = contents.get(doc.id);
      if (content === undefined) continue; // Moved to the trash meanwhile.
      let shown = [];
      if (doc.type === 'markdown') ({ content, pictures: shown } = await bringPictures(content, parts.slice(0, -1)));
      const { bytes } = encodeText(content, 'utf-8', doc.eol === 'crlf' ? 'crlf' : 'lf');
      const modified = new Date(doc.updated_at);
      await zip.add(parts.join('/'), bytes, { modified: Number.isNaN(modified.getTime()) ? new Date() : modified });
      const font = doc.font && Object.values(doc.font).some((v) => v != null) ? doc.font : undefined;
      manifest.documents.push({
        path: parts.join('/'),
        title: doc.title,
        title_auto: doc.title_auto || undefined,
        type: doc.type,
        language: doc.language || undefined,
        tags: doc.tags?.length ? doc.tags : undefined,
        favorite: doc.favorite || undefined,
        locked: doc.locked || undefined,
        created_at: doc.created_at,
        updated_at: doc.updated_at,
        font,
        pictures: shown.length ? shown : undefined,
      });
      done++;
    }
  }
  progress.set(docs.length, docs.length, 'Making the .zip file…', '');
  await zip.add(LIBRARY_MANIFEST, new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`));
  return { blob: zip.blob(), docs: done, pictures, missing: missing.size };
}

/** "Export everything as .zip": asks first, then builds the .zip in the browser and saves it. */
export async function exportLibrary() {
  let list;
  try {
    list = await api.get('export.list');
  } catch (err) {
    errorToast(err, 'The library could not be read.');
    return;
  }
  const count = list.documents.length;
  if (!count) {
    toast('There is nothing to export yet: the library has no documents (outside the trash).', { type: 'warning' });
    return;
  }
  const textBytes = list.documents.reduce((n, d) => n + d.size, 0);
  const name = `MD Editor library ${localDate()}.zip`;
  const ok = await openDialog({
    title: 'Export everything as .zip',
    content: h('div', { class: 'import-plan' },
      h('div', { class: 'import-summary' },
        icon('archive', 22),
        h('div', {},
          h('p', { class: 'import-count', text: `${plural(count, 'document', 'documents')} (${formatBytes(textBytes)} of text)${list.folders.length ? ` in ${plural(list.folders.length, 'folder', 'folders')}` : ''}` }),
          h('p', { class: 'hint', text: 'Markdown as .md files, text as .txt files and code files under their own names, in their folders, with the pictures they show in an images folder beside them.' }),
          h('p', { class: 'hint', text: 'Tags, favorites, locks and dates are kept in md-editor.json: import the .zip again (here or on another MD Editor) and it all comes back. Documents in the trash are left out.' }))),
      h('p', { class: 'hint', text: `It is saved as “${name}”.` })),
    buttons: [{ label: 'Cancel', cancel: true }, { label: 'Export', value: 'ok', primary: true }],
  });
  if (!ok) return;

  let stop = false;
  const progress = progressDialog({ title: 'Exporting the library', onStop: () => { stop = true; } });
  let result;
  try {
    result = await buildZip(list, progress, () => stop);
  } catch (err) {
    errorToast(err, 'The library could not be exported.');
    return;
  } finally {
    progress.close();
  }
  if (!result) {
    toast('The export was stopped; nothing was saved.', { type: 'warning' });
    return;
  }
  downloadBytes(result.blob, name, 'application/zip');
  const what = `${plural(result.docs, 'document', 'documents')}${result.pictures ? ` and ${plural(result.pictures, 'picture', 'pictures')}` : ''}`;
  toast(`Exported ${what} to “${name}”.${result.missing ? ` ${plural(result.missing, 'picture was', 'pictures were')} missing on the server, so ${result.missing === 1 ? 'its link was' : 'their links were'} left as they were.` : ''}`, { type: result.missing ? 'warning' : 'success', timeout: 8000 });
}
