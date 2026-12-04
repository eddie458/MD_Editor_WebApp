// Builds the browser libraries into plain static files that Hostinger can serve.
//
// Run on your Mac (Node.js 20 or newer), from this tools/ folder:
//   npm install
//   npm run build
//
// Output (commit these files; the server never runs a build):
//   assets/vendor/   milkdown.js, codemirror.js, markdown.js, math.js, mermaid.js, paste.js,
//                    milkdown.css, chunks/, katex/ (KaTeX's stylesheet and fonts),
//                    emoji.json, languages.js, THIRD_PARTY_LICENSES.txt, versions.json
//   assets/fonts/    one folder per font with its WOFF2 files and license, plus fonts.css

import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(toolsDir, '..');
const vendorDir = path.join(repoRoot, 'assets', 'vendor');
const fontsDir = path.join(repoRoot, 'assets', 'fonts');
const nodeModules = path.join(toolsDir, 'node_modules');
const stubsDir = path.join(toolsDir, 'entries', 'stubs');

const browserTargets = ['es2022', 'chrome111', 'edge111', 'firefox115', 'safari16.4'];

function emptyDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

// ---------------------------------------------------------------- JavaScript

// Mermaid's optional ELK layout engine (elkjs) is replaced with a stub that explains it is
// not included: it is about 1.5 MB and under EPL-2.0/GPL-3.0. Diagrams use the standard layout.
const stubElk = {
  name: 'stub-elk',
  setup(build) {
    build.onResolve({ filter: /^elkjs(\/|$)/ }, () => ({ path: path.join(stubsDir, 'elk.js') }));
  },
};

async function buildJs() {
  const result = await esbuild.build({
    absWorkingDir: toolsDir,
    entryPoints: {
      milkdown: 'entries/milkdown.js',
      codemirror: 'entries/codemirror.js',
      markdown: 'entries/markdown.js',
      math: 'entries/math.js',
      mermaid: 'entries/mermaid.js',
      paste: 'entries/paste.js',
    },
    // One copy of KaTeX for everyone: Mermaid and remark-math ask for older versions of it.
    alias: { katex: './node_modules/katex' },
    plugins: [stubElk],
    outdir: vendorDir,
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    target: browserTargets,
    minify: true,
    legalComments: 'none', // all licenses are collected in THIRD_PARTY_LICENSES.txt
    chunkNames: 'chunks/[name]-[hash]',
    metafile: true,
    define: {
      'process.env.NODE_ENV': '"production"',
      __VUE_OPTIONS_API__: 'false',
      __VUE_PROD_DEVTOOLS__: 'false',
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
    },
    logLevel: 'warning',
  });
  return result.metafile;
}

// ---------------------------------------------------------------------- CSS

// Crepe's math styles import KaTeX's stylesheet, which is copied on its own instead (see
// buildKatex), so the fonts are served as files and load only when math is shown.
const stubKatexCss = {
  name: 'stub-katex-css',
  setup(build) {
    build.onResolve({ filter: /^katex\/dist\/katex(\.min)?\.css$/ }, () => ({ path: path.join(stubsDir, 'empty.css') }));
  },
};

