// Paste as Markdown: HTML on the clipboard (from a web page, Word or Google Docs) becomes
// Markdown, with headings, lists, links, tables and code blocks kept.

let libPromise = null;
let service = null;

function loadLib() {
  libPromise ??= import('../vendor/paste.js');
  return libPromise;
}

/** Load the converter ahead of time, so the first paste isn't delayed. */
export function preloadPaste() {
  loadLib().catch(() => {});
}

// Tags that make HTML worth converting; anything else is pasted as plain text.
const RICH = 'a[href], b, strong, i, em, u, s, del, strike, h1, h2, h3, h4, h5, h6, ul, ol, li, table, img, pre, code, blockquote, hr, sup, sub, mark';

/**
 * Should a paste with this clipboard data be converted? Not when it was copied inside an
 * editor (ProseMirror or VS Code put their own data on the clipboard) or holds no formatting.
 */
export function wantsConversion(data) {
  const html = data?.getData('text/html');
  if (!html) return false;
  if (/data-pm-slice/.test(html) || data.types.includes('vscode-editor-data')) return false;
  return true;
}

function richDocument(doc) {
  if (doc.querySelector(RICH)) return true;
  // Google Docs and Word mark bold and italic with styles.
  return [...doc.querySelectorAll('span[style]')].some((s) => /font-weight:\s*(bold|[6-9]00)|font-style:\s*italic/i.test(s.getAttribute('style')));
}

/** Turn the odd markup of word processors into plain HTML elements. */
function tidy(doc) {
  for (const el of doc.querySelectorAll('script, style, meta, link, title, noscript, template, iframe, object, embed, svg, o\\:p, xml')) el.remove();
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_COMMENT);
  const comments = [];
  while (walker.nextNode()) comments.push(walker.currentNode);
  for (const comment of comments) comment.remove();
  // Google Docs wraps everything in <b style="font-weight:normal" id="docs-internal-guid-…">.
  for (const b of doc.querySelectorAll('b[id^="docs-internal-guid"]')) b.replaceWith(...b.childNodes);
  for (const span of doc.querySelectorAll('span[style]')) {
    const style = span.getAttribute('style') || '';
    let node = span;
    const wrap = (tag) => {
      const el = doc.createElement(tag);
      node.replaceWith(el);
      el.append(node);
      node = el;
    };
    if (/font-weight:\s*(bold|[6-9]00)/i.test(style)) wrap('strong');
    if (/font-style:\s*italic/i.test(style)) wrap('em');
    if (/text-decoration[^;]*line-through/i.test(style)) wrap('del');
    if (/font-family:[^;]*(courier|consolas|monaco|menlo|monospace)/i.test(style) && !span.closest('pre')) wrap('code');
  }
  // Headings are bold already (Google Docs and Word mark them so): no **…** inside them.
  for (const bold of doc.querySelectorAll('h1 strong, h1 b, h2 strong, h2 b, h3 strong, h3 b, h4 strong, h4 b, h5 strong, h5 b, h6 strong, h6 b')) {
    bold.replaceWith(...bold.childNodes);
  }
  // A list item that holds one paragraph is just that text (otherwise the list gets blank lines).
  for (const li of doc.querySelectorAll('li')) {
    const paragraphs = [...li.children].filter((el) => el.tagName === 'P');
    if (paragraphs.length === 1) paragraphs[0].replaceWith(...paragraphs[0].childNodes);
  }
  // A table without a header row (Google Docs, Word): its first row becomes the header.
  for (const table of doc.querySelectorAll('table')) {
    if (table.querySelector('th, thead')) continue;
    const first = table.querySelector('tr');
    if (!first) continue;
    for (const td of [...first.children].filter((el) => el.tagName === 'TD')) {
      const th = doc.createElement('th');
      th.append(...td.childNodes);
      td.replaceWith(th);
    }
  }
  // Images that only exist on the copying computer (Word) or as huge inline data can't be kept.
  for (const img of doc.querySelectorAll('img')) {
    const src = img.getAttribute('src') || '';
    if (!/^https?:/i.test(src)) img.replaceWith(doc.createTextNode(img.getAttribute('alt') || ''));
  }
  // Word's numbered and bulleted paragraphs ("MsoListParagraph") become list items.
  for (const p of doc.querySelectorAll('p[class*="MsoList"]')) {
    const text = p.textContent.replace(/ /g, ' ');
    const ordered = /^\s*\d+[.)]\s/.test(text);
    for (const marker of p.querySelectorAll('span[style*="mso-list:Ignore"], span[style*="mso-list: Ignore"]')) marker.remove();
    const li = doc.createElement('li');
    li.append(...p.childNodes);
    const prev = p.previousElementSibling;
    if (prev && prev.tagName === (ordered ? 'OL' : 'UL') && prev.dataset.word) {
      prev.append(li);
      p.remove();
    } else {
      const list = doc.createElement(ordered ? 'ol' : 'ul');
      list.dataset.word = '1';
      list.append(li);
      p.replaceWith(list);
    }
  }
}

