// Showing what changed between two texts: side by side (or in one column on a phone), with the
// changed words marked and long unchanged stretches folded away. Used by the version history
// screen and by "Compare with…" for two documents.
import { diffLines, diffStats, diffWords } from './diff.js';
import { store } from './state.js';
import { formatNumber, h, openDialog, openScreen, toast } from './ui.js';
import { icon } from './icons.js';
import { readLocalFile } from './files.js';

/** Unchanged lines shown around each change. */
const CONTEXT = 3;
/** Rows drawn at once for one long change or unchanged stretch; the rest wait behind a button. */
const CHUNK = 1500;
const narrowQuery = window.matchMedia('(max-width: 860px)');
/** A zero-width space keeps an empty line one line tall. */
const EMPTY_LINE = String.fromCharCode(0x200b);

function lineCount(n) {
  return `${formatNumber(n)} line${n === 1 ? '' : 's'}`;
}

/**
 * The differences between `left` and `right` ({ label, text }). Options are remembered:
 * layout (split or inline) and whether spaces count.
 */
export class DiffView {
  constructor({ left, right, onChange = null }) {
    this.left = left;
    this.right = right;
    this.onChange = onChange;
    this.el = h('div', { class: 'diff-view' });
    this.summaryEl = h('span', { class: 'diff-summary', 'aria-live': 'polite' });
    this.prevButton = h('button', { type: 'button', class: 'icon-btn', title: 'Previous change', 'aria-label': 'Previous change', onClick: () => this.step(-1) }, icon('chevronUp', 18));
    this.nextButton = h('button', { type: 'button', class: 'icon-btn', title: 'Next change', 'aria-label': 'Next change', onClick: () => this.step(1) }, icon('chevronDown', 18));
    this.current = -1;
    this.onScreen = () => this.render();
    narrowQuery.addEventListener('change', this.onScreen);
    this.render();
  }

  get layout() {
    // One column on a phone: two columns of text would be too narrow to read.
    return narrowQuery.matches ? 'inline' : store.get('diff.layout', 'split');
  }

  get ignoreSpaces() {
    return !!store.get('diff.ignoreSpaces', false);
  }

  /** Header controls: layout, spaces, previous and next change. */
  controls() {
    const layout = h('div', { class: 'seg seg-small diff-layout', role: 'group', 'aria-label': 'Layout' },
      [['split', 'Side by side'], ['inline', 'One column']].map(([value, label]) => h('button', {
        type: 'button',
        'aria-pressed': String(this.layout === value),
        disabled: narrowQuery.matches && value === 'split',
        text: label,
        onClick: () => {
          store.set('diff.layout', value);
          this.render();
        },
      })));
    const spaces = h('label', { class: 'check-inline diff-spaces', title: 'Treat lines that differ only in spaces and tabs as the same' },
      h('input', {
        type: 'checkbox',
        checked: this.ignoreSpaces,
        onChange: (e) => {
          store.set('diff.ignoreSpaces', e.target.checked);
          this.render();
        },
      }), 'Ignore spaces');
    this.layoutGroup = layout;
    return [layout, spaces, h('div', { class: 'diff-nav' }, this.prevButton, this.nextButton)];
  }

  setTexts(left, right) {
    this.left = left;
    this.right = right;
    this.render();
  }

  swap() {
    [this.left, this.right] = [this.right, this.left];
    this.render();
  }

  destroy() {
    narrowQuery.removeEventListener('change', this.onScreen);
    this.el.remove();
  }

