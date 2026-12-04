// An open document: its toolbar, editor, status bar, autosave, conflict handling and drafts.
import { api } from './api.js';
import { emit, folderById, on, refreshLibrary, signedIn, state, store } from './state.js';
import {
  debounce, errorToast, formatDateTime, formatNumber, formatRelative, h, isMac, modName,
  openDialog, openMenu, toast, confirmDialog,
} from './ui.js';
import { icon } from './icons.js';
import { applyFont, effectiveFont, openFontPicker } from './fonts.js';
import { encodingLabel, eolLabel } from './files.js';
import { MarkdownEditor } from './editor-md.js';
import { TextEditor } from './editor-text.js';
import { handleAnchorClicks, printDocument } from './viewer.js';
import { pickImages } from './images.js';
import { clearDraft, loadDraft, saveDraft } from './drafts.js';
import { exportDialog } from './dialogs.js';
import * as actions from './actions.js';

/** Markdown longer than this (in characters) opens in Source view: the visual editor gets slow. */
const LARGE = 400_000;
const MODES = ['read', 'visual', 'source'];
let localCount = 0;

function countWords(text) {
  const re = /[\p{L}\p{N}_]+(?:['’.\-][\p{L}\p{N}_]+)*/gu;
  let n = 0;
  while (re.exec(text)) n++;
  return n;
}

function rememberMode(id, mode) {
  const modes = store.get('modes', {});
  delete modes[id];
  modes[id] = mode;
  const keys = Object.keys(modes);
  for (const key of keys.slice(0, Math.max(0, keys.length - 200))) delete modes[key];
  store.set('modes', modes);
}

function toolButton(name, label, onClick, { pressed = null, className = '' } = {}) {
  return h('button', {
    type: 'button',
    class: `icon-btn${pressed ? ' active' : ''}${className ? ` ${className}` : ''}`,
    title: label,
    'aria-label': label,
    'aria-pressed': pressed === null ? null : String(pressed),
    onClick,
  }, icon(name, 18));
}

const SAVE_LABELS = {
  saved: 'Saved',
  dirty: 'Unsaved changes',
  saving: 'Saving…',
  offline: 'Offline — your changes are kept in this browser',
  error: 'Not saved',
  conflict: 'Changed somewhere else',
  signedout: 'Signed out — sign in to save',
  trash: 'In the trash — read only',
};

export class DocumentPane {
  /** Open a library document. */
  static async load(id) {
    const data = await api.get('document', { id });
    return new DocumentPane({ kind: 'library', doc: data.document, content: data.content });
  }

  /** Show a file from the computer (see files.js readLocalFile). */
  static fromFile(file) {
    return new DocumentPane({
      kind: 'local',
      local: file,
      content: file.content,
      doc: {
        id: null,
        title: file.title,
        type: file.type,
        ext: file.ext,
        eol: file.eol === 'crlf' ? 'crlf' : 'lf',
        font: { family: null, size: null, line_height: null },
        tags: [],
        favorite: false,
        folder_id: null,
        trashed_at: null,
      },
    });
  }

  constructor({ kind, doc, content, local = null }) {
    this.kind = kind;
    this.doc = doc;
    this.local = local;
    this.key = kind === 'library' ? `doc:${doc.id}` : `local:${++localCount}`;
    this.savedContent = content;
    this.baseHash = doc.hash || null;
    this.eol = doc.eol === 'crlf' ? 'crlf' : 'lf';
    this.changed = false;
    this.saving = null;
    this.suppressChange = false;
    this.saveState = kind === 'local' ? 'local' : doc.trashed_at ? 'trash' : 'saved';
    this.saveMessage = '';
    this.lastSavedAt = null;
    this.retryDelay = 0;
    this.listeners = new Set();
    const view = store.get(`textview.${this.key}`, {});
    this.wrap = view.wrap ?? !!state.settings['text.wrap'];
    this.lineNumbers = view.lineNumbers ?? !!state.settings['text.line_numbers'];

    this.writeDraftSoon = debounce(() => this.writeDraft(), 800);
    this.updateStatsSoon = debounce(() => this.updateStats(), 400);
    this.saveFontSoon = debounce(() => this.saveFont(), 600);
    this.unsubscribe = [
      on('settings', () => this.applyFont()),
      on('doc-updated', (meta) => {
        if (this.kind === 'library' && meta.id === this.doc.id) this.applyMeta(meta);
      }),
      // A renamed folder: show its new name (only redraw when it changed, to keep focus).
      on('library', () => {
        if (this.kind !== 'library' || !this.doc.folder_id || !this.toolbar) return;
        const shown = this.toolbar.querySelector('.doc-folder span')?.textContent ?? null;
        if ((folderById(this.doc.folder_id)?.name ?? null) !== shown) this.renderToolbar();
      }),
      // A deleted folder's documents move up to its parent folder.
      on('folder-deleted', (folder) => {
        if (this.kind !== 'library' || this.doc.folder_id !== folder.id) return;
        this.doc.folder_id = folder.parent_id ?? null;
        this.renderToolbar();
      }),
    ];
    this.build();
  }

  get id() { return this.doc.id; }
  get title() { return this.doc.title; }
  get type() { return this.doc.type; }
  get trashed() { return !!this.doc.trashed_at; }
  get editable() { return this.kind === 'library' && !this.trashed && signedIn(); }

  hasUnsaved() {
    return this.kind === 'library' && (this.changed || !!this.saving);
  }

  onUpdate(fn) {
    this.listeners.add(fn);
  }

  notify() {
    for (const fn of this.listeners) fn(this);
  }

  // ------------------------------------------------------------------ Building

  build() {
    this.el = h('section', { class: 'pane doc-pane', hidden: true });
    this.toolbar = h('div', { class: 'doc-toolbar' });
    this.noticeArea = h('div', { class: 'doc-notices' });
    this.contentEl = h('div', { class: 'doc-content' });
    this.statusEl = h('div', { class: 'statusbar' });
    this.el.append(this.toolbar, this.noticeArea, this.contentEl, this.statusEl);
    handleAnchorClicks(this.contentEl);
  }

  async mount() {
    this.applyFont();
    this.renderStatus();
    const callbacks = {
      onChange: () => this.handleChange(),
      onCursor: () => this.updateCursor(),
    };
    if (this.type === 'markdown') {
      this.editor = new MarkdownEditor({
        host: this.contentEl,
        content: this.savedContent,
        mode: this.initialMode(),
        editable: this.editable,
        documentId: this.id,
        onMode: (mode) => this.modeChanged(mode),
        ...callbacks,
      });
    } else {
      this.editor = new TextEditor({
        host: this.contentEl,
        content: this.savedContent,
        editable: this.editable,
        wrap: this.wrap,
        lineNumbers: this.lineNumbers,
        ...callbacks,
      });
    }
    this.renderToolbar();
    await this.editor.mount();
    this.renderToolbar();
    this.updateStats();
    if (this.trashed) this.showTrashNotice();
    if (this.kind === 'library' && !this.trashed) this.checkDraft();
  }

  initialMode() {
    if (!this.editable) return 'read';
    const stored = store.get('modes', {})[this.id];
    let mode = MODES.includes(stored) ? stored : state.settings['markdown.default_mode'];
    if (!MODES.includes(mode)) mode = 'visual';
    if (mode === 'visual' && this.savedContent.length > LARGE) {
      mode = 'source';
      this.showNotice({
        id: 'large',
        type: 'info',
        text: 'This is a long document, so it opened in Source view. The visual editor can be slow with very long documents.',
        dismissable: true,
      });
    }
    return mode;
  }

  setMode(mode) {
    return this.editor?.setMode(mode);
  }

  modeChanged(mode) {
    if (this.editable) rememberMode(this.id, mode);
    this.renderToolbar();
    this.updateCursor();
  }

  font() {
    return effectiveFont(this.type, this.doc.font);
  }

  applyFont() {
    applyFont(this.el, this.font());
  }

  // ------------------------------------------------------------------ Toolbar

  renderToolbar() {
    const mode = this.editor?.mode;
    // Images dropped on an editor go into the document; anywhere else they are refused.
    this.contentEl.classList.toggle('takes-images', this.editable && this.type === 'markdown' && (mode === 'visual' || mode === 'source'));
    const folder = this.doc.folder_id ? folderById(this.doc.folder_id) : null;
    const name = h('div', { class: 'doc-name' },
      h('span', {
        class: 'tab-badge doc-name-badge',
        text: this.type === 'markdown' ? 'MD' : 'TXT',
        title: this.type === 'markdown' ? 'Markdown document' : 'Plain text document',
      }),
      this.editable
        ? h('button', { type: 'button', class: 'doc-name-title', text: this.title, title: 'Rename', onClick: () => this.rename() })
        : h('span', { class: 'doc-name-title', text: this.title, title: this.local ? this.local.name : this.title }),
      folder ? h('a', { class: 'doc-folder', href: `#/folder/${folder.id}`, title: 'Open the folder' }, icon('folder', 14), h('span', { text: folder.name })) : null);

    const parts = [name];
    if (this.type === 'markdown') {
      const modes = this.editable
        ? [['read', 'Read', 'See the document as it will look'], ['visual', 'Edit', 'Edit visually'], ['source', 'Source', 'Edit the Markdown text']]
        : [['read', 'Read', 'See the document as it will look'], ['source', 'Source', 'See the Markdown text']];
      parts.push(h('div', { class: 'seg', role: 'group', 'aria-label': 'View' },
        modes.map(([m, label, title]) => h('button', {
          type: 'button',
          'aria-pressed': String(mode === m),
          title,
          text: label,
          onClick: () => this.setMode(m),
        }))));
    }

    const tools = h('div', { class: 'toolbar-group' });
    if (this.type === 'markdown' && this.editable && (mode === 'visual' || mode === 'source')) {
      tools.append(toolButton('image', 'Add an image', () => this.addImages()));
    }
    if (this.type === 'text' || mode === 'source') {
      tools.append(toolButton('replace', `Find and replace (${modName}+F)`, () => this.editor.openSearch()));
    }
    if (this.type === 'text') {
      tools.append(
        toolButton('gotoLine', `Go to line (${isMac ? '⌘⌥G' : 'Ctrl+G'})`, () => this.editor.gotoLine()),
        toolButton('wrap', 'Wrap long lines', () => this.toggleWrap(), { pressed: this.wrap }),
        toolButton('lineNumbers', 'Line numbers', () => this.toggleLineNumbers(), { pressed: this.lineNumbers }),
      );
    }
    tools.append(toolButton('font', 'Font', (e) => this.openFont(e.currentTarget)));
    if (this.kind === 'library' && !this.trashed) {
      tools.append(toolButton(this.doc.favorite ? 'starFilled' : 'star',
        this.doc.favorite ? 'Remove from favorites' : 'Add to favorites',
        () => actions.toggleFavorite(this.doc),
        { className: this.doc.favorite ? 'favorite-on' : '' }));
    }
    if (this.kind === 'local' && signedIn()) {
      tools.append(h('button', { type: 'button', class: 'btn btn-primary btn-small', onClick: () => this.saveToLibrary() },
        icon('save', 14), 'Save to library'));
    }
    tools.append(toolButton('more', 'More', (e) => this.openMore(e.currentTarget)));
    parts.push(tools);
    this.toolbar.replaceChildren(...parts);
  }

  openMore(anchor) {
    const items = [];
    if (this.kind === 'library') {
      if (this.trashed) {
        items.push(
          { label: 'Restore from the trash', icon: 'restore', onClick: () => this.restore() },
          { label: 'Delete for good…', icon: 'trash', danger: true, onClick: () => actions.purgeDocument(this.doc) },
        );
      } else {
        items.push(
          { label: 'Rename…', icon: 'pencil', onClick: () => this.rename() },
          { label: 'Move to folder…', icon: 'move', onClick: () => actions.moveDocument(this.doc) },
          { label: 'Tags…', icon: 'tag', onClick: () => actions.editTags(this.doc) },
          { label: 'Make a copy', icon: 'copy', onClick: () => this.duplicate() },
        );
      }
      items.push('sep',
        { label: `Download (.${this.doc.ext})`, icon: 'download', onClick: () => actions.downloadDocument(this.doc, this.editor.getContent(), this.eol) },
        { label: 'Download as…', icon: 'download', hint: 'encoding, line endings', onClick: () => this.exportCopy() });
    } else {
      if (signedIn()) items.push({ label: 'Save to library', icon: 'save', onClick: () => this.saveToLibrary() }, 'sep');
      items.push({ label: 'Download as…', icon: 'download', hint: 'encoding, line endings', onClick: () => this.exportCopy() });
    }
    items.push({ label: 'Print…', icon: 'printer', hint: `${modName}+P`, onClick: () => this.print() });
    if (this.kind === 'library' && !this.trashed) {
      items.push('sep', { label: 'Move to trash', icon: 'trash', danger: true, onClick: () => this.trash() });
    }
    items.push('sep', { label: 'Close', icon: 'x', onClick: () => emit('close-tab', this.key) });
    openMenu(anchor, items, { align: 'end' });
  }

  openFont(anchor) {
    openFontPicker(anchor, {
      type: this.type,
      own: this.doc.font,
      note: this.kind === 'library' ? 'Saved with this document.' : 'Only for this view.',
      onChange: (own) => {
        this.doc.font = own;
        this.applyFont();
        if (this.kind === 'library' && signedIn()) this.saveFontSoon();
      },
    });
  }

  async saveFont() {
    try {
      const res = await api.post('document.update', { id: this.id, font: this.doc.font });
      emit('doc-updated', res.document);
    } catch (err) {
      errorToast(err, 'The font choice was not saved.');
    }
  }

  toggleWrap() {
    this.wrap = !this.wrap;
    this.editor.setWrap(this.wrap);
    store.set(`textview.${this.key}`, { wrap: this.wrap, lineNumbers: this.lineNumbers });
    this.renderToolbar();
  }

  toggleLineNumbers() {
    this.lineNumbers = !this.lineNumbers;
    this.editor.setLineNumbers(this.lineNumbers);
    store.set(`textview.${this.key}`, { wrap: this.wrap, lineNumbers: this.lineNumbers });
    this.renderToolbar();
  }

  async addImages() {
    const files = await pickImages();
    if (files.length) await this.editor.insertImages(files);
  }

  rename() {
    return actions.renameDocument(this.doc);
  }

  async duplicate() {
    await this.save();
    const copy = await actions.duplicateDocument(this.doc);
    if (copy) emit('open-doc', copy.id);
  }

  async trash() {
    await actions.trashDocument(this.doc, { beforeTrash: () => this.save() });
  }

  async restore() {
    const doc = await actions.restoreDocument(this.doc);
    if (doc) emit('reload-doc', this.key);
  }

  exportCopy() {
    return exportDialog({
      title: this.title,
      type: this.type,
      content: this.editor.getContent(),
      eol: this.kind === 'local' ? this.local.eol : this.eol,
      encoding: this.kind === 'local' ? this.local.encoding : 'utf-8',
    });
  }

  print() {
    return printDocument({ type: this.type, title: this.title, content: this.editor.getContent(), font: this.font() });
  }

  /** Apply new details from the server (never the content hash: only loads and saves set that). */
  applyMeta(meta) {
    const { hash, ...rest } = meta;
    this.doc = { ...this.doc, ...rest };
    this.renderToolbar();
    this.applyFont();
    this.notify();
  }

  // ------------------------------------------------------------------ Status bar

  renderStatus() {
    this.saveEl = h('span', { class: 'status-save' });
    this.cursorEl = h('span', { class: 'status-cursor' });
    this.statsEl = h('span', { class: 'status-stats' });
    let eol;
    if (this.editable) {
      eol = h('button', { type: 'button', class: 'status-btn', title: 'Line endings used when saving', text: eolLabel(this.eol) });
      eol.addEventListener('click', () => this.chooseEol(eol));
    } else {
      const label = this.local ? (this.local.mixedEol ? `Mixed (mostly ${eolLabel(this.local.eol)})` : eolLabel(this.local.eol)) : eolLabel(this.eol);
      eol = h('span', { title: 'Line endings', text: label });
    }
    const encoding = h('span', { title: 'Text encoding', text: this.local ? encodingLabel(this.local.encoding) : 'UTF-8' });
    const kind = h('span', { class: 'status-kind', text: this.type === 'markdown' ? 'Markdown' : 'Plain text' });
    this.statusEl.replaceChildren(this.saveEl, h('span', { class: 'grow' }), this.cursorEl, this.statsEl, eol, encoding, kind);
    this.renderSaveState();
  }

  renderSaveState() {
    const s = this.saveState;
    let label = SAVE_LABELS[s] || '';
    if (s === 'local') label = signedIn() ? 'From your computer — not in your library' : 'From your computer — nothing is uploaded';
    if (s === 'dirty' && !Number(state.settings['autosave.delay'])) label += ` (${modName}+S saves)`;
    this.saveEl.dataset.state = s;
    this.saveEl.title = s === 'saved' && this.lastSavedAt ? `Saved ${formatDateTime(this.lastSavedAt.toISOString())}` : this.saveMessage;
    const parts = [h('span', { class: 'status-dot' }), h('span', { text: label })];
    if (s === 'error' || s === 'offline') {
      parts.push(h('button', { type: 'button', class: 'status-link', text: 'Retry', onClick: () => this.save({ manual: true }) }));
    }
    if (s === 'signedout') {
      parts.push(h('button', { type: 'button', class: 'status-link', text: 'Sign in', onClick: () => emit('sign-in') }));
    }
    this.saveEl.replaceChildren(...parts);
  }

  setSaveState(s, message = '') {
    this.saveState = s;
    this.saveMessage = message;
    this.renderSaveState();
    this.notify();
  }

  chooseEol(anchor) {
    openMenu(anchor, [
      { heading: 'Line endings when saving' },
      ...[['lf', 'LF (Linux, macOS)'], ['crlf', 'CRLF (Windows)']].map(([id, label]) => ({
        label,
        checked: this.eol === id,
        onClick: () => {
          if (this.eol === id) return;
          this.eol = id;
          anchor.textContent = eolLabel(id);
          this.handleChange();
        },
      })),
    ], { align: 'end' });
  }

  updateCursor() {
    if (!this.cursorEl) return;
    const info = this.editor?.cursorInfo?.();
    this.cursorEl.textContent = info
      ? `Ln ${formatNumber(info.line)}, Col ${formatNumber(info.col)}${info.selected ? ` (${formatNumber(info.selected)} selected)` : ''}`
      : '';
  }

  updateStats() {
    if (!this.editor || !this.statsEl) return;
    const text = this.editor.getContent();
    const chars = text.length;
    const words = chars > 3_000_000 ? null : countWords(text);
    const wordText = words === null ? '' : `${formatNumber(words)} word${words === 1 ? '' : 's'} · `;
    this.statsEl.textContent = `${wordText}${formatNumber(chars)} character${chars === 1 ? '' : 's'}`;
  }

  // ------------------------------------------------------------------ Notices

  showNotice({ id, text, type = 'warning', actions: buttons = [], dismissable = false }) {
    this.hideNotice(id);
    const el = h('div', { class: `doc-notice ${type}`, dataset: { id }, role: type === 'warning' ? 'alert' : 'status' },
      icon(type === 'info' ? 'info' : 'alert'),
      h('span', { class: 'doc-notice-text', text }),
      buttons.map((b) => h('button', { type: 'button', class: `btn btn-small${b.primary ? ' btn-primary' : ''}`, text: b.label, onClick: b.onClick })),
      dismissable ? h('button', { type: 'button', class: 'icon-btn icon-btn-small', 'aria-label': 'Dismiss', onClick: () => this.hideNotice(id) }, icon('x', 14)) : null);
    this.noticeArea.append(el);
  }

  hideNotice(id) {
    this.noticeArea.querySelector(`[data-id="${id}"]`)?.remove();
  }

  showTrashNotice() {
    this.showNotice({
      id: 'trash',
      text: `This document is in the trash (since ${formatRelative(this.doc.trashed_at)}). Restore it to edit it.`,
      actions: [{ label: 'Restore', primary: true, onClick: () => this.restore() }],
    });
  }

  // ------------------------------------------------------------------ Changes, drafts and saving

  handleChange() {
    if (!this.editable || this.suppressChange) return;
    if (this.editor.mode === 'visual' && this.eol === this.doc.eol && this.editor.getContent() === this.savedContent) {
      // Back to the saved text (undo, or the visual editor tidying up without real changes).
      if (this.changed && !this.saving) {
        this.changed = false;
        clearDraft(this.id);
        this.setSaveState('saved');
      }
      this.updateStatsSoon();
      return;
    }
    this.changed = true;
    if (this.saveState !== 'conflict' && this.saveState !== 'saving') this.setSaveState('dirty');
    else this.notify();
    this.scheduleSave();
    this.writeDraftSoon();
    this.updateStatsSoon();
  }

  scheduleSave() {
    clearTimeout(this.saveTimer);
    if (!this.changed || this.saveState === 'conflict') return;
    const delay = Number(state.settings['autosave.delay']);
    if (!delay) return;
    this.saveTimer = setTimeout(() => this.save(), delay * 1000);
  }

  writeDraft() {
    if (!this.changed || this.kind !== 'library') return;
    const content = this.editor.getContent();
    if (content === this.savedContent && this.eol === this.doc.eol) return;
    saveDraft(this.id, { content, baseHash: this.baseHash, eol: this.eol, title: this.title });
  }

  checkDraft() {
    const draft = loadDraft(this.id);
    if (!draft) return;
    if (draft.content === this.savedContent) {
      clearDraft(this.id);
      return;
    }
    const changedSince = draft.baseHash && draft.baseHash !== this.baseHash;
    this.showNotice({
      id: 'draft',
      type: 'info',
      text: `This browser kept changes to this document from ${formatRelative(draft.at)} that never reached the server.${
        changedSince ? ' The document was also changed since then; restoring your changes replaces that version.' : ''}`,
      actions: [
        { label: 'Restore my changes', primary: true, onClick: () => this.restoreDraft(draft) },
        {
          label: 'Discard them',
          onClick: () => {
            clearDraft(this.id);
            this.hideNotice('draft');
          },
        },
      ],
    });
  }

  async restoreDraft(draft) {
    this.hideNotice('draft');
    if (draft.eol) this.eol = draft.eol === 'crlf' ? 'crlf' : 'lf';
    this.suppressChange = true;
    try {
      await this.editor.setContent(draft.content);
    } finally {
      this.suppressChange = false;
    }
    this.renderStatus();
    this.changed = true;
    this.setSaveState('dirty');
    this.scheduleSave();
    this.updateStats();
  }

  /**
   * Save to the server. Resolves true when everything is saved. `manual` (Ctrl+S) also keeps a
   * snapshot more often; `force` overwrites a version changed somewhere else.
   */
  async save({ manual = false, force = false } = {}) {
    if (!this.editable) return this.kind !== 'library' || !this.changed;
    clearTimeout(this.saveTimer);
    if (this.saveState === 'conflict' && !force) return false;
    if (this.saving) {
      // A save is on its way: wait for it, then save whatever changed in the meantime.
      await this.saving;
      return this.save({ manual });
    }
    const content = this.editor.getContent();
    const eol = this.eol;
    if (!force && content === this.savedContent && eol === this.doc.eol) {
      this.changed = false;
      clearDraft(this.id);
      if (this.saveState !== 'saved') this.setSaveState('saved');
      return true;
    }
    this.setSaveState('saving');
    this.saving = this.send(content, eol, manual, force);
    let ok = false;
    try {
      ok = await this.saving;
    } finally {
      this.saving = null;
      this.notify();
    }
    return ok && !this.changed;
  }

  async send(content, eol, manual, force) {
    try {
      const res = await api.post('document.save', { id: this.id, content, base_hash: this.baseHash, manual, force, eol });
      this.savedContent = content;
      this.baseHash = res.document.hash;
      this.retryDelay = 0;
      this.lastSavedAt = new Date();
      this.applyMeta(res.document);
      this.hideNotice('conflict');
      if (this.editor.getContent() === content && this.eol === eol) {
        this.changed = false;
        clearDraft(this.id);
        this.setSaveState('saved');
      } else {
        this.setSaveState('dirty');
        this.scheduleSave();
      }
      if (!res.unchanged) emit('doc-saved', res.document);
      return true;
    } catch (err) {
      this.saveFailed(err);
      return false;
    }
  }

  saveFailed(err) {
    this.writeDraft();
    if (err.code === 'conflict') {
      this.setSaveState('conflict');
      this.showConflict(err.extra.document);
    } else if (err.code === 'trashed') {
      this.setSaveState('error', err.message);
      this.showNotice({
        id: 'trashed',
        text: 'This document was moved to the trash somewhere else, so your changes could not be saved.',
        actions: [{ label: 'Restore it and save', primary: true, onClick: () => this.restoreAndSave() }],
      });
    } else if (err.code === 'not_found') {
      this.setSaveState('error', err.message);
      this.showNotice({
        id: 'deleted',
        text: 'This document was deleted somewhere else. Your text is still here.',
        actions: [{ label: 'Save it as a new document', primary: true, onClick: () => this.saveAsNew() }],
      });
    } else if (err.status === 401) {
      this.setSaveState('signedout');
    } else if (err.status === 0) {
      this.setSaveState('offline', err.message);
      this.retryLater();
    } else if (err.status === 413 || err.status === 422) {
      this.setSaveState('error', err.message);
      errorToast(err, 'Couldn’t save.');
    } else {
      this.setSaveState('error', err.message);
      if (!this.retryDelay) errorToast(err, 'Couldn’t save.');
      this.retryLater();
    }
  }

  retryLater() {
    this.retryDelay = Math.min(this.retryDelay ? this.retryDelay * 2 : 5, 60);
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.save(), this.retryDelay * 1000);
  }

  /** Try again now (after signing in again, or when the connection comes back). */
  retrySave() {
    if (this.changed && this.saveState !== 'conflict') {
      this.retryDelay = 0;
      this.save();
    }
  }

  showConflict(theirs) {
    this.showNotice({
      id: 'conflict',
      text: `This document was changed somewhere else (${formatRelative(theirs.updated_at)}) after you opened it here. Your changes are not saved yet.`,
      actions: [
        { label: 'Keep my version', primary: true, onClick: () => this.keepMine() },
        { label: 'Load the other version', onClick: () => this.loadTheirs(true) },
        { label: 'Save mine as a copy', onClick: () => this.saveMineAsCopy() },
      ],
    });
  }

  async keepMine() {
    this.hideNotice('conflict');
    this.setSaveState('dirty');
    await this.save({ manual: true, force: true });
  }

  async loadTheirs(ask) {
    if (ask && !(await confirmDialog({
      title: 'Load the other version?',
      message: 'Your changes in this tab will be replaced. Choose “Save mine as a copy” first if you want to keep them.',
      confirmLabel: 'Load the other version',
      danger: true,
    }))) return;
    try {
      const data = await api.get('document', { id: this.id });
      await this.replaceContent(data.content, data.document);
    } catch (err) {
      errorToast(err);
    }
  }

  async replaceContent(content, meta) {
    this.savedContent = content;
    this.baseHash = meta.hash;
    this.eol = meta.eol === 'crlf' ? 'crlf' : 'lf';
    this.applyMeta(meta);
    this.suppressChange = true;
    try {
      await this.editor.setContent(content);
    } finally {
      this.suppressChange = false;
    }
    this.changed = false;
    clearDraft(this.id);
    this.hideNotice('conflict');
    this.renderStatus();
    this.setSaveState('saved');
    this.updateStats();
  }

  async saveMineAsCopy() {
    try {
      const res = await api.post('document.create', {
        type: this.type,
        ext: this.doc.ext,
        title: `${this.title} (my version)`,
        content: this.editor.getContent(),
        eol: this.eol,
        folder_id: this.doc.folder_id,
        tags: this.doc.tags,
        font: this.doc.font,
        allow_duplicate: true,
      });
      toast(`Saved your version as “${res.document.title}”.`, { type: 'success' });
      emit('docs-changed');
      refreshLibrary().catch(() => {});
      await this.loadTheirs(false);
      emit('open-doc', res.document.id);
    } catch (err) {
      errorToast(err);
    }
  }

  async restoreAndSave() {
    const doc = await actions.restoreDocument(this.doc);
    if (!doc) return;
    this.hideNotice('trashed');
    this.doc.trashed_at = null;
    this.save({ manual: true });
  }

  async saveAsNew() {
    try {
      const res = await api.post('document.create', {
        type: this.type,
        ext: this.doc.ext,
        title: this.title,
        content: this.editor.getContent(),
        eol: this.eol,
        font: this.doc.font,
        allow_duplicate: true,
      });
      this.changed = false;
      clearDraft(this.id);
      emit('docs-changed');
      refreshLibrary().catch(() => {});
      emit('replace-tab', { key: this.key, id: res.document.id });
    } catch (err) {
      errorToast(err);
    }
  }

  /** A file from the computer goes into the library. */
  async saveToLibrary() {
    const body = {
      type: this.type,
      ext: this.local.ext,
      title: this.local.title,
      content: this.editor.getContent(),
      eol: this.local.eol === 'crlf' ? 'crlf' : 'lf',
      font: this.doc.font,
    };
    let res;
    try {
      res = await api.post('document.create', body);
    } catch (err) {
      if (err.code !== 'duplicate') {
        errorToast(err, 'Couldn’t save to the library.');
        return;
      }
      const existing = err.extra.duplicates?.[0];
      const choice = await openDialog({
        title: 'Already in your library',
        content: h('p', { text: `This file is already in your library as “${existing?.title}”.` }),
        buttons: [
          { label: 'Cancel', cancel: true },
          { label: 'Save another copy', value: 'copy' },
          { label: 'Open it', value: 'open', primary: true },
        ],
      });
      if (choice === 'open' && existing) {
        emit('replace-tab', { key: this.key, id: existing.id });
        return;
      }
      if (choice !== 'copy') return;
      try {
        res = await api.post('document.create', { ...body, allow_duplicate: true });
      } catch (err2) {
        errorToast(err2, 'Couldn’t save to the library.');
        return;
      }
    }
    toast(`Saved “${res.document.title}” to your library.`, { type: 'success' });
    emit('docs-changed');
    refreshLibrary().catch(() => {});
    emit('replace-tab', { key: this.key, id: res.document.id });
  }

  // ------------------------------------------------------------------ Showing and closing

  onShow() {
    this.updateCursor();
    this.updateStatsSoon();
  }

  focus() {
    this.editor?.focus();
  }

  destroy() {
    clearTimeout(this.saveTimer);
    this.writeDraftSoon.flush();
    this.updateStatsSoon.cancel();
    this.saveFontSoon.flush();
    for (const off of this.unsubscribe) off();
    this.editor?.destroy();
    this.el.remove();
  }
}
