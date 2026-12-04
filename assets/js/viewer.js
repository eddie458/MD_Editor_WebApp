// The Markdown viewer: markdown-it with GitHub-style extras, math (KaTeX), diagrams (Mermaid),
// highlight.js for code blocks, and DOMPurify so a document can never run scripts. Also prints
// documents.
import { applyFont } from './fonts.js';
import { copyText, h } from './ui.js';
import { icon } from './icons.js';
import { mathPlugin, renderMath } from './math.js';
import { diagramPlaceholder, renderDiagrams } from './diagrams.js';

let libPromise = null;
let renderer = null;

function loadLib() {
  libPromise ??= import('../vendor/markdown.js');
  return libPromise;
}

/** Heading IDs like GitHub's: lower case, letters and numbers kept, spaces become dashes. */
function slugify(text) {
  return String(text).trim().toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

// [toc] or [[toc]] on a line of its own: a table of contents. <!-- pagebreak -->, \pagebreak or
// \newpage: a page break when printing. The visual editor saves [toc] as \[toc] and \pagebreak
// as \\pagebreak (escaped, so they stay text there); those count too.
const TOC_LINE = /^\\?\[(?:\\?\[)?toc\\?\](?:\\?\])?$/i;
const BREAK_LINE = /^(?:<!--\s*(?:page-?break|new-?page)\s*-->|\\{1,2}(?:pagebreak|newpage))$/i;

function markerBlock(state, startLine, endLine, silent) {
  if (state.sCount[startLine] - state.blkIndent >= 4) return false;
  const line = state.src.slice(state.bMarks[startLine] + state.tShift[startLine], state.eMarks[startLine]).trim();
  const kind = TOC_LINE.test(line) ? 'toc_marker' : BREAK_LINE.test(line) ? 'page_break' : null;
  if (!kind) return false;
  if (silent) return true;
  const token = state.push(kind, 'div', 0);
  token.block = true;
  token.map = [startLine, startLine + 1];
  state.line = startLine + 1;
  return true;
}

function markersPlugin(md) {
  md.block.ruler.before('html_block', 'markers', markerBlock, { alt: ['paragraph', 'reference', 'blockquote'] });
  md.renderer.rules.toc_marker = () => '<nav class="toc" data-toc="marker"></nav>\n';
  md.renderer.rules.page_break = () => '<div class="page-break" role="separator" aria-label="Page break"></div>\n';
}

/** ```mermaid blocks become diagrams and ```math blocks formulas; other code is highlighted. */
function fencePlugin(md) {
  const fallback = md.renderer.rules.fence;
  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const language = token.info.trim().split(/\s+/)[0].toLowerCase();
    if (language === 'mermaid') return diagramPlaceholder(md.utils.escapeHtml(token.content));
    if (language === 'math') return `<div class="math-display">${md.utils.escapeHtml(token.content.trim())}</div>\n`;
    return fallback(tokens, idx, options, env, self);
  };
}

async function getRenderer() {
  const lib = await loadLib();
  if (!renderer) {
    const md = lib.MarkdownIt({
      html: true,
      linkify: true,
      typographer: false,
      highlight(code, info) {
        const language = String(info || '').trim().split(/\s+/)[0].toLowerCase();
        if (language && lib.hljs.getLanguage(language)) {
          try {
            return lib.hljs.highlight(code, { language, ignoreIllegals: true }).value;
          } catch {
            // Fall back to plain text.
          }
        }
        return '';
      },
    });
    md.use(mathPlugin)
      .use(markersPlugin)
      .use(fencePlugin)
      .use(lib.footnote)
      .use(lib.taskLists, { enabled: false })
      .use(lib.emoji)
      .use(lib.githubAlerts)
      .use(lib.anchor, {
        slugify,
        permalink: lib.anchor.permalink.linkInsideHeader({ symbol: '#', placement: 'after', ariaHidden: true }),
      });
    renderer = { md, lib };
  }
  return renderer;
}

const FRONT_MATTER = /^---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/;

export function splitFrontMatter(source) {
  const match = FRONT_MATTER.exec(source);
  if (!match) return { frontMatter: null, body: source };
  return { frontMatter: match[1], body: source.slice(match[0].length) };
}

/**
 * The front matter exactly as written (fences and the blank lines after it included) and the
 * rest, so an editor that does not understand front matter can leave it untouched.
 */
export function splitFrontMatterBlock(source) {
  const match = FRONT_MATTER.exec(source);
  if (!match) return { block: '', yaml: null, body: source };
  const rest = source.slice(match[0].length);
  const gap = /^(?:[ \t]*\n)*/.exec(rest)[0];
  return { block: match[0] + gap, yaml: match[1], body: rest.slice(gap.length) };
}

/** The front matter card shown above a document. */
export async function frontMatterElement(yaml) {
  const lib = await loadLib();
  return frontMatterCard(yaml, lib.parseYaml);
}