async function getService() {
  if (service) return service;
  const { TurndownService, turndownGfm } = await loadLib();
  service = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    fence: '```',
    emDelimiter: '*',
    strongDelimiter: '**',
    linkStyle: 'inlined',
  });
  service.use(turndownGfm);
  // Code blocks keep their language, from class="language-x" or GitHub's "highlight-source-x".
  service.addRule('fencedWithLanguage', {
    filter: (node) => node.nodeName === 'PRE',
    replacement: (content, node) => {
      const code = node.querySelector('code') || node;
      const classes = `${code.className || ''} ${node.className || ''} ${node.parentElement?.className || ''}`;
      const language = (/(?:language|lang|highlight-source)-([\w+#.-]+)/.exec(classes) || [])[1] || '';
      const text = code.textContent.replace(/\n$/, '');
      const longest = Math.max(2, ...(text.match(/`+/g) || []).map((m) => m.length));
      const fence = '`'.repeat(longest + 1);
      return `\n\n${fence}${language}\n${text}\n${fence}\n\n`;
    },
  });
  // "- item" and "1. item", with nested lines indented to match (turndown adds extra spaces).
  service.addRule('listItem', {
    filter: 'li',
    replacement: (content, node, options) => {
      const parent = node.parentNode;
      let prefix = `${options.bulletListMarker} `;
      if (parent.nodeName === 'OL') {
        const start = parent.getAttribute('start');
        const index = Array.prototype.indexOf.call(parent.children, node);
        prefix = `${(start ? Number(start) : 1) + index}. `;
      }
      const body = content
        .replace(/^\n+/, '')
        .replace(/\n+$/, '\n')
        .replace(/\n/gm, `\n${' '.repeat(prefix.length)}`);
      return prefix + body + (node.nextSibling && !/\n$/.test(body) ? '\n' : '');
    },
  });
  // Underline has no Markdown; keep the text.
  service.addRule('underline', { filter: ['u', 'ins'], replacement: (content) => content });
  service.remove(['button', 'input', 'select', 'textarea', 'form', 'nav', 'footer']);
  return service;
}

/**
 * The clipboard's HTML, parsed, when it has formatting worth converting; null when it should
 * be pasted as plain text. Runs at once, so a paste handler can decide before the browser does.
 */
export function richHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return richDocument(doc) ? doc : null;
}

/** True when the HTML is only a picture (a copied image): that is uploaded as an image instead. */
export function isOnlyImage(doc) {
  const body = doc.body;
  return body.querySelectorAll('img').length === 1 && !body.textContent.trim();
}

/** Markdown for a document from richHtml(), or null when nothing is left after tidying. */
export async function htmlToMarkdown(doc) {
  tidy(doc);
  const turndown = await getService();
  const markdown = turndown.turndown(doc.body)
    .replace(/ /g, ' ')
    .replace(/[ \t]+$/gm, '')
    .replace(/^(\s*(?:[-*+]|\d+[.)]) \[[ xX]\]) {2,}/gm, '$1 ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return markdown || null;
}