  render() {
    const split = this.layout === 'split';
    for (const button of this.layoutGroup?.querySelectorAll('button') || []) {
      const value = button.textContent === 'Side by side' ? 'split' : 'inline';
      button.setAttribute('aria-pressed', String(this.layout === value));
      button.disabled = narrowQuery.matches && value === 'split';
    }
    const { blocks, aLines, bLines } = diffLines(this.left.text, this.right.text, { ignoreWhitespace: this.ignoreSpaces });
    this.aLines = aLines;
    this.bLines = bLines;
    this.stats = diffStats(blocks);
    this.changeRows = [];
    this.current = -1;

    const head = split
      ? h('div', { class: 'diff-head diff-split' },
        h('div', { class: 'diff-head-cell', title: this.left.label }, h('span', { class: 'diff-side-mark removed', 'aria-hidden': 'true', text: '−' }), this.left.label),
        h('div', { class: 'diff-head-cell', title: this.right.label }, h('span', { class: 'diff-side-mark added', 'aria-hidden': 'true', text: '+' }), this.right.label))
      : h('div', { class: 'diff-head diff-inline' },
        h('div', { class: 'diff-head-cell' },
          h('span', { class: 'diff-side-mark removed', 'aria-hidden': 'true', text: '−' }), this.left.label,
          h('span', { class: 'diff-head-sep', text: '→' }),
          h('span', { class: 'diff-side-mark added', 'aria-hidden': 'true', text: '+' }), this.right.label));

    const rows = h('div', { class: `diff-rows ${split ? 'diff-split' : 'diff-inline'}`, tabindex: '0', 'aria-label': 'Differences' });
    if (!this.stats.changes) {
      rows.append(h('div', { class: 'diff-same-note' },
        icon('check', 20),
        h('span', { text: this.ignoreSpaces && this.left.text !== this.right.text ? 'No differences, apart from spaces.' : 'No differences: the two texts are the same.' })));
    } else {
      blocks.forEach((block, index) => {
        if (block.type === 'same') this.appendSame(rows, block, index === 0, index === blocks.length - 1, split);
        else this.appendChange(rows, block, split);
      });
    }
    this.el.replaceChildren(head, rows);
    this.rowsEl = rows;
    this.updateSummary();
    this.onChange?.(this.stats);
  }

  updateSummary() {
    const { changes, added, removed } = this.stats;
    this.summaryEl.replaceChildren();
    if (!changes) {
      this.summaryEl.textContent = 'No differences';
    } else {
      const where = this.current >= 0 ? `Change ${formatNumber(this.current + 1)} of ${formatNumber(changes)}` : `${formatNumber(changes)} change${changes === 1 ? '' : 's'}`;
      this.summaryEl.append(where, ' · ',
        h('span', { class: 'diff-count added', text: `+${formatNumber(added)}` }), ' ',
        h('span', { class: 'diff-count removed', text: `−${formatNumber(removed)}` }));
    }
    this.prevButton.disabled = !changes;
    this.nextButton.disabled = !changes;
  }

  /** Go to the next (1) or previous (-1) change. */
  step(direction) {
    const n = this.changeRows.length;
    if (!n) return;
    this.current = this.current < 0 ? (direction > 0 ? 0 : n - 1) : (this.current + direction + n) % n;
    const row = this.changeRows[this.current];
    for (const el of this.rowsEl.querySelectorAll('.diff-current')) el.classList.remove('diff-current');
    row.classList.add('diff-current');
    row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    this.updateSummary();
  }

  // ---------------------------------------------------------------- Rows

  appendSame(rows, block, first, last, split) {
    const [a0, a1] = block.a;
    const [b0] = block.b;
    const n = a1 - a0;
    const showStart = first ? 0 : Math.min(CONTEXT, n);
    const showEnd = last ? 0 : Math.min(CONTEXT, n - showStart);
    const add = (from, to, target) => {
      for (let i = from; i < to; i++) target.append(this.sameRow(a0 + i, b0 + i, split));
    };
    if (n - showStart - showEnd <= 1) {
      add(0, n, rows); // Folding one line saves nothing.
      return;
    }
    add(0, showStart, rows);
    rows.append(this.foldRow(n - showStart - showEnd, (fold) => {
      const frag = document.createDocumentFragment();
      add(showStart, n - showEnd, frag);
      fold.replaceWith(frag);
    }));
    add(n - showEnd, n, rows);
  }

  appendChange(rows, block, split) {
    const removed = block.a[1] - block.a[0];
    const added = block.b[1] - block.b[0];
    const items = [];
    // Pair removed and added lines in order: a pair is one line that changed.
    const pairs = Math.min(removed, added);
    if (split) {
      for (let i = 0; i < Math.max(removed, added); i++) {
        items.push(() => this.splitRow(i < removed ? block.a[0] + i : null, i < added ? block.b[0] + i : null, i < pairs));
      }
    } else {
      for (let i = 0; i < removed; i++) items.push(() => this.inlineRow('removed', block.a[0] + i, i < pairs ? block.b[0] + i : null));
      for (let i = 0; i < added; i++) items.push(() => this.inlineRow('added', block.b[0] + i, i < pairs ? block.a[0] + i : null));
    }
    const start = rows.childElementCount;
    const draw = (from, target) => {
      const to = Math.min(items.length, from + CHUNK);
      for (let i = from; i < to; i++) target.append(items[i]());
      if (to < items.length) {
        target.append(this.foldRow(items.length - to, (fold) => {
          const frag = document.createDocumentFragment();
          draw(to, frag);
          fold.replaceWith(frag);
        }, 'changed'));
      }
    };
    draw(0, rows);
    const firstRow = rows.children[start];
    if (firstRow) {
      firstRow.classList.add('diff-change-start');
      this.changeRows.push(firstRow);
    }
  }