function valueText(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function frontMatterCard(raw, parseYaml) {
  let data = null;
  try {
    data = parseYaml(raw);
  } catch {
    data = null;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return h('div', { class: 'fm-card' },
      h('details', {}, h('summary', { text: 'Front matter' }), h('pre', { text: raw })));
  }
  const tags = Array.isArray(data.tags) ? data.tags : typeof data.tags === 'string' ? data.tags.split(/[,\s]+/) : [];
  const line = h('div', { class: 'fm-line' });
  if (data.date) line.append(h('span', { text: valueText(data.date) }));
  if (data.author) line.append(h('span', { text: valueText(data.author) }));
  for (const tag of tags.filter(Boolean)) line.append(h('span', { class: 'tag-chip', text: `#${valueText(tag)}` }));
  const rows = Object.entries(data).map(([key, value]) => h('tr', {}, h('th', { text: key }), h('td', { text: valueText(value) })));
  return h('div', { class: 'fm-card' },
    data.title ? h('p', { class: 'fm-title', text: valueText(data.title) }) : null,
    line.childElementCount ? line : null,
    data.description ? h('p', { class: 'muted', text: valueText(data.description) }) : null,
    h('details', {}, h('summary', { text: 'Front matter' }), h('table', {}, h('tbody', {}, rows))));
}

function enhance(root) {
  for (const link of root.querySelectorAll('a[href]')) {
    const href = link.getAttribute('href');
    if (href.startsWith('#')) continue;
    try {
      const url = new URL(href, document.baseURI);
      if (url.origin !== location.origin || url.protocol === 'mailto:' || url.protocol === 'tel:') {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }
    } catch {
      // Leave odd links alone.
    }
  }
  for (const img of root.querySelectorAll('img')) {
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('error', () => {
      img.classList.add('img-broken');
      img.title = `Image not found: ${img.getAttribute('src') || ''}`;
    }, { once: true });
  }
  for (const pre of root.querySelectorAll('pre')) {
    const code = pre.querySelector(':scope > code');
    if (!code) continue;
    code.classList.add('hljs');
    const language = [...code.classList].find((c) => c.startsWith('language-'))?.slice(9);
    if (language && !pre.classList.contains('diagram-source')) pre.append(h('span', { class: 'code-lang', text: language }));
    const copy = h('button', { type: 'button', class: 'copy-code', text: 'Copy' });
    copy.addEventListener('click', async () => {
      const ok = await copyText(code.textContent);
      copy.textContent = ok ? 'Copied' : 'Copy failed';
      setTimeout(() => { copy.textContent = 'Copy'; }, 1500);
    });
    const picture = h('button', { type: 'button', class: 'copy-code', title: 'Copy as a picture', 'aria-label': 'Copy as a picture' }, icon('image', 14));
    picture.addEventListener('click', async () => {
      const { copyCodeBlockImage } = await import('./codeimage.js');
      copyCodeBlockImage(code, language);
    });
    pre.append(h('div', { class: 'code-tools' }, picture, copy));
  }
}

/** The text of a heading, without its # link. */
function headingText(el) {
  const clone = el.cloneNode(true);
  for (const extra of clone.querySelectorAll('.header-anchor')) extra.remove();
  return clone.textContent.replace(/\s+/g, ' ').trim();
}

/** The headings of a rendered document, in order: { level, text, id, el }. */
export function headingsIn(root) {
  return [...root.querySelectorAll('h1, h2, h3, h4, h5, h6')]
    .filter((el) => !el.closest('.fm-card, nav.toc, .footnotes'))
    .map((el) => ({ level: Number(el.tagName[1]), text: headingText(el), id: el.id, el }));
}

/** A nested list of links to the headings (levels 1 to maxLevel). */
export function buildToc(headings, { maxLevel = 3, title = 'Contents' } = {}) {
  const items = headings.filter((x) => x.level <= maxLevel && x.id && x.text);
  if (!items.length) return null;
  const top = h('ul');
  const stack = [{ level: 0, li: null }];
  for (const item of items) {
    while (stack.length > 1 && item.level <= stack[stack.length - 1].level) stack.pop();
    const parent = stack[stack.length - 1];
    let list = top;
    if (parent.li) {
      list = parent.li.querySelector(':scope > ul');
      if (!list) {
        list = h('ul');
        parent.li.append(list);
      }
    }
    const li = h('li', {}, h('a', { href: `#${item.id}`, text: item.text }));
    list.append(li);
    stack.push({ level: item.level, li });
  }
  return h('nav', { class: 'toc', 'aria-label': title }, h('p', { class: 'toc-title', text: title }), top);
}

function fillTocMarkers(root) {
  const markers = root.querySelectorAll('nav.toc[data-toc="marker"]');
  if (!markers.length) return;
  const toc = buildToc(headingsIn(root));
  for (const marker of markers) {
    if (toc) marker.replaceWith(toc.cloneNode(true));
    else marker.remove();
  }
}

const PURIFY = {
  ADD_ATTR: ['target'],
  FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select'],
  RETURN_DOM_FRAGMENT: true,
};

/**
 * Pictures from a folder on the computer (a document opened from a folder or .zip): their
 * links become blob: URLs before the page is shown, so the browser never asks the server for
 * them. `resolve(src)` resolves with a URL, or null to leave the link alone.
 */
async function showLocalImages(root, resolve) {
  await Promise.all([...root.querySelectorAll('img[src]')].map(async (img) => {
    const url = await resolve(img.getAttribute('src')).catch(() => null);
    if (url) img.setAttribute('src', url);
  }));
}

/**
 * Render Markdown into `target` (replacing what was there). Diagrams are drawn after the rest
 * appears, unless `waitForDiagrams` (printing, exports). `math`: 'htmlAndMathml' on screen,
 * 'mathml' for HTML exports; `theme` picks the diagram colors. `resolveImage` shows pictures
 * from a folder on the computer (see showLocalImages).
 */
export async function renderMarkdown(source, target, { math = 'htmlAndMathml', theme = null, waitForDiagrams = false, resolveImage = null } = {}) {
  const { md, lib } = await getRenderer();
  const { frontMatter, body } = splitFrontMatter(source);
  const fragment = lib.DOMPurify.sanitize(md.render(body), PURIFY);
  if (resolveImage) await showLocalImages(fragment, resolveImage);
  enhance(fragment);
  fillTocMarkers(fragment);
  await renderMath(fragment, { output: math });
  target.replaceChildren();
  if (frontMatter !== null) target.append(frontMatterCard(frontMatter, lib.parseYaml));
  target.append(fragment);
  const drawing = renderDiagrams(target, theme ? { theme } : {});
  if (waitForDiagrams) await drawing;
  else drawing.catch(() => {});
}

/** Wait (up to `ms`) for the images in `root` to load, so a printout or export has them. */
export async function imagesLoaded(root, ms = 4000) {
  const images = [...root.querySelectorAll('img')];
  for (const img of images) img.loading = 'eager';
  await Promise.race([
    Promise.all(images.map((img) => (img.complete ? null : new Promise((r) => {
      img.addEventListener('load', r, { once: true });
      img.addEventListener('error', r, { once: true });
    })))),
    new Promise((r) => setTimeout(r, ms)),
  ]);
}

/** Make in-page links (#heading, footnotes) scroll inside `container` instead of changing the URL. */
export function handleAnchorClicks(container) {
  container.addEventListener('click', (e) => {
    const link = e.target.closest?.('a[href^="#"]');
    if (!link || !container.contains(link)) return;
    e.preventDefault();
    let id = link.getAttribute('href').slice(1);
    try {
      id = decodeURIComponent(id);
    } catch {
      // Use it as it is.
    }
    const target = id && (container.querySelector(`[id="${CSS.escape(id)}"]`) || container.querySelector(`[name="${CSS.escape(id)}"]`));
    target?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
}

/**
 * Print a document on its own (the app around it is hidden while printing). This is also how
 * a PDF is made: the browser's print dialog can save as PDF.
 * options: toc (add a table of contents), breakBefore ('' | 'h1' | 'h2': start those headings
 * on a new page), paper ('auto' | 'A4' | 'Letter'), margins ('normal' | 'narrow' | 'wide'),
 * codeHtml (highlighted HTML for a code file).
 */
export async function printDocument({ type, title, content, font, toc = false, breakBefore = '', paper = 'auto', margins = 'normal', codeHtml = null }) {
  const root = document.getElementById('print-root');
  root.replaceChildren();
  applyFont(root, font);
  const margin = { narrow: '10mm', normal: '18mm', wide: '25mm' }[margins] || '18mm';
  const size = paper === 'A4' || paper === 'Letter' ? `size: ${paper};` : '';
  root.append(h('style', { text: `@page { ${size} margin: ${margin}; }` }));
  root.dataset.breakBefore = breakBefore;
  if (type === 'markdown') {
    const article = h('article', { class: 'md-body' });
    root.append(article);
    await renderMarkdown(content, article, { theme: 'light', waitForDiagrams: true });
    // A [toc] line in the document already shows one.
    if (toc && !article.querySelector('nav.toc')) {
      const nav = buildToc(headingsIn(article));
      if (nav) {
        nav.classList.add('toc-print');
        article.prepend(nav);
      }
    }
    await imagesLoaded(article);
  } else if (codeHtml) {
    const pre = h('pre', { class: 'text-view code-view' });
    pre.innerHTML = codeHtml;
    root.append(pre);
  } else {
    root.append(h('pre', { class: 'text-view', text: content }));
  }
  const previousTitle = document.title;
  const previousTheme = document.documentElement.dataset.theme;
  document.title = title || previousTitle;
  // Print in light colors whatever the app's theme.
  document.documentElement.dataset.theme = 'light';
  document.body.classList.add('printing');
  const cleanUp = () => {
    document.body.classList.remove('printing');
    document.documentElement.dataset.theme = previousTheme;
    root.replaceChildren();
    delete root.dataset.breakBefore;
    document.title = previousTitle;
  };
  window.addEventListener('afterprint', cleanUp, { once: true });
  window.print();
}
