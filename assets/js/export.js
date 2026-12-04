// Export a document as a web page (one self-contained .html file) or as a PDF (through the
// browser's print dialog, with a table of contents, page breaks and paper size).
import { h, openDialog, errorToast } from './ui.js';
import { buildToc, headingsIn, imagesLoaded, printDocument, renderMarkdown } from './viewer.js';
import { fontById } from './fonts.js';
import { downloadText, fileNameFor } from './files.js';
import { highlightToHtml } from './cm.js';
import { languageOf } from './languages.js';
import { store } from './state.js';

let fieldCount = 0;

function choice(label, name, options, value) {
  const id = `export-${++fieldCount}`;
  const select = h('select', { id, name }, options.map(([v, text]) => h('option', { value: v, selected: v === value, text })));
  return { select, field: h('div', { class: 'field' }, h('label', { for: id, text: label }), select) };
}

function check(label, value, hint = '') {
  const id = `export-${++fieldCount}`;
  const input = h('input', { id, type: 'checkbox', checked: !!value });
  return { input, field: h('div', {}, h('label', { class: 'checkbox', for: id }, input, label), hint ? h('p', { class: 'hint', text: hint }) : null) };
}

/** The Export dialog for an open document: { type, title, content, font, doc }. */
export async function exportDialog(info) {
  const saved = store.get('export', {});
  const isMarkdown = info.type === 'markdown';
  const format = choice('Export as', 'format', [['pdf', 'PDF (print-ready)'], ['html', 'Web page (.html)']], saved.format || 'pdf');
  const toc = check('Add a table of contents at the start', saved.toc ?? false, 'Lists the headings, with links to them.');
  const breaks = choice('Start on a new page', 'breaks', [['', 'Only at page breaks I added'], ['h1', 'Each level-1 heading (# …)'], ['h2', 'Each level-1 and level-2 heading']], saved.breaks || '');
  const paper = choice('Paper', 'paper', [['auto', 'As set in the print dialog'], ['A4', 'A4'], ['Letter', 'US Letter']], saved.paper || 'auto');
  const margins = choice('Margins', 'margins', [['normal', 'Normal'], ['narrow', 'Narrow'], ['wide', 'Wide']], saved.margins || 'normal');
  const pdfOnly = h('div', { class: 'export-pdf' },
    h('div', { class: 'field-row' }, paper.field, margins.field),
    isMarkdown ? breaks.field : null,
    h('p', { class: 'hint', text: 'Your browser’s print dialog opens: choose “Save as PDF” as the printer. Turn off “Headers and footers” there for a clean page.' }));
  const htmlOnly = h('p', { class: 'hint export-html', text: 'One file with everything in it, pictures included. It opens in any browser, also without internet.' });
  const sync = () => {
    pdfOnly.hidden = format.select.value !== 'pdf';
    htmlOnly.hidden = format.select.value !== 'html';
  };
  format.select.addEventListener('change', sync);
  sync();
  if (isMarkdown) {
    breaks.field.append(h('p', { class: 'hint', text: 'Add a page break anywhere with a line that says <!-- pagebreak -->.' }));
  }

  const content = h('div', { class: 'export-dialog' },
    format.field,
    isMarkdown ? toc.field : null,
    pdfOnly,
    htmlOnly);

  return openDialog({
    title: 'Export',
    content,
    buttons: [{ label: 'Cancel', cancel: true }, { label: 'Export', value: 'ok', primary: true }],
    onSubmit: async () => {
      const options = {
        format: format.select.value,
        toc: isMarkdown && toc.input.checked,
        breaks: breaks.select.value,
        paper: paper.select.value,
        margins: margins.select.value,
      };
      store.set('export', options);
      try {
        if (options.format === 'html') await exportHtml(info, options);
        else setTimeout(() => exportPdf(info, options).catch((err) => errorToast(err, 'The document could not be printed.')));
      } catch (err) {
        errorToast(err, 'The export failed.');
        return false;
      }
      return true;
    },
  });
}