  foldRow(count, expand, kind = 'unchanged') {
    const button = h('button', {
      type: 'button',
      class: 'diff-fold',
      onClick: () => expand(row),
    }, icon('chevronDown', 14), kind === 'changed' ? `Show ${lineCount(count)} more` : `${lineCount(count)} unchanged — show`);
    const row = h('div', { class: 'diff-row diff-fold-row' }, button);
    return row;
  }

  sameRow(ai, bi, split) {
    const text = this.bLines[bi];
    if (split) {
      return h('div', { class: 'diff-row' },
        num(ai + 1), cell(this.aLines[ai], null, ''),
        num(bi + 1), cell(text, null, ''));
    }
    return h('div', { class: 'diff-row' }, num(ai + 1), num(bi + 1), sign(' '), cell(text, null, ''));
  }

  splitRow(ai, bi, paired) {
    let marks = null;
    if (paired) marks = diffWords(this.aLines[ai], this.bLines[bi]);
    return h('div', { class: 'diff-row' },
      ai === null ? num(null, 'empty') : num(ai + 1, 'removed'),
      ai === null ? cell(null, null, 'empty') : cell(this.aLines[ai], marks?.a, 'removed'),
      bi === null ? num(null, 'empty') : num(bi + 1, 'added'),
      bi === null ? cell(null, null, 'empty') : cell(this.bLines[bi], marks?.b, 'added'));
  }

  inlineRow(kind, index, other) {
    let marks = null;
    if (other !== null) {
      const words = kind === 'removed' ? diffWords(this.aLines[index], this.bLines[other]) : diffWords(this.aLines[other], this.bLines[index]);
      marks = words ? (kind === 'removed' ? words.a : words.b) : null;
    }
    const text = kind === 'removed' ? this.aLines[index] : this.bLines[index];
    return h('div', { class: 'diff-row' },
      kind === 'removed' ? num(index + 1, kind) : num(null, kind),
      kind === 'added' ? num(index + 1, kind) : num(null, kind),
      sign(kind === 'removed' ? '−' : '+', kind),
      cell(text, marks, kind));
  }
}

function num(n, kind = '') {
  return h('span', { class: `diff-num ${kind}`.trim(), 'aria-hidden': 'true', text: n === null ? '' : String(n) });
}

function sign(text, kind = '') {
  return h('span', { class: `diff-sign ${kind}`.trim(), 'aria-hidden': 'true', text });
}

/** One line of text, with the changed words marked. */
function cell(text, marks, kind) {
  const el = h('span', { class: `diff-text ${kind}`.trim() });
  if (text === null) return el;
  // Screen readers hear what the colors show.
  if (kind === 'removed' || kind === 'added') el.append(h('span', { class: 'sr-only', text: kind === 'removed' ? 'Removed: ' : 'Added: ' }));
  if (!marks || !marks.length) {
    el.append(text || EMPTY_LINE);
    return el;
  }
  let pos = 0;
  for (const [from, to] of marks) {
    if (from > pos) el.append(text.slice(pos, from));
    el.append(h('span', { class: 'diff-word', text: text.slice(from, to) }));
    pos = to;
  }
  if (pos < text.length) el.append(text.slice(pos));
  return el;
}

// ------------------------------------------------------------------ Comparing two documents

/**
 * Show the differences between two texts in a full-window view. `left` and `right` are
 * { label, text }. Resolves when it is closed.
 */
export function openCompare({ title, left, right }) {
  return new Promise((resolve) => {
    const view = new DiffView({ left, right });
    const swap = h('button', {
      type: 'button',
      class: 'btn btn-small',
      title: 'Swap the two sides',
      onClick: () => view.swap(),
    }, icon('sort', 15), 'Swap');
    const screen = openScreen({
      title,
      className: 'compare-screen',
      toolbar: [view.summaryEl, ...view.controls(), swap],
      content: view.el,
      onClose: () => {
        view.destroy();
        resolve();
      },
    });
    screen.el.querySelector('.diff-rows')?.focus?.();
  });
}