async function buildCss() {
  const result = await esbuild.build({
    absWorkingDir: toolsDir,
    entryPoints: { milkdown: 'entries/milkdown.css' },
    outdir: vendorDir,
    plugins: [stubKatexCss],
    bundle: true,
    minify: true,
    target: browserTargets,
    metafile: true,
    logLevel: 'warning',
  });
  const css = fs.readFileSync(path.join(vendorDir, 'milkdown.css'), 'utf8');
  if (/@import\s+url\(\s*['"]?https?:/i.test(css) || /url\(\s*['"]?https?:/i.test(css)) {
    throw new Error('milkdown.css refers to an outside server; the app must not load anything from other sites.');
  }
  return result.metafile;
}

// -------------------------------------------------------------------- Fonts

// Each font: the npm package, the CSS files to read @font-face rules from, and a folder name.
// Only the Latin and Latin Extended subsets are kept; browsers download a file only when a
// page uses characters from its range.
const fonts = [
  { id: 'inter', pkg: '@fontsource-variable/inter', css: ['wght.css', 'wght-italic.css'] },
  { id: 'atkinson-hyperlegible-next', pkg: '@fontsource-variable/atkinson-hyperlegible-next', css: ['wght.css', 'wght-italic.css'] },
  { id: 'literata', pkg: '@fontsource-variable/literata', css: ['wght.css', 'wght-italic.css'] },
  { id: 'merriweather', pkg: '@fontsource-variable/merriweather', css: ['wght.css', 'wght-italic.css'] },
  { id: 'jetbrains-mono', pkg: '@fontsource-variable/jetbrains-mono', css: ['wght.css', 'wght-italic.css'] },
  { id: 'fira-code', pkg: '@fontsource-variable/fira-code', css: ['wght.css'] },
  { id: 'ibm-plex-mono', pkg: '@fontsource/ibm-plex-mono', css: ['400.css', '400-italic.css', '700.css', '700-italic.css'] },
  { id: 'opendyslexic', pkg: '@fontsource/opendyslexic', css: ['400.css', '400-italic.css', '700.css', '700-italic.css'] },
];

function buildFonts() {
  emptyDir(fontsDir);
  const out = [
    '/* Self-hosted fonts for the font picker. Generated by tools/build.mjs; do not edit. */',
    '/* Every font here is under the SIL Open Font License 1.1; see each folder\'s LICENSE file. */',
    '',
  ];
  const summary = [];
  for (const font of fonts) {
    const pkgDir = path.join(nodeModules, font.pkg);
    const pkgJson = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
    const target = path.join(fontsDir, font.id);
    fs.mkdirSync(target, { recursive: true });
    fs.copyFileSync(path.join(pkgDir, 'LICENSE'), path.join(target, 'LICENSE'));

    let count = 0;
    for (const cssFile of font.css) {
      const css = fs.readFileSync(path.join(pkgDir, cssFile), 'utf8');
      const blocks = css.matchAll(/\/\*\s*([a-z0-9-]+)\s*\*\/\s*@font-face\s*\{([^}]*)\}/g);
      for (const [, name, body] of blocks) {
        // The comment looks like "inter-latin-ext-wght-normal"; keep latin and latin-ext only.
        const subset = name.slice(font.id.length + 1);
        if (!/^latin(-ext)?-/.test(subset)) continue;
        const woff2 = body.match(/url\(\.\/files\/([^)]+\.woff2)\)/);
        if (!woff2) continue;
        fs.copyFileSync(path.join(pkgDir, 'files', woff2[1]), path.join(target, woff2[1]));
        const cleaned = body
          .replace(/src:[^;]+;/, `src: url(${font.id}/${woff2[1]}) format('woff2');`)
          .split('\n').map((line) => line.trim()).filter(Boolean).join('\n  ');
        out.push(`/* ${name} */`, `@font-face {\n  ${cleaned}\n}`, '');
        count++;
      }
    }
    if (count === 0) throw new Error(`No Latin font files found for ${font.pkg}`);
    summary.push({ font: font.id, package: font.pkg, version: pkgJson.version, files: count, license: pkgJson.license });
  }
  fs.writeFileSync(path.join(fontsDir, 'fonts.css'), out.join('\n'));
  return summary;
}

// -------------------------------------------------------------------- KaTeX

