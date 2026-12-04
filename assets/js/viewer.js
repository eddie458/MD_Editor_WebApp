// The Markdown viewer: markdown-it with GitHub-style extras, highlight.js for code blocks,
// and DOMPurify so a document can never run scripts. Also prints documents.
import { applyFont } from './fonts.js';
import { copyText, h } from './ui.js';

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
    md.use(lib.footnote)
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
    if (language) pre.append(h('span', { class: 'code-lang', text: language }));
    const button = h('button', { type: 'button', class: 'copy-code', text: 'Copy' });
    button.addEventListener('click', async () => {
      const ok = await copyText(code.textContent);
      button.textContent = ok ? 'Copied' : 'Copy failed';
      setTimeout(() => { button.textContent = 'Copy'; }, 1500);
    });
    pre.append(button);
  }
}

const PURIFY = {
  ADD_ATTR: ['target'],
  FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select'],
  RETURN_DOM_FRAGMENT: true,
};

/** Render Markdown into `target` (replacing what was there). */
export async function renderMarkdown(source, target) {
  const { md, lib } = await getRenderer();
  const { frontMatter, body } = splitFrontMatter(source);
  const fragment = lib.DOMPurify.sanitize(md.render(body), PURIFY);
  enhance(fragment);
  target.replaceChildren();
  if (frontMatter !== null) target.append(frontMatterCard(frontMatter, lib.parseYaml));
  target.append(fragment);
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

/** Print a document on its own (the app around it is hidden while printing). */
export async function printDocument({ type, title, content, font }) {
  const root = document.getElementById('print-root');
  root.replaceChildren();
  applyFont(root, font);
  if (type === 'markdown') {
    const article = h('article', { class: 'md-body' });
    root.append(article);
    await renderMarkdown(content, article);
    const images = [...article.querySelectorAll('img')];
    for (const img of images) img.loading = 'eager';
    await Promise.race([
      Promise.all(images.map((img) => (img.complete ? null : new Promise((r) => {
        img.addEventListener('load', r, { once: true });
        img.addEventListener('error', r, { once: true });
      })))),
      new Promise((r) => setTimeout(r, 3000)),
    ]);
  } else {
    root.append(h('pre', { class: 'text-view', text: content }));
  }
  const previousTitle = document.title;
  document.title = title || previousTitle;
  document.body.classList.add('printing');
  const cleanUp = () => {
    document.body.classList.remove('printing');
    root.replaceChildren();
    document.title = previousTitle;
  };
  window.addEventListener('afterprint', cleanUp, { once: true });
  window.print();
}
