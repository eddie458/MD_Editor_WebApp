// Find and replace in the visual editor (Edit view), with match case, whole word and regular
// expressions. Matches are highlighted by prosemirror-search.
import { h, modName } from './ui.js';
import { icon } from './icons.js';

const MAX_COUNT = 2000;

function toggle(label, text, title) {
  return h('button', { type: 'button', class: 'find-toggle', 'aria-pressed': 'false', 'aria-label': label, title, text });
}

export class VisualFind {
  /** host: where the bar goes. lib: the Milkdown bundle. getView(): the ProseMirror view. */
  constructor({ host, lib, getView }) {
    this.host = host;
    this.lib = lib;
    this.getView = getView;
    this.el = null;
  }

  get isOpen() {
    return !!this.el?.isConnected;
  }

  build() {
    this.findInput = h('input', { type: 'text', class: 'find-input', placeholder: 'Find', 'aria-label': 'Find', spellcheck: 'false', autocomplete: 'off' });
    this.replaceInput = h('input', { type: 'text', class: 'find-input', placeholder: 'Replace with', 'aria-label': 'Replace with', spellcheck: 'false', autocomplete: 'off' });
    this.caseBtn = toggle('Match case', 'Aa', 'Match case');
    this.wordBtn = toggle('Whole word', 'W', 'Whole word');
    this.regexBtn = toggle('Regular expression', '.*', 'Regular expression');
    this.countEl = h('span', { class: 'find-count', 'aria-live': 'polite' });
    const iconBtn = (name, label, onClick) => h('button', { type: 'button', class: 'icon-btn icon-btn-small', title: label, 'aria-label': label, onClick }, icon(name, 16));
    this.el = h('div', { class: 'find-bar', role: 'search', 'aria-label': 'Find and replace' },
      h('div', { class: 'find-row' },
        this.findInput, this.caseBtn, this.wordBtn, this.regexBtn, this.countEl,
        iconBtn('chevronUp', 'Previous match (Shift+Enter)', () => this.step(-1)),
        iconBtn('chevronDown', 'Next match (Enter)', () => this.step(1)),
        iconBtn('x', 'Close (Esc)', () => this.close(true))),
      h('div', { class: 'find-row' },
        this.replaceInput,
        h('button', { type: 'button', class: 'btn btn-small', text: 'Replace', onClick: () => this.replace(false) }),
        h('button', { type: 'button', class: 'btn btn-small', text: 'Replace all', onClick: () => this.replace(true) })));

    for (const btn of [this.caseBtn, this.wordBtn, this.regexBtn]) {
      btn.addEventListener('click', () => {
        btn.setAttribute('aria-pressed', String(btn.getAttribute('aria-pressed') !== 'true'));
        this.update();
      });
    }
    this.findInput.addEventListener('input', () => this.update());
    this.replaceInput.addEventListener('input', () => this.update(false));
    this.findInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.step(e.shiftKey ? -1 : 1);
      }
    });
    this.replaceInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.replace(e.metaKey || e.ctrlKey);
      }
    });
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.close(true);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        this.findInput.select();
      }
    });
  }

  open() {
    if (!this.el) this.build();
    const view = this.getView();
    if (view) {
      const { from, to } = view.state.selection;
      const selected = view.state.doc.textBetween(from, to, ' ');
      if (selected && !selected.includes('\n') && selected.length < 200) this.findInput.value = selected;
    }
    if (!this.isOpen) this.host.append(this.el);
    this.findInput.focus();
    this.findInput.select();
    this.update();
  }

  close(focusEditor = false) {
    if (!this.isOpen) return;
    this.el.remove();
    const view = this.getView();
    if (view) {
      view.dispatch(this.lib.setSearchState(view.state.tr, new this.lib.SearchQuery({ search: '' })));
      if (focusEditor) view.focus();
    }
  }

  query() {
    const regexp = this.regexBtn.getAttribute('aria-pressed') === 'true';
    return new this.lib.SearchQuery({
      search: this.findInput.value,
      replace: this.replaceInput.value,
      caseSensitive: this.caseBtn.getAttribute('aria-pressed') === 'true',
      wholeWord: this.wordBtn.getAttribute('aria-pressed') === 'true',
      regexp,
      literal: !regexp,
    });
  }

  /** Apply the query to the editor (highlights) and count the matches. */
  update(jump = true) {
    const view = this.getView();
    if (!view || !this.isOpen) return;
    const query = this.query();
    view.dispatch(this.lib.setSearchState(view.state.tr, query));
    const invalid = !!this.findInput.value && !query.valid;
    this.findInput.classList.toggle('invalid', invalid);
    if (jump && query.valid && this.findInput.value) {
      // Show the first match from the cursor on, as typing goes.
      const { state } = view;
      const match = query.findNext(state, state.selection.from) || query.findNext(state, 0);
      if (match) {
        view.dispatch(state.tr.setSelection(this.lib.TextSelection.create(state.doc, match.from, match.to)).scrollIntoView());
      }
    }
    this.refreshCount(invalid);
  }

  refreshCount(invalid = false) {
    if (!this.isOpen) return;
    const view = this.getView();
    const search = this.findInput.value;
    if (!view || !search) {
      this.countEl.textContent = '';
      return;
    }
    if (invalid) {
      this.countEl.textContent = 'Invalid pattern';
      return;
    }
    const query = this.query();
    const { state } = view;
    const { from, to } = state.selection;
    let count = 0;
    let current = 0;
    let pos = 0;
    while (count < MAX_COUNT) {
      const match = query.findNext(state, pos);
      if (!match) break;
      count++;
      if (match.from === from && match.to === to) current = count;
      pos = match.to > pos ? match.to : pos + 1;
    }
    const total = count >= MAX_COUNT ? `${MAX_COUNT}+` : String(count);
    this.countEl.textContent = count === 0 ? 'No matches' : current ? `${current} of ${total}` : `${total} found`;
  }

  step(direction) {
    const view = this.getView();
    if (!view || !this.findInput.value) return;
    (direction > 0 ? this.lib.pmFindNext : this.lib.pmFindPrev)(view.state, view.dispatch);
    this.refreshCount();
  }

  replace(all) {
    const view = this.getView();
    if (!view || !this.findInput.value || !view.editable) return;
    view.dispatch(this.lib.setSearchState(view.state.tr, this.query()));
    (all ? this.lib.pmReplaceAll : this.lib.pmReplaceNext)(view.state, view.dispatch);
    this.refreshCount();
  }

  destroy() {
    this.el?.remove();
    this.el = null;
  }
}

export const FIND_HINT = `Find and replace (${modName}+F)`;