/**
 * Ask what to compare a document with: another open document, a document from the library, or
 * a file from the computer. Resolves with { label, text } or null.
 * `openPanes` lists the other open documents ({ key, title, kind, getText }).
 */
export async function chooseCompareTarget({ title, openPanes = [], libraryDocs = null, excludeId = null }) {
  let picked = null;
  const fileInput = h('input', { type: 'file', hidden: true });
  const fileSubmit = h('button', { type: 'submit', value: 'file', hidden: true, tabindex: '-1' });
  const search = h('input', { type: 'search', placeholder: 'Search the library by title', 'aria-label': 'Search the library by title', autocomplete: 'off', spellcheck: 'false' });
  const results = h('div', { class: 'pick-list', role: 'list' });
  const choices = new Map();

  const option = (value, label, sub, iconName) => h('button', { type: 'submit', class: 'pick-item', role: 'listitem', value },
    icon(iconName, 16),
    h('span', { class: 'pick-label', text: label }),
    sub ? h('span', { class: 'pick-sub', text: sub }) : null);

  openPanes.forEach((pane, i) => choices.set(`tab:${i}`, pane));
  const tabsList = openPanes.length
    ? h('div', { class: 'pick-list', role: 'list' }, openPanes.map((pane, i) => option(`tab:${i}`, pane.title, pane.kind === 'local' ? 'from your computer' : (pane.changed ? 'not saved yet' : ''), 'files')))
    : null;

  const showResults = () => {
    if (!libraryDocs) {
      results.replaceChildren(h('p', { class: 'muted', text: 'Sign in to compare with documents in your library.' }));
      return;
    }
    const q = search.value.trim().toLowerCase();
    const matches = libraryDocs.filter((d) => d.id !== excludeId && (!q || d.title.toLowerCase().includes(q))).slice(0, 60);
    results.replaceChildren(...(matches.length
      ? matches.map((d) => option(`doc:${d.id}`, d.title, d.type === 'code' ? 'code' : d.type === 'text' ? 'text' : 'Markdown', d.type === 'code' ? 'fileCode' : d.type === 'text' ? 'text' : 'markdown'))
      : [h('p', { class: 'muted', text: q ? 'No document has that in its title.' : 'The library is empty.' })]));
  };
  search.addEventListener('input', showResults);
  showResults();

  const content = h('div', { class: 'compare-pick' },
    tabsList ? h('h3', { class: 'pick-heading', text: 'Open documents' }) : null,
    tabsList,
    h('h3', { class: 'pick-heading', text: 'From the library' }),
    libraryDocs ? search : null,
    results,
    h('h3', { class: 'pick-heading', text: 'From your computer' }),
    h('button', { type: 'button', class: 'btn', onClick: () => fileInput.click() }, icon('upload', 15), 'Choose a file…'),
    fileInput, fileSubmit);

  let dialogForm = null;
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    try {
      const read = await readLocalFile(file, 10 * 1024 * 1024);
      picked = { label: `${file.name} (from your computer)`, text: read.content };
      dialogForm?.requestSubmit(fileSubmit);
    } catch (err) {
      toast(err.message, { type: 'error' });
    }
  });

  const value = await openDialog({
    title,
    content,
    wide: true,
    buttons: [{ label: 'Cancel', cancel: true }],
    onOpen: (dlg) => {
      dialogForm = dlg.querySelector('form');
      (tabsList?.querySelector('button') || search).focus();
    },
    onSubmit: async (val, { setError }) => {
      if (val === 'file') return picked ? 'file' : false;
      if (val.startsWith('tab:')) {
        const pane = choices.get(val);
        picked = { label: pane.title + (pane.changed ? ' (not saved yet)' : ''), text: pane.getText() };
        return val;
      }
      if (val.startsWith('doc:')) {
        const id = Number(val.slice(4));
        try {
          const { api } = await import('./api.js');
          const res = await api.get('export.contents', { ids: id });
          const doc = libraryDocs.find((d) => d.id === id);
          if (!res.documents.length) throw new Error('That document is in the trash or was deleted.');
          picked = { label: doc?.title || 'Document', text: res.documents[0].content };
          return val;
        } catch (err) {
          setError(err.message);
          return false;
        }
      }
      return false;
    },
  });
  return value ? picked : null;
}
