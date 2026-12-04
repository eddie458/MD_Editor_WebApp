// The languages the code editor can highlight, and which one a file name means. The list is
// generated from CodeMirror's language data by tools/build.mjs, so this works before the
// editor itself has loaded.
import { LANGUAGES as BUILT } from '../vendor/languages.js';

export const LANGUAGES = [
  ...BUILT,
  { name: 'Mermaid', alias: ['mermaid', 'mmd'], ext: ['mmd', 'mermaid'] },
].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

const byExt = new Map();
for (const lang of LANGUAGES) {
  for (const ext of lang.ext || []) if (!byExt.has(ext)) byExt.set(ext, lang);
}
const byFile = LANGUAGES.filter((l) => l.file).map((l) => [new RegExp(l.file), l]);

/** The language for a file name ("main.py" → "Python"), or null when it isn't known. */
export function languageForFile(name) {
  const base = String(name || '').split(/[\\/]/).pop();
  for (const [re, lang] of byFile) if (re.test(base)) return lang.name;
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return null;
  return byExt.get(base.slice(dot + 1).toLowerCase())?.name ?? null;
}

/** The language a code document is shown in: its own choice, else the one its name suggests. */
export function languageOf(doc) {
  if (doc.language === 'Plain text') return null;
  return doc.language || languageForFile(doc.title);
}

export function languageByName(name) {
  const lower = String(name || '').toLowerCase();
  return LANGUAGES.find((l) => l.name.toLowerCase() === lower || (l.alias || []).includes(lower)) || null;
}

/** A short label for a document's tab and toolbar: "MD", "TXT", or the file's extension. */
export function badgeFor(doc) {
  if (doc.type === 'markdown') return 'MD';
  if (doc.type === 'text') return 'TXT';
  const name = String(doc.title || '');
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1) : '';
  if (ext && ext.length <= 5) return ext.toUpperCase();
  return '</>';
}