// KaTeX's stylesheet and fonts, for math. Only the WOFF2 fonts are kept: every supported
// browser reads them, and a font is downloaded only when a formula needs it.
function buildKatex() {
  const dist = path.join(nodeModules, 'katex', 'dist');
  const target = path.join(vendorDir, 'katex');
  fs.mkdirSync(path.join(target, 'fonts'), { recursive: true });
  const version = JSON.parse(fs.readFileSync(path.join(nodeModules, 'katex', 'package.json'), 'utf8')).version;
  let fontFaces = 0;
  const css = fs.readFileSync(path.join(dist, 'katex.min.css'), 'utf8').replace(/src:([^;}]+)/g, (_, list) => {
    const woff2 = list.match(/url\((fonts\/[^)]+\.woff2)\)\s*format\(["']woff2["']\)/);
    if (!woff2) throw new Error(`KaTeX: a font has no WOFF2 file: ${list}`);
    fontFaces++;
    return `src:url(${woff2[1]}) format("woff2")`;
  });
  if (/url\(\s*['"]?https?:/i.test(css)) throw new Error('katex.css refers to an outside server.');
  for (const file of fs.readdirSync(path.join(dist, 'fonts'))) {
    if (file.endsWith('.woff2')) fs.copyFileSync(path.join(dist, 'fonts', file), path.join(target, 'fonts', file));
  }
  fs.writeFileSync(path.join(target, 'katex.css'), `/* KaTeX ${version} (MIT). Generated by tools/build.mjs; do not edit. */\n${css}\n`);
  return { version, fontFaces };
}

// -------------------------------------------------------------------- Emoji

// emoji.json for the emoji picker and :shortcode: suggestions. Groups and names come from
// unicode-emoji-json, search words from emojilib, and the :shortcodes: from markdown-it-emoji,
// so the editor suggests the same codes the Read view understands. Emoji newer than 15.1 are
// left out because many systems can't show them yet.
async function buildEmoji() {
  const groups = JSON.parse(fs.readFileSync(path.join(nodeModules, 'unicode-emoji-json', 'data-by-group.json'), 'utf8'));
  const keywords = JSON.parse(fs.readFileSync(path.join(nodeModules, 'emojilib', 'dist', 'emoji-en-US.json'), 'utf8'));
  const { default: shortcodes } = await import(path.join(nodeModules, 'markdown-it-emoji', 'lib', 'data', 'full.mjs'));
  const bare = (s) => s.replace(/\uFE0F/g, '');
  const codesFor = new Map();
  for (const [code, emoji] of Object.entries(shortcodes)) {
    const key = bare(emoji);
    if (!codesFor.has(key)) codesFor.set(key, []);
    codesFor.get(key).push(code);
  }
  let count = 0;
  const out = groups.map((group) => ({
    name: group.name,
    emojis: group.emojis
      .filter((e) => parseFloat(e.emoji_version) <= 15.1)
      .map((e) => {
        count++;
        const codes = codesFor.get(bare(e.emoji)) ?? [];
        const nameWords = new Set(e.name.toLowerCase().split(/\s+/));
        const words = (keywords[e.emoji] ?? keywords[bare(e.emoji)] ?? [])
          .map((w) => w.replace(/_/g, ' '))
          .filter((w) => !codes.includes(w.replace(/ /g, '_')) && !nameWords.has(w))
          .slice(0, 8);
        return [e.emoji, e.name, codes.join(' '), words.join(' ')];
      }),
  }));
  fs.writeFileSync(path.join(vendorDir, 'emoji.json'), JSON.stringify({ groups: out }));
  return count;
}

// ---------------------------------------------------------------- Languages

// languages.js: the names and file extensions of the languages the code editor highlights,
// so the app can pick a language for a file without loading CodeMirror first.
async function buildLanguageList() {
  const { languages } = await import('@codemirror/language-data');
  const list = languages.map((l) => {
    const item = { name: l.name, alias: l.alias, ext: l.extensions };
    if (l.filename) item.file = l.filename.source;
    return item;
  });
  fs.writeFileSync(
    path.join(vendorDir, 'languages.js'),
    `// Generated by tools/build.mjs from @codemirror/language-data; do not edit.\nexport const LANGUAGES = ${JSON.stringify(list)};\n`,
  );
  return list.length;
}

// ----------------------------------------------------------------- Licenses

function packageRootOf(inputPath) {
  // inputPath is relative to tools/, e.g. "node_modules/@milkdown/kit/lib/core/index.js"
  const parts = inputPath.split('/');
  const idx = parts.lastIndexOf('node_modules');
  if (idx === -1) return null;
  const nameParts = parts[idx + 1]?.startsWith('@') ? parts.slice(idx + 1, idx + 3) : parts.slice(idx + 1, idx + 2);
  return path.join(toolsDir, ...parts.slice(0, idx + 1), ...nameParts);
}

function collectLicenses(metafiles, extraPackages = []) {
  const roots = new Set(extraPackages.map((name) => path.join(nodeModules, name)));
  for (const meta of metafiles) {
    for (const input of Object.keys(meta.inputs)) {
      const root = packageRootOf(input);
      if (root) roots.add(root);
    }
  }
  const entries = [];
  for (const root of [...roots].sort()) {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const licenseFile = fs.readdirSync(root).find((f) => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(f));
    const text = licenseFile ? fs.readFileSync(path.join(root, licenseFile), 'utf8').trim() : `License: ${pkg.license ?? 'see package'}`;
    // A few packages leave "license" out of package.json; their license file still says which.
    const license = pkg.license ?? (/Permission is hereby granted, free of charge/.test(text) ? 'MIT' : 'unknown');
    entries.push({ name: pkg.name, version: pkg.version, license, text });
  }
  const body = entries.map((e) => `${'='.repeat(78)}\n${e.name} ${e.version} (${e.license})\n${'='.repeat(78)}\n\n${e.text}\n`).join('\n');
  fs.writeFileSync(
    path.join(vendorDir, 'THIRD_PARTY_LICENSES.txt'),
    `Third-party software bundled in assets/vendor (generated by tools/build.mjs).\n\n${body}`,
  );
  return entries.map(({ name, version, license }) => ({ name, version, license }));
}

// --------------------------------------------------------------------- Main

emptyDir(vendorDir);
const jsMeta = await buildJs();
const cssMeta = await buildCss();
const katexInfo = buildKatex();
const emojiCount = await buildEmoji();
const languageCount = await buildLanguageList();
const fontSummary = buildFonts();
// The emoji data files are copied, not bundled, so they are listed by name.
const packages = collectLicenses([jsMeta, cssMeta], ['unicode-emoji-json', 'emojilib']);

const notMit = packages.filter((p) => !/^(MIT|ISC|BSD-[23]-Clause|Apache-2\.0|0BSD|Unlicense|\(MPL-2\.0 OR Apache-2\.0\)|MPL-2\.0 OR Apache-2\.0)$/i.test(p.license));
fs.writeFileSync(
  path.join(vendorDir, 'versions.json'),
  JSON.stringify({ built: new Date().toISOString(), packages, fonts: fontSummary }, null, 2) + '\n',
);

const sizeOf = (f) => (fs.statSync(path.join(vendorDir, f)).size / 1024).toFixed(0) + ' KB';
console.log('Built assets/vendor:');
for (const f of ['milkdown.js', 'codemirror.js', 'markdown.js', 'math.js', 'mermaid.js', 'paste.js', 'milkdown.css', 'emoji.json', 'languages.js']) {
  console.log(`  ${f.padEnd(16)} ${sizeOf(f)}`);
}
const chunkFiles = fs.readdirSync(path.join(vendorDir, 'chunks'));
const chunkBytes = chunkFiles.reduce((sum, f) => sum + fs.statSync(path.join(vendorDir, 'chunks', f)).size, 0);
console.log(`  chunks/          ${chunkFiles.length} files, ${(chunkBytes / 1024).toFixed(0)} KB`);
console.log(`  katex/           KaTeX ${katexInfo.version}, ${katexInfo.fontFaces} fonts`);
console.log(`Emoji: ${emojiCount}. Code languages: ${languageCount}.`);
console.log(`Bundled ${packages.length} packages; licenses in assets/vendor/THIRD_PARTY_LICENSES.txt`);
if (notMit.length) console.log('Check these licenses:', notMit.map((p) => `${p.name} (${p.license})`).join(', '));
console.log(`Fonts: ${fontSummary.map((f) => `${f.font} (${f.files} files)`).join(', ')}`);