/** Print with the export options; the print dialog's "Save as PDF" makes the file. */
export async function exportPdf(info, options = {}) {
  const codeHtml = info.type === 'code' ? await highlightToHtml(info.content, languageOf(info.doc)) : null;
  await printDocument({
    type: info.type,
    title: info.title,
    content: info.content,
    font: info.font,
    toc: !!options.toc,
    breakBefore: options.breaks || '',
    paper: options.paper || 'auto',
    margins: options.margins || 'normal',
    codeHtml,
  });
}

// ------------------------------------------------------------------ HTML

function escapeHtml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

async function toDataUrl(url) {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  if (!blob.type.startsWith('image/')) throw new Error('Not an image');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Pictures from this site (your library's images) go inside the file; others stay links. */
async function embedImages(root) {
  let missing = 0;
  for (const img of root.querySelectorAll('img')) {
    const src = img.getAttribute('src') || '';
    let url;
    try {
      url = new URL(src, document.baseURI);
    } catch {
      continue;
    }
    if (url.origin !== location.origin) continue;
    try {
      img.setAttribute('src', await toDataUrl(url.href));
    } catch {
      missing++;
    }
    img.removeAttribute('loading');
    img.removeAttribute('decoding');
  }
  return missing;
}

/** Remove what only makes sense inside the app: buttons, hover links, diagram code. */
function cleanForExport(root) {
  for (const el of root.querySelectorAll('.code-tools, .header-anchor, details.diagram-code, .diagram-loading, .fm-note')) el.remove();
  for (const el of root.querySelectorAll('[aria-busy]')) el.removeAttribute('aria-busy');
  for (const el of root.querySelectorAll('.img-broken')) el.classList.remove('img-broken');
  for (const a of root.querySelectorAll('a[target]')) a.removeAttribute('target');
}

function page({ title, lang = 'en', font, body }) {
  const family = fontById(font.family).css;
  return `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="MD Editor">
<title>${escapeHtml(title)}</title>
<style>
:root { --doc-font: ${family}; --doc-size: ${Number(font.size) || 17}px; --doc-leading: ${Number(font.line_height) || 1.7}; }
${EXPORT_CSS}
</style>
</head>
<body>
${body}
</body>
</html>
`;
}

export async function exportHtml(info, options = {}) {
  let body;
  if (info.type === 'markdown') {
    const article = h('article', { class: 'md-body' });
    const holder = h('div', { class: 'export-staging', 'aria-hidden': 'true' }, article);
    document.body.append(holder);
    try {
      await renderMarkdown(info.content, article, { math: 'mathml', theme: 'light', waitForDiagrams: true });
      // A [toc] line in the document already shows one.
      if (options.toc && !article.querySelector('nav.toc')) {
        const nav = buildToc(headingsIn(article));
        if (nav) article.prepend(nav);
      }
      await imagesLoaded(article);
      cleanForExport(article);
      const missing = await embedImages(article);
      if (missing) errorToast(new Error(`${missing} picture${missing === 1 ? '' : 's'} could not be added to the file.`));
      body = article.outerHTML;
    } finally {
      holder.remove();
    }
  } else if (info.type === 'code') {
    const code = await highlightToHtml(info.content, languageOf(info.doc));
    body = `<main class="code-page"><p class="code-title">${escapeHtml(info.title)}</p><pre class="code-view">${code}</pre></main>`;
  } else {
    body = `<main class="code-page"><pre class="text-view">${escapeHtml(info.content)}</pre></main>`;
  }
  const html = page({ title: info.title, font: info.font, body });
  downloadText(html, fileNameFor(info.title, 'html'), 'text/html');
}

// ------------------------------------------------------------------ Copy as formatted text

/**
 * Copy a Markdown document as formatted text, for an email, Word or Google Docs: headings,
 * lists, links, tables and code keep their look, and diagrams become pictures. Plain-text
 * places get the Markdown itself. Call it straight from a click: browsers only let a page
 * write to the clipboard while it handles one. Resolves true when the text was copied.
 */
export function copyFormatted(info) {
  const rendered = renderForClipboard(info);
  rendered.catch(() => {});
  const blob = (key, type) => rendered.then((r) => new Blob([r[key]], { type }));
  let item = null;
  try {
    if (window.ClipboardItem && navigator.clipboard?.write) {
      item = new ClipboardItem({ 'text/html': blob('html', 'text/html'), 'text/plain': blob('text', 'text/plain') });
    }
  } catch {
    item = null; // This browser doesn't take promises in a ClipboardItem.
  }
  if (!item) return rendered.then(copyWithEvent);
  return navigator.clipboard.write([item]).then(() => true, async () => copyWithEvent(await rendered));
}

/** The older way to put formatted text on the clipboard: answer the copy event ourselves. */
function copyWithEvent({ html, text }) {
  let done = false;
  const onCopy = (e) => {
    e.clipboardData.setData('text/html', html);
    e.clipboardData.setData('text/plain', text);
    e.preventDefault();
    done = true;
  };
  document.addEventListener('copy', onCopy, true);
  try {
    document.execCommand('copy');
  } catch {
    done = false;
  } finally {
    document.removeEventListener('copy', onCopy, true);
  }
  return done;
}

async function renderForClipboard(info) {
  const article = h('article', { class: 'md-body' });
  const holder = h('div', { class: 'export-staging', 'aria-hidden': 'true' }, article);
  document.body.append(holder);
  try {
    await renderMarkdown(info.content, article, { math: 'mathml', theme: 'light', waitForDiagrams: true });
    await imagesLoaded(article);
    cleanForExport(article);
    for (const el of article.querySelectorAll('.code-lang')) el.remove();
    // Email and Word drop check boxes; a ☐ or ☑ says the same.
    for (const box of article.querySelectorAll('input[type="checkbox"]')) box.replaceWith(box.checked ? '☑ ' : '☐ ');
    await diagramsToPictures(article);
    await embedImages(article);
    inlineStyles(article);
    return { html: `<div>${article.innerHTML}</div>`, text: info.content };
  } finally {
    holder.remove();
  }
}

/** Diagrams (SVG) as PNG pictures, which email and Word show. A diagram that can't be drawn stays SVG. */
async function diagramsToPictures(root) {
  for (const svg of root.querySelectorAll('.diagram svg')) {
    try {
      const box = svg.getBoundingClientRect();
      const width = Math.round(box.width);
      const height = Math.round(box.height);
      if (!width || !height) continue;
      const copy = svg.cloneNode(true);
      copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      copy.setAttribute('width', String(width));
      copy.setAttribute('height', String(height));
      const img = new Image();
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
      await img.decode();
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = width * scale;
      canvas.height = height * scale;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      svg.replaceWith(h('img', { src: canvas.toDataURL('image/png'), width: String(width), height: String(height), alt: 'Diagram' }));
    } catch {
      // A browser that won't draw this SVG on a canvas: the SVG stays (Word shows it; email may not).
    }
  }
}

// Styles written on each element, since email programs and word processors drop style sheets.
const MONO = 'Menlo, Consolas, "Courier New", monospace';
const CLIPBOARD_STYLES = [
  ['h1', 'font-size:2em;font-weight:600;line-height:1.25;margin:0.8em 0 0.5em'],
  ['h2', 'font-size:1.5em;font-weight:600;line-height:1.25;margin:0.8em 0 0.5em'],
  ['h3', 'font-size:1.25em;font-weight:600;line-height:1.3;margin:0.8em 0 0.4em'],
  ['h4, h5', 'font-size:1em;font-weight:600;margin:0.8em 0 0.4em'],
  ['h6', 'font-size:0.9em;font-weight:600;color:#59616b;margin:0.8em 0 0.4em'],
  ['p, dl, details, figure', 'margin:0 0 1em'],
  ['ul, ol', 'margin:0 0 1em;padding-left:1.8em'],
  ['li > ul, li > ol', 'margin:0.25em 0 0'],
  ['a', 'color:#0969da'],
  ['blockquote', 'margin:0 0 1em;padding:0 1em;color:#59616b;border-left:4px solid #cdd2d9'],
  ['code', `font-family:${MONO};font-size:0.9em;background:#f4f5f7;padding:0.1em 0.3em;border-radius:4px`],
  ['pre', `margin:0 0 1em;padding:12px 14px;background:#f4f5f7;border-radius:6px;font-family:${MONO};font-size:0.9em;line-height:1.45;white-space:pre-wrap`],
  ['pre code', 'background:none;padding:0;font-size:1em;border-radius:0'],
  ['table', 'border-collapse:collapse;margin:0 0 1em'],
  ['th', 'border:1px solid #cdd2d9;padding:6px 12px;background:#f3f4f6;font-weight:600;text-align:left'],
  ['td', 'border:1px solid #cdd2d9;padding:6px 12px'],
  ['img', 'max-width:100%;height:auto'],
  ['hr', 'border:0;border-top:2px solid #e3e6ea;margin:1.5em 0'],
  ['mark', 'background:#fff1a8'],
  ['.markdown-alert', 'margin:0 0 1em;padding:0.5em 1em;border-left:4px solid #2f6feb'],
  ['.markdown-alert-tip', 'border-left-color:#1a7f37'],
  ['.markdown-alert-important', 'border-left-color:#8250df'],
  ['.markdown-alert-warning', 'border-left-color:#9a6700'],
  ['.markdown-alert-caution', 'border-left-color:#cf222e'],
  ['.markdown-alert-title', 'font-weight:600;margin:0 0 4px'],
  ['.markdown-alert-title svg', 'display:none'],
  ['.toc, .fm-card', 'margin:0 0 1.5em;padding:10px 16px;border:1px solid #e3e6ea;border-radius:8px;background:#f9fafb'],
  ['.footnotes', 'font-size:0.9em;color:#59616b'],
  ['.math-display, .math-paragraph, .diagram', 'display:block;margin:1em 0;text-align:center'],
  ['.hljs-keyword, .hljs-selector-tag, .hljs-doctag, .hljs-template-tag, .tok-keyword', 'color:#cf222e'],
  ['.hljs-string, .hljs-regexp, .hljs-template-variable, .tok-string', 'color:#0a3069'],
  ['.hljs-number, .hljs-literal, .hljs-symbol, .tok-number', 'color:#0550ae'],
  ['.hljs-comment, .hljs-quote, .tok-comment', 'color:#6e7781;font-style:italic'],
  ['.hljs-title, .hljs-section, .tok-function', 'color:#8250df'],
  ['.hljs-title.class_, .hljs-type, .hljs-built_in, .tok-type', 'color:#953800'],
  ['.hljs-attr, .hljs-attribute, .hljs-property, .hljs-selector-class, .hljs-selector-id, .tok-property', 'color:#0550ae'],
  ['.hljs-name, .hljs-tag, .hljs-selector-pseudo, .tok-tag', 'color:#116329'],
  ['.hljs-meta, .tok-meta', 'color:#6e7781'],
  ['.hljs-addition', 'color:#116329;background:#dafbe1'],
  ['.hljs-deletion', 'color:#82071e;background:#ffebe9'],
  ['.hljs-emphasis', 'font-style:italic'],
  ['.hljs-strong', 'font-weight:700'],
];

function inlineStyles(root) {
  for (const [selector, css] of CLIPBOARD_STYLES) {
    for (const el of root.querySelectorAll(selector)) {
      const own = el.getAttribute('style');
      el.setAttribute('style', own ? `${own};${css}` : css);
    }
  }
}

// The stylesheet inside exported pages: light colors, readable on screen and on paper.
const EXPORT_CSS = `
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; background: #fff; color: #1f2328; }
.md-body, .code-page { max-width: 820px; margin: 0 auto; padding: 48px 32px 80px; }
.md-body { font-family: var(--doc-font); font-size: var(--doc-size); line-height: var(--doc-leading); overflow-wrap: break-word; }
.md-body > :first-child { margin-top: 0; }
.md-body h1, .md-body h2, .md-body h3, .md-body h4, .md-body h5, .md-body h6 { margin: 1.6em 0 0.6em; font-weight: 680; line-height: 1.25; }
.md-body h1 { font-size: 2em; padding-bottom: 0.25em; border-bottom: 1px solid #e3e6ea; }
.md-body h2 { font-size: 1.5em; padding-bottom: 0.25em; border-bottom: 1px solid #e3e6ea; }
.md-body h3 { font-size: 1.25em; }
.md-body h4 { font-size: 1.05em; }
.md-body h5 { font-size: 0.95em; }
.md-body h6 { font-size: 0.9em; color: #59616b; }
.md-body p, .md-body ul, .md-body ol, .md-body blockquote, .md-body table, .md-body pre, .md-body dl, .md-body details, .md-body figure { margin: 0 0 1em; }
.md-body ul, .md-body ol { padding-left: 1.8em; }
.md-body li + li { margin-top: 0.25em; }
.md-body li > ul, .md-body li > ol { margin: 0.25em 0 0; }
.md-body .task-list-item { list-style: none; }
.md-body .task-list-item input { margin: 0 0.45em 0 -1.4em; vertical-align: -1px; }
.md-body .contains-task-list { padding-left: 1.6em; }
.md-body a { color: #0969da; text-underline-offset: 2px; }
.md-body blockquote { margin-left: 0; padding: 0 1em; color: #59616b; border-left: 4px solid #cdd2d9; }
.md-body hr { height: 0; margin: 2em 0; border: 0; border-top: 2px solid #e3e6ea; }
.md-body img { max-width: 100%; height: auto; border-radius: 4px; }
.md-body table { border-collapse: collapse; display: block; width: max-content; max-width: 100%; overflow: auto; font-size: 0.94em; }
.md-body th, .md-body td { padding: 6px 13px; border: 1px solid #cdd2d9; }
.md-body th { background: #f3f4f6; font-weight: 650; }
.md-body tr:nth-child(2n) td { background: #f9fafb; }
.md-body code { padding: 0.15em 0.35em; border-radius: 4px; background: #f4f5f7; font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.86em; }
.md-body pre { position: relative; padding: 14px 16px; border-radius: 8px; background: #f4f5f7; overflow: auto; font-size: 0.86em; line-height: 1.5; }
.md-body pre code { padding: 0; background: none; font-size: inherit; white-space: pre; }
.md-body .code-lang { position: absolute; top: 6px; right: 10px; color: #8a919a; font: 11px/1 system-ui, sans-serif; text-transform: lowercase; }
.md-body mark { background: #fff1a8; }
.md-body details > summary { cursor: pointer; font-weight: 600; }
.md-body .footnotes { font-size: 0.88em; color: #59616b; }
.md-body .markdown-alert { margin: 0 0 1em; padding: 0.5em 1em; border-left: 4px solid var(--alert-color, #2f6feb); }
.md-body .markdown-alert > :last-child { margin-bottom: 0; }
.md-body .markdown-alert-title { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; color: var(--alert-color); font-weight: 600; }
.md-body .markdown-alert-title svg { fill: currentColor; width: 16px; height: 16px; }
.md-body .markdown-alert-note { --alert-color: #2f6feb; }
.md-body .markdown-alert-tip { --alert-color: #1a7f37; }
.md-body .markdown-alert-important { --alert-color: #8250df; }
.md-body .markdown-alert-warning { --alert-color: #9a6700; }
.md-body .markdown-alert-caution { --alert-color: #cf222e; }
.fm-card { margin: 0 0 1.5em; padding: 12px 16px; border: 1px solid #e3e6ea; border-radius: 8px; background: #f9fafb; font-size: 0.9em; }
.fm-card .fm-title { margin: 0 0 4px; font-size: 1.15em; font-weight: 650; }
.fm-card .fm-line { display: flex; flex-wrap: wrap; gap: 10px; color: #59616b; }
.fm-card table { margin: 8px 0 0; }
.toc { margin: 0 0 2em; padding: 14px 20px; border: 1px solid #e3e6ea; border-radius: 8px; background: #f9fafb; }
.toc .toc-title { margin: 0 0 6px; font-weight: 650; }
.toc ul { margin: 0; padding-left: 1.2em; list-style: none; }
.toc > ul { padding-left: 0; }
.toc li { margin: 3px 0; }
.toc a { color: inherit; text-decoration: none; }
.toc a:hover { text-decoration: underline; }
.math-display, .math-paragraph { display: block; margin: 1em 0; text-align: center; overflow-x: auto; }
.katex-display { display: block; margin: 0; text-align: center; }
math[display="block"] { margin: 0.5em 0; }
/* A font with math tables draws big integrals and sums; every system has one of these. */
math { font-family: "STIX Two Math", "Cambria Math", "Latin Modern Math", "Noto Sans Math", math; font-size: 1.1em; }
.diagram { margin: 1.2em 0; text-align: center; }
.diagram svg { max-width: 100%; height: auto; }
.diagram-error { color: #cf222e; text-align: left; white-space: pre-wrap; }
.page-break { height: 0; margin: 0; border: 0; }
.hljs-keyword, .hljs-selector-tag, .hljs-doctag, .hljs-template-tag { color: #cf222e; }
.hljs-string, .hljs-regexp, .hljs-template-variable { color: #0a3069; }
.hljs-number, .hljs-literal, .hljs-variable.constant_, .hljs-symbol { color: #0550ae; }
.hljs-comment, .hljs-quote { color: #6e7781; font-style: italic; }
.hljs-title, .hljs-title.function_, .hljs-section { color: #8250df; }
.hljs-title.class_, .hljs-type, .hljs-built_in { color: #953800; }
.hljs-attr, .hljs-attribute, .hljs-property, .hljs-selector-class, .hljs-selector-id { color: #0550ae; }
.hljs-name, .hljs-tag, .hljs-selector-pseudo { color: #116329; }
.hljs-meta, .hljs-meta .hljs-keyword { color: #6e7781; }
.hljs-addition { color: #116329; background: #dafbe1; }
.hljs-deletion { color: #82071e; background: #ffebe9; }
.hljs-emphasis { font-style: italic; }
.hljs-strong { font-weight: 700; }
.code-page .code-title { margin: 0 0 10px; color: #59616b; font: 600 14px/1.4 system-ui, sans-serif; }
.code-view, .text-view { margin: 0; padding: 16px 18px; border: 1px solid #e3e6ea; border-radius: 8px; background: #fbfbfc; font: 13px/1.55 "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 4; }
.tok-keyword { color: #cf222e; } .tok-string { color: #0a3069; } .tok-number { color: #0550ae; }
.tok-comment { color: #6e7781; font-style: italic; } .tok-function { color: #8250df; } .tok-type { color: #953800; }
.tok-property { color: #0550ae; } .tok-tag { color: #116329; } .tok-meta { color: #6e7781; }
.tok-heading { color: #0550ae; font-weight: 700; } .tok-link { color: #0969da; } .tok-quote { color: #57606a; }
.tok-inserted { color: #116329; } .tok-deleted { color: #82071e; } .tok-invalid { color: #cf222e; }
.tok-strong { font-weight: 700; } .tok-emphasis { font-style: italic; } .tok-strike { text-decoration: line-through; }
@media print {
  .md-body, .code-page { max-width: none; padding: 0; }
  .page-break { break-after: page; }
  pre, table, img, figure, .markdown-alert, .katex-display { break-inside: avoid; }
  h1, h2, h3, h4 { break-after: avoid; }
}
`;
