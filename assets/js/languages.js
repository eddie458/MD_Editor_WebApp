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

/**
 * The language a code document is shown in: its own choice, else the one its name suggests,
 * else the one its first line or content suggested when it was opened (doc.detectedLanguage).
 */
export function languageOf(doc) {
  if (doc.language === 'Plain text') return null;
  return doc.language || languageForFile(doc.title) || doc.detectedLanguage || null;
}

export function languageByName(name) {
  const lower = String(name || '').toLowerCase();
  return LANGUAGES.find((l) => l.name.toLowerCase() === lower || (l.alias || []).includes(lower)) || null;
}

const known = (name) => languageByName(name)?.name ?? null;

// Interpreters named on a "#!" line.
const INTERPRETERS = [
  [/^(?:ba|z|k|da|a|mk)?sh$/, 'Shell'],
  [/^(?:python|pypy)[\d.]*$/, 'Python'],
  [/^(?:node|nodejs|bun)$/, 'JavaScript'],
  [/^(?:deno|ts-node|tsx)$/, 'TypeScript'],
  [/^ruby[\d.]*$/, 'Ruby'],
  [/^perl[\d.]*$/, 'Perl'],
  [/^php[\d.]*$/, 'PHP'],
  [/^(?:lua[\d.]*|luajit)$/, 'Lua'],
  [/^Rscript$/, 'R'],
  [/^(?:pwsh|powershell)$/, 'PowerShell'],
  [/^groovy$/, 'Groovy'],
  [/^julia$/, 'Julia'],
  [/^swift$/, 'Swift'],
  [/^(?:tclsh|wish)[\d.]*$/, 'Tcl'],
];

/**
 * The language the first line of a file announces: a "#!" line (#!/usr/bin/env python3),
 * <?php, <?xml, an HTML doctype, or JSON. Null when the first line says nothing.
 */
export function languageFromFirstLine(text) {
  const head = String(text || '').replace(/^\uFEFF/, '').slice(0, 2000);
  const first = (head.match(/^[ \t]*\S[^\n]*/m) || [''])[0].trim();
  if (!first) return null;
  if (first.startsWith('#!')) {
    const parts = first.slice(2).trim().split(/\s+/);
    let program = (parts[0] || '').split('/').pop();
    if (program === 'env') program = parts.slice(1).find((p) => !p.startsWith('-') && !p.includes('=')) || '';
    for (const [re, name] of INTERPRETERS) if (re.test(program)) return known(name);
    return null;
  }
  if (/^<\?php\b/i.test(first)) return known('PHP');
  if (/^<\?xml\b/i.test(first) || /^<svg\b/i.test(first)) return known('XML');
  if (/^<!doctype\s+html\b/i.test(first) || /^<html[\s>]/i.test(first)) return known('HTML');
  if (/^%YAML\b/.test(first)) return known('YAML');
  if (/^[{[]/.test(first) && text.length < 5_000_000) {
    try {
      JSON.parse(text);
      return known('JSON');
    } catch {
      return null;
    }
  }
  return null;
}

// highlight.js names that differ from the editor's language names.
const HLJS_NAMES = { bash: 'Shell', shell: 'Shell', cpp: 'C++', csharp: 'C#', objectivec: 'Objective-C', vbnet: 'VB.NET', ini: 'Properties files' };

/**
 * Guess the language from the code itself (for files whose name and first line say nothing),
 * with highlight.js. Null unless the guess is confident.
 */
export async function guessLanguage(text) {
  const sample = String(text || '').slice(0, 6000);
  if (sample.trim().length < 40) return null;
  try {
    const { hljs } = await import('../vendor/markdown.js');
    const result = hljs.highlightAuto(sample);
    if (!result.language || result.relevance < 8) return null;
    return known(HLJS_NAMES[result.language] || result.language);
  } catch {
    return null;
  }
}

// Fence names for code blocks that every Markdown tool knows.
const FENCE_NAMES = {
  'C++': 'cpp', 'C#': 'csharp', 'F#': 'fsharp', 'Objective-C': 'objectivec', 'Objective-C++': 'objectivec',
  Shell: 'bash', 'Properties files': 'ini', 'VB.NET': 'vbnet', 'Plain text': '',
  'MS SQL': 'sql', MySQL: 'sql', 'MariaDB SQL': 'sql', PostgreSQL: 'sql', SQLite: 'sql', PLSQL: 'sql',
};

/** The word after ``` for a language ("python", "cpp"), or '' when there is none. */
export function fenceInfo(name) {
  if (!name) return '';
  if (name in FENCE_NAMES) return FENCE_NAMES[name];
  const simple = name.toLowerCase();
  if (/^[a-z0-9_+-]+$/.test(simple)) return simple;
  return (languageByName(name)?.alias || []).find((a) => /^[a-z0-9_+-]+$/.test(a)) || '';
}

/** Code as a Markdown code block, with a fence longer than any run of backticks inside. */
export function markdownCodeBlock(code, languageName) {
  const text = String(code).replace(/\n+$/, '');
  const longest = Math.max(2, ...(text.match(/`+/g) || []).map((m) => m.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${fenceInfo(languageName)}\n${text}\n${fence}\n`;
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
