// The outline panel: a document's headings, to see its shape and jump around. On a phone it
// slides in over the document.
import { h } from './ui.js';
import { icon } from './icons.js';

export class OutlinePanel {
  /** onPick(index) jumps to a heading; onClose() hides the panel. */
  constructor({ onPick, onClose }) {
    this.onPick = onPick;
    this.items = [];
    this.active = -1;
    this.list = h('ol', { class: 'outline-list' });
    this.empty = h('p', { class: 'outline-empty', text: 'No headings yet. Lines that start with # (or headings made with the toolbar) appear here.' });
    this.el = h('aside', { class: 'outline-panel', 'aria-label': 'Outline' },
      h('div', { class: 'outline-head' },
        h('span', { class: 'outline-title', text: 'Outline' }),
        h('button', { type: 'button', class: 'icon-btn icon-btn-small', title: 'Hide the outline', 'aria-label': 'Hide the outline', onClick: () => onClose() }, icon('x', 16))),
      this.list, this.empty);
    this.list.addEventListener('click', (e) => {
      const button = e.target.closest('button[data-index]');
      if (button) this.onPick(Number(button.dataset.index));
    });
  }

  /** items: [{ level, text }] in document order. */
  update(items) {
    const same = items.length === this.items.length
      && items.every((item, i) => item.level === this.items[i].level && item.text === this.items[i].text);
    if (same) return;
    this.items = items;
    const top = items.length ? Math.min(...items.map((i) => i.level)) : 1;
    this.list.replaceChildren(...items.map((item, index) => h('li', { class: 'outline-item', style: { '--depth': String(item.level - top) } },
      h('button', {
        type: 'button',
        class: 'outline-link',
        dataset: { index: String(index), level: String(item.level) },
        title: item.text,
        text: item.text || '(empty heading)',
      }))));
    this.empty.hidden = items.length > 0;
    this.active = -1;
  }

  setActive(index) {
    if (index === this.active) return;
    this.active = index;
    for (const button of this.list.querySelectorAll('.outline-link')) {
      const on = Number(button.dataset.index) === index;
      button.classList.toggle('active', on);
      if (on) button.setAttribute('aria-current', 'location');
      else button.removeAttribute('aria-current');
    }
    const current = this.list.querySelector('.outline-link.active');
    if (current) {
      const box = this.list.getBoundingClientRect();
      const r = current.getBoundingClientRect();
      if (r.top < box.top || r.bottom > box.bottom) current.scrollIntoView({ block: 'nearest' });
    }
  }
}

/**
 * Headings in Markdown text, for the Source view: [{ level, text, line }] (line counts from 1).
 * Skips front matter and code blocks; understands "# Title" and underlined (=== / ---) titles.
 */
export function markdownHeadings(text) {
  const lines = text.split('\n');
  const out = [];
  let fence = null;
  let start = 0;
  if (/^---[ \t]*$/.test(lines[0] || '')) {
    const end = lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)[ \t]*$/.test(l));
    if (end > 0) start = end + 1;
  }
  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length && !line.slice(fenceMatch[0].length).trim()) fence = null;
      continue;
    }
    if (fenceMatch) {
      fence = fenceMatch[1];
      continue;
    }
    const atx = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(line);
    if (atx) {
      out.push({ level: atx[1].length, text: cleanHeading(atx[2] || ''), line: i + 1 });
      continue;
    }
    const next = lines[i + 1];
    if (next !== undefined && line.trim() && !/^ {4}/.test(line) && !/^\s*([-*+>]|\d+[.)])\s/.test(line)) {
      if (/^ {0,3}=+[ \t]*$/.test(next)) {
        out.push({ level: 1, text: cleanHeading(line.trim()), line: i + 1 });
        i++;
      } else if (/^ {0,3}-+[ \t]*$/.test(next) && (i === start || !lines[i - 1].trim())) {
        out.push({ level: 2, text: cleanHeading(line.trim()), line: i + 1 });
        i++;
      }
    }
  }
  return out;
}

/** Heading text without Markdown marks: **bold**, `code`, [links](…). */
function cleanHeading(text) {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|\*|_|~~|`)(.+?)\1/g, '$2')
    .replace(/\\([\\`*_{}[\]()#+\-.!])/g, '$1')
    .trim();
}
