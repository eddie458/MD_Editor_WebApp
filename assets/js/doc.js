// An open document: its toolbar, editor, outline, status bar, autosave, conflict handling and drafts.
import { api } from './api.js';
import { emit, folderById, folderPath, on, refreshLibrary, signedIn, state, store } from './state.js';
import {
  copyText, debounce, errorToast, formatDateTime, formatNumber, formatRelative, h, isMac, modName,
  openDialog, openMenu, openPopover, toast, confirmDialog,
} from './ui.js';
import { icon } from './icons.js';
import { applyFont, effectiveFont, openFontPicker } from './fonts.js';
import { ENCODINGS, downloadNameFor, encodingLabel, eolLabel, rereadLocalFile, stripExt } from './files.js';
import { MarkdownEditor } from './editor-md.js';
import { TextEditor } from './editor-text.js';
import { handleAnchorClicks } from './viewer.js';
import { pickImages } from './images.js';
import { clearDraft, loadDraft, saveDraft } from './drafts.js';
import { exportDialog } from './dialogs.js';
import * as actions from './actions.js';
import { OutlinePanel } from './outline.js';
import { openEmojiPicker } from './emoji.js';
import { textToolsMenu } from './texttools.js';
import { copyFormatted, exportDialog as openExportDialog, exportPdf } from './export.js';
import { isFullscreen, toggleFullscreen } from './fullscreen.js';
import { pageWidthControl } from './theme.js';
import {
  LANGUAGES, badgeFor, guessLanguage, languageForFile, languageFromFirstLine, languageOf, markdownCodeBlock,
} from './languages.js';
import { classHighlighter, createCodeEditor } from './cm.js';
import { docHash } from './routes.js';

/** Reading speed for the reading time in the status bar (words a minute). */
const READING_WPM = 230;
/** Markdown longer than this (in characters) opens in Source view: the visual editor gets slow. */
const LARGE = 400_000;
const MODES = ['read', 'visual', 'source'];
const TYPE_NAMES = { markdown: 'Markdown document', text: 'Plain text document', code: 'Code file' };
let localCount = 0;

const narrowQuery = window.matchMedia('(max-width: 860px)');
const narrowScreen = () => narrowQuery.matches;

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
  locked: 'Locked — unlock to edit',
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
        language: file.language ?? null,
        locked: false,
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
    local?.pictures?.retain(); // Pictures from the folder or .zip the file was opened from.
    this.key = kind === 'library' ? `doc:${doc.id}` : `local:${++localCount}`;
    this.savedContent = content;
    this.baseHash = doc.hash || null;
    this.eol = doc.eol === 'crlf' ? 'crlf' : 'lf';
    this.changed = false;
    this.saving = null;
    this.suppressChange = false;
    this.saveState = kind === 'local' ? 'local' : doc.trashed_at ? 'trash' : doc.locked ? 'locked' : 'saved';
    this.saveMessage = '';
    this.lastSavedAt = null;
    this.retryDelay = 0;
    this.listeners = new Set();
    const view = store.get(`textview.${this.key}`, {});
    const prefix = doc.type === 'code' ? 'code' : 'text';
    this.wrap = view.wrap ?? !!state.settings[`${prefix}.wrap`];
    this.lineNumbers = view.lineNumbers ?? !!state.settings[`${prefix}.line_numbers`];
    this.codeView = store.get(`codeview.${this.key}`, {});
    this.outlineOpen = doc.type === 'markdown' && !narrowScreen() && store.get('outline.open', window.innerWidth >= 1200);

    this.writeDraftSoon = debounce(() => this.writeDraft(), 800);
    this.updateStatsSoon = debounce(() => this.updateStats(), 400);
    this.saveFontSoon = debounce(() => this.saveFont(), 600);
    this.refreshOutlineSoon = debounce(() => this.refreshOutline(), 500);
    this.onScreenChange = () => {
      if (narrowScreen() && this.outlineOpen) this.toggleOutline(false, { remember: false });
      else this.renderToolbar();
    };
    narrowQuery.addEventListener('change', this.onScreenChange);
    this.unsubscribe = [
      on('settings', () => {
        this.applyFont();
        this.applyCodeSettings();
      }),
      on('doc-updated', (meta) => {
        if (this.kind === 'library' && meta.id === this.doc.id) this.applyMeta(meta);
      }),
      on('fullscreen', () => this.renderToolbar()),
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
  get locked() { return !!this.doc.locked; }
  /** Rename, move, tag and lock: a library document out of the trash, when signed in. */
  get manageable() { return this.kind === 'library' && !this.trashed && signedIn(); }
  /** Change the text: also not while the document is locked. */
  get editable() { return this.manageable && !this.locked; }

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
    this.el = h('section', { class: `pane doc-pane doc-${this.type}`, hidden: true });
    this.toolbar = h('div', { class: 'doc-toolbar' });
    this.noticeArea = h('div', { class: 'doc-notices' });
    this.findSlot = h('div', { class: 'doc-find' });
    this.contentEl = h('div', { class: 'doc-content' });
    this.bodyEl = h('div', { class: 'doc-body' }, this.contentEl);
    this.statusEl = h('div', { class: 'statusbar' });
    this.el.append(this.toolbar, this.noticeArea, this.findSlot, this.bodyEl, this.statusEl);
    handleAnchorClicks(this.contentEl);
    if (this.type === 'markdown') {
      this.outline = new OutlinePanel({
        onPick: (index) => {
          this.editor?.revealOutline(index);
          if (narrowScreen()) this.toggleOutline(false);
        },
        onClose: () => this.toggleOutline(false),
      });
      // Keep the outline's current heading in step with scrolling (scroll events don't bubble).
      let pending = false;
      this.contentEl.addEventListener('scroll', () => {
        if (!this.outlineOpen || pending) return;
        pending = true;
        requestAnimationFrame(() => {
          pending = false;
          this.outline.setActive(this.editor?.outlineActive() ?? -1);
        });
      }, { capture: true, passive: true });
    }
  }

  async mount() {
    this.applyFont();
    this.applyCodeSettings();
    this.detectLanguage();
    this.renderStatus();
    await this.createEditor(this.savedContent, this.initialMode());
    this.updateStats();
    if (this.trashed) this.showTrashNotice();
    if (this.editable) this.checkDraft();
    if (this.outlineOpen) this.toggleOutline(true, { remember: false });
    this.guessLanguageFromContent();
  }

  /** Whether the code file's language comes from nothing yet: no choice and a name that says nothing. */
  languageUnknown() {
    return this.type === 'code' && !this.doc.language && !languageForFile(this.doc.title);
  }

  /** A code file whose name says nothing about its language: take it from the first line ("#!/usr/bin/env python3"). */
  detectLanguage() {
    if (this.languageUnknown() && !this.doc.detectedLanguage) {
      this.doc.detectedLanguage = languageFromFirstLine(this.savedContent);
    }
  }

  /** …or, when the first line says nothing either, from what the code looks like. */
  async guessLanguageFromContent() {
    if (!this.languageUnknown() || this.doc.detectedLanguage) return;
    const guess = await guessLanguage(this.editor?.getContent() ?? this.savedContent);
    if (!guess || !this.languageUnknown() || this.doc.detectedLanguage || !this.editor) return;
    this.doc.detectedLanguage = guess;
    this.applyLanguage();
    this.renderStatus();
    this.renderToolbar();
  }

  async createEditor(content, mode) {
    const callbacks = {
      onChange: () => this.handleChange(),
      onCursor: () => this.updateCursor(),
    };
    if (this.type === 'markdown') {
      this.editor = new MarkdownEditor({
        host: this.contentEl,
        findHost: this.findSlot,
        content,
        mode,
        editable: this.editable,
        documentId: this.id,
        pictures: this.local?.pictures && this.local.path ? (src) => this.local.pictures.url(this.local.path, src) : null,
        onMode: (m) => this.modeChanged(m),
        ...callbacks,
      });
    } else {
      const code = this.codeSettings();
      this.editor = new TextEditor({
        host: this.contentEl,
        content,
        editable: this.editable,
        wrap: this.wrap,
        lineNumbers: this.lineNumbers,
        kind: this.type,
        language: this.type === 'code' ? languageOf(this.doc) : null,
        tabSize: code.tabSize,
        indentWithTabs: code.tabs,
        whitespace: code.whitespace,
        ...callbacks,
      });
    }
    this.renderToolbar();
    await this.editor.mount();
    this.renderToolbar();
    if (this.pendingLines) {
      const lines = this.pendingLines;
      this.pendingLines = null;
      this.showLines(lines);
    }
  }

  /** Rebuild the editor (after locking or unlocking), keeping the text. */
  async remountEditor() {
    this.closePretty();
    const content = this.editor ? this.editor.getContent() : this.savedContent;
    const mode = this.editor?.mode;
    this.editor?.destroy();
    this.contentEl.className = 'doc-content';
    this.contentEl.replaceChildren();
    this.findSlot.replaceChildren();
    const next = this.type === 'markdown'
      ? (this.editable ? (MODES.includes(mode) ? mode : this.initialMode()) : (mode === 'source' ? 'source' : 'read'))
      : 'edit';
    await this.createEditor(content, next);
    this.renderStatus();
    this.refreshOutline();
    if (this.editable && !this.changed) this.checkDraft();
    else this.hideNotice('draft');
  }

  /** Tab width, tabs or spaces, and visible whitespace for a code file. */
  codeSettings() {
    const s = state.settings;
    return {
      tabSize: this.codeView.tabSize ?? (Number(s['code.tab_size']) || 4),
      tabs: this.codeView.tabs ?? s['code.indent'] === 'tabs',
      whitespace: this.codeView.whitespace ?? !!s['code.whitespace'],
    };
  }

  applyCodeSettings() {
    this.el.classList.toggle('no-ligatures', this.type === 'code' && !state.settings['code.ligatures']);
    if (this.type !== 'code' || !this.editor?.source) return;
    const code = this.codeSettings();
    this.editor.setIndent(code.tabSize, code.tabs);
    this.editor.setWhitespace(code.whitespace);
  }

  saveCodeView(change) {
    this.codeView = { ...this.codeView, ...change };
    store.set(`codeview.${this.key}`, this.codeView);
    this.applyCodeSettings();
    this.renderStatus();
    this.renderToolbar();
  }

  /** Highlight lines from a link such as #/doc/12?L=10-20 (text and code files). */
  showLines(lines) {
    if (!lines || this.type === 'markdown') return;
    if (!this.editor?.source) {
      this.pendingLines = lines;
      return;
    }
    this.editor.showLines(lines.from, lines.to);
  }

  /** A link to the selected lines, to share or to keep in notes. */
  async copyLineLink() {
    const lines = this.editor?.selectedLines?.();
    if (!lines || this.kind !== 'library') return;
    const url = `${location.origin}${location.pathname}${location.search}${docHash(this.id, lines)}`;
    const ok = await copyText(url);
    toast(ok ? `Copied a link to ${lines.to > lines.from ? `lines ${lines.from}–${lines.to}` : `line ${lines.from}`}.` : 'The link could not be copied.', { timeout: 3000 });
  }

  // ------------------------------------------------------------------ Outline

  toggleOutline(on = !this.outlineOpen, { remember = true } = {}) {
    if (!this.outline) return;
    this.outlineOpen = on;
    if (remember && !narrowScreen()) store.set('outline.open', on);
    if (on) {
      if (!this.outline.el.isConnected) this.bodyEl.append(this.outline.el);
      this.refreshOutline();
    } else {
      this.outline.el.remove();
    }
    this.bodyEl.classList.toggle('with-outline', on);
    this.renderToolbar();
  }

  refreshOutline() {
    if (!this.outlineOpen || !this.outline || !this.editor?.outline) return;
    this.outline.update(this.editor.outline());
    this.outline.setActive(this.editor.outlineActive());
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
    this.refreshOutline();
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
        text: badgeFor(this.doc),
        title: TYPE_NAMES[this.type] || '',
      }),
      this.locked ? h('span', { class: 'doc-locked', title: 'Locked: unlock to edit' }, icon('lock', 14)) : null,
      this.manageable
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

    const tools = h('div', { class: 'toolbar-group toolbar-tools' });
    const narrow = narrowScreen();
    this.overflowTools = [];
    for (const tool of this.toolList(mode)) {
      if (narrow && !tool.keep) {
        this.overflowTools.push(tool);
        continue;
      }
      tools.append(toolButton(tool.icon, tool.label, (e) => tool.run(e.currentTarget), { pressed: tool.pressed ?? null, className: tool.className || '' }));
    }
    if (this.kind === 'local' && signedIn()) {
      tools.append(h('button', { type: 'button', class: 'btn btn-primary btn-small', title: 'Save to library', onClick: () => this.saveToLibrary() },
        icon('save', 14), h('span', { class: 'btn-label', text: 'Save to library' })));
    }
    tools.append(toolButton('more', 'More', (e) => this.openMore(e.currentTarget)));
    parts.push(tools);
    this.toolbar.replaceChildren(...parts);
  }

  /**
   * The toolbar's buttons for the current view: { icon, label, run(anchor), pressed, keep }.
   * `keep` buttons stay on a phone; the others move to the More menu there.
   */
  toolList(mode) {
    const isMd = this.type === 'markdown';
    const writing = isMd ? this.editable && (mode === 'visual' || mode === 'source') : this.editable;
    const list = [];
    if (isMd && writing) {
      list.push({ icon: 'image', label: 'Add an image', menuLabel: 'Add an image…', run: () => this.addImages() });
    }
    if (writing && this.type !== 'code') {
      list.push({ icon: 'smile', label: 'Emoji (or type :smile:)', menuLabel: 'Emoji…', run: (anchor) => openEmojiPicker(anchor, (char) => this.editor.insertText(char)) });
    }
    if (!isMd || mode === 'source' || mode === 'visual') {
      list.push({ icon: 'replace', label: `Find and replace (${modName}+F)`, run: () => this.openSearch(), keep: true });
    }
    if (!isMd || mode === 'source') {
      list.push({ icon: 'wand', label: 'Text tools', menuLabel: 'Text tools…', run: (anchor) => this.openTextTools(anchor) });
    }
    if (!isMd) {
      list.push(
        { icon: 'gotoLine', label: `Go to line (${isMac ? '⌘⌥G' : 'Ctrl+G'})`, menuLabel: 'Go to line…', run: () => this.gotoLine() },
        { icon: 'wrap', label: 'Wrap long lines', run: () => this.toggleWrap(), pressed: this.wrap },
        { icon: 'lineNumbers', label: 'Line numbers', run: () => this.toggleLineNumbers(), pressed: this.lineNumbers },
      );
    }
    if (this.prettyKind()) {
      const kind = this.prettyKind();
      list.push({
        icon: 'braces',
        label: this.pretty ? 'Back to the file as it is' : `Pretty view: see the ${kind} formatted (the file stays as it is)`,
        menuLabel: 'Pretty view',
        run: () => this.togglePretty(),
        pressed: !!this.pretty,
      });
    }
    if (this.type === 'code') {
      const ws = this.codeSettings().whitespace;
      list.push(
        { icon: 'whitespace', label: 'Show spaces and tabs', run: () => this.saveCodeView({ whitespace: !ws }), pressed: ws },
        { icon: 'image', label: 'Copy the code (or the selected lines) as a picture', menuLabel: 'Copy as a picture', run: () => this.copyAsImage() },
      );
    }
    if (isMd) {
      list.push({ icon: 'outline', label: 'Outline', run: () => this.toggleOutline(), pressed: !!this.outlineOpen, keep: true });
    }
    const full = isFullscreen();
    list.push({
      icon: full ? 'minimize' : 'maximize',
      label: full ? 'Leave full screen (Esc)' : 'Full screen: only this document',
      menuLabel: full ? 'Leave full screen' : 'Full screen',
      run: () => toggleFullscreen(),
      pressed: full,
      keep: full,
    });
    list.push({ icon: 'font', label: 'Font', menuLabel: 'Font…', run: (anchor) => this.openFont(anchor) });
    if (this.manageable) {
      list.push({
        icon: this.locked ? 'lock' : 'unlock',
        label: this.locked ? 'Locked: click to unlock and edit' : 'Lock against changes',
        menuLabel: this.locked ? 'Unlock' : 'Lock against changes',
        run: () => this.toggleLock(),
        pressed: this.locked,
        className: this.locked ? 'lock-on' : '',
        inMore: true,
      });
    }
    if (this.kind === 'library' && !this.trashed) {
      list.push({
        icon: this.doc.favorite ? 'starFilled' : 'star',
        label: this.doc.favorite ? 'Remove from favorites' : 'Add to favorites',
        run: () => actions.toggleFavorite(this.doc),
        className: this.doc.favorite ? 'favorite-on' : '',
      });
    }
    return list;
  }

  openMore(anchor) {
    const items = [];
    const overflow = (this.overflowTools || []).filter((tool) => !tool.inMore);
    if (overflow.length) {
      for (const tool of overflow) {
        const item = { label: tool.menuLabel || tool.label, onClick: () => tool.run(anchor) };
        if (tool.pressed !== undefined) item.checked = !!tool.pressed;
        else item.icon = tool.icon;
        items.push(item);
      }
      items.push('sep');
    }
    if (this.type === 'markdown' && this.editor) {
      items.push(
        { label: 'Copy as formatted text', icon: 'copy', hint: 'email, Word, Docs', onClick: () => this.copyFormatted() },
        'sep',
      );
    }
    if (this.type === 'code' && this.editor) {
      items.push(
        { label: this.pretty ? `Copy the formatted ${this.pretty.kind}` : 'Copy all the code', icon: 'copy', onClick: () => this.copyAll() },
        { label: 'Copy as a Markdown code block', icon: 'copy', hint: 'selection or all', onClick: () => this.copyCodeBlock() },
        'sep',
      );
    }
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
        if (this.editable && this.type !== 'code') items.push(this.convertItem());
      }
      if (this.manageable) {
        items.push({ label: this.locked ? 'Unlock' : 'Lock against changes', icon: this.locked ? 'unlock' : 'lock', onClick: () => this.toggleLock() });
      }
      if (this.type !== 'markdown' && !this.trashed && !this.pretty) {
        const lines = this.editor?.selectedLines?.();
        if (lines) {
          items.push({
            label: lines.to > lines.from ? `Copy a link to lines ${lines.from}–${lines.to}` : `Copy a link to line ${lines.from}`,
            icon: 'link',
            onClick: () => this.copyLineLink(),
          });
        }
      }
      items.push('sep',
        { label: 'Version history…', icon: 'history', onClick: () => this.openHistory() },
        { label: 'Compare with…', icon: 'compare', onClick: () => this.compareWith() });
      const downloadLabel = this.type === 'code' ? `Download ${this.title}` : `Download (.${this.doc.ext})`;
      items.push('sep',
        { label: downloadLabel, icon: 'download', onClick: () => actions.downloadDocument(this.doc, this.editor.getContent(), this.eol) },
        { label: 'Download as…', icon: 'download', hint: 'encoding, line endings', onClick: () => this.exportCopy() });
    } else {
      if (signedIn()) items.push({ label: 'Save to library', icon: 'save', onClick: () => this.saveToLibrary() }, 'sep');
      if (this.type !== 'code') items.push(this.convertItem());
      if (this.local.bytes) items.push({ label: 'Reopen with another encoding…', icon: 'text', hint: encodingLabel(this.local.encoding), onClick: () => this.chooseEncoding(anchor) });
      items.push({ label: 'Compare with…', icon: 'compare', onClick: () => this.compareWith() });
      items.push({ label: 'Download as…', icon: 'download', hint: 'encoding, line endings', onClick: () => this.exportCopy() });
    }
    items.push(
      { label: 'Export as PDF or web page…', icon: 'share', onClick: () => this.exportAs() },
      { label: 'Print…', icon: 'printer', hint: `${modName}+P`, onClick: () => this.print() },
    );
    if (this.kind === 'library' && !this.trashed) {
      items.push('sep', { label: 'Move to trash', icon: 'trash', danger: true, onClick: () => this.trash() });
    }
    items.push('sep', { label: 'Close', icon: 'x', onClick: () => emit('close-tab', this.key) });
    openMenu(anchor, items, { align: 'end' });
  }

  /** The More menu item that turns plain text into Markdown, or Markdown into plain text. */
  convertItem() {
    const toMarkdown = this.type === 'text';
    const local = this.kind === 'local';
    return {
      label: toMarkdown
        ? (local ? 'Show as a Markdown document' : 'Turn into a Markdown document…')
        : (local ? 'Show as plain text' : 'Turn into a plain text document…'),
      icon: toMarkdown ? 'markdown' : 'text',
      onClick: () => this.convertTo(toMarkdown ? 'markdown' : 'text'),
    };
  }

  /**
   * Make a plain text document a Markdown document, or the other way round: the text stays
   * exactly as it is. A file from the computer is only shown the other way.
   */
  async convertTo(type) {
    if (type === this.type || this.type === 'code') return;
    if (this.kind === 'local') {
      const name = this.local.name;
      emit('replace-local', {
        key: this.key,
        file: { ...this.local, type, ext: type === 'markdown' ? 'md' : 'txt', title: stripExt(name) || name, language: null },
      });
      return;
    }
    if (!this.editable) return;
    const toMarkdown = type === 'markdown';
    const ok = await confirmDialog({
      title: toMarkdown ? 'Turn into a Markdown document?' : 'Turn into a plain text document?',
      message: toMarkdown
        ? `“${this.title}” will be saved as a Markdown file (.md) and shown with its headings, lists and links. The text itself stays exactly as it is.`
        : `“${this.title}” will be saved as a plain text file (.txt) and shown as it is written, Markdown marks and all. The text itself stays exactly as it is.`,
      confirmLabel: toMarkdown ? 'Turn into Markdown' : 'Turn into plain text',
    });
    if (!ok) return;
    if (this.changed && !(await this.save({ manual: true }))) {
      toast('Save your changes first; then the document can be turned into another kind.', { type: 'warning' });
      return;
    }
    try {
      const res = await api.post('document.convert', { id: this.id, type });
      // Reopen the tab as the new kind of document (this pane is replaced).
      emit('reload-doc', this.key);
      emit('doc-updated', res.document);
      toast(toMarkdown ? 'It’s a Markdown document now.' : 'It’s a plain text document now.', { timeout: 2500 });
    } catch (err) {
      errorToast(err, 'The document could not be turned into another kind.');
    }
  }

  /** Earlier versions of this library document: compare and restore. */
  async openHistory() {
    if (this.kind !== 'library' || !this.editor) return;
    const { openHistory } = await import('./history.js');
    await openHistory(this);
  }

  /** Show the differences between this document and another one (open, in the library, or a file). */
  async compareWith() {
    if (!this.editor) return;
    const [{ chooseCompareTarget, openCompare }, { allPanes }] = await Promise.all([import('./compare.js'), import('./tabs.js')]);
    const openPanes = allPanes()
      .filter((p) => p !== this && p.editor)
      .map((p) => ({ title: p.title, kind: p.kind, changed: p.changed, getText: () => p.editor.getContent() }));
    let libraryDocs = null;
    if (signedIn()) {
      try {
        libraryDocs = (await api.get('documents', { view: 'all', sort: 'updated' })).documents;
      } catch (err) {
        if (err.status === 401) return;
        libraryDocs = [];
      }
    }
    const other = await chooseCompareTarget({
      title: `Compare “${this.title}” with…`,
      openPanes,
      libraryDocs,
      excludeId: this.kind === 'library' ? this.id : null,
    });
    if (!other) return;
    await openCompare({
      title: `Compare “${this.title}”`,
      left: { label: this.title + (this.changed ? ' (not saved yet)' : ''), text: this.editor.getContent() },
      right: other,
    });
  }

  /** Read a file from the computer again in another encoding (when its letters look wrong). */
  chooseEncoding(anchor) {
    if (!this.local?.bytes) return;
    openMenu(anchor, [
      { heading: 'Reopen with encoding' },
      ...ENCODINGS.map((e) => ({
        label: e.label,
        checked: this.local.encoding === e.id,
        onClick: () => {
          if (this.local.encoding !== e.id) emit('replace-local', { key: this.key, file: rereadLocalFile(this.local, e.id) });
        },
      })),
      'sep',
      { note: 'When letters look wrong (Ã© for é), the file was probably saved in another encoding.' },
    ], { align: 'end' });
  }

  openFont(anchor) {
    openFontPicker(anchor, {
      type: this.type,
      own: this.doc.font,
      note: this.kind === 'library' ? 'Saved with this document.' : 'Only for this view.',
      extra: this.type === 'markdown' ? pageWidthControl() : null,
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
    this.pretty?.source.setWrap(this.wrap);
    store.set(`textview.${this.key}`, { wrap: this.wrap, lineNumbers: this.lineNumbers });
    this.renderToolbar();
  }

  toggleLineNumbers() {
    this.lineNumbers = !this.lineNumbers;
    this.editor.setLineNumbers(this.lineNumbers);
    this.pretty?.source.setLineNumbers(this.lineNumbers);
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

  exportInfo() {
    return { type: this.type, title: this.title, content: this.editor.getContent(), font: this.font(), doc: this.doc };
  }

  print() {
    return exportPdf(this.exportInfo()).catch((err) => errorToast(err, 'The document could not be printed.'));
  }

  exportAs() {
    return openExportDialog(this.exportInfo());
  }

  /** The CodeMirror editor on screen: the pretty view when it is open, else the document's. */
  get activeSource() {
    return this.pretty?.source ?? this.editor?.source ?? null;
  }

  /** The CodeMirror view the text tools work on (text and code, or Markdown's Source view). */
  cmView() {
    return this.activeSource?.view ?? null;
  }

  openSearch() {
    if (this.pretty) this.pretty.source.openSearch();
    else this.editor?.openSearch();
  }

  gotoLine() {
    if (this.pretty) this.pretty.source.gotoLine();
    else this.editor?.gotoLine();
  }

  // ------------------------------------------------------------------ Pretty view (JSON, XML)

  /** 'JSON' or 'XML' when this code file can be shown formatted, else null. */
  prettyKind() {
    if (this.type !== 'code') return null;
    const language = languageOf(this.doc);
    if (language === 'JSON' || language === 'JSON-LD') return 'JSON';
    if (language === 'XML') return 'XML';
    return null;
  }

  /**
   * Show the JSON or XML formatted, read only, beside the hidden editor. The text in the editor
   * and the stored file stay exactly as they are (the Text tools' Pretty JSON changes the text).
   */
  async togglePretty(on = !this.pretty) {
    if (!on) {
      this.closePretty();
      this.editor?.focus();
      return;
    }
    const kind = this.prettyKind();
    if (!kind || !this.editor || this.pretty) return;
    const { formatJson, formatXml } = await import('./format.js');
    const { tabSize } = this.codeSettings();
    let text;
    try {
      const content = this.editor.getContent();
      text = kind === 'JSON' ? formatJson(content, tabSize) : formatXml(content, tabSize);
    } catch (err) {
      errorToast(err, `This ${kind} can’t be formatted.`);
      return;
    }
    const host = h('div', { class: 'doc-content doc-pretty editor-host' });
    this.contentEl.after(host);
    this.contentEl.hidden = true;
    const pretty = { host, source: null, kind };
    this.pretty = pretty;
    try {
      pretty.source = await createCodeEditor(host, {
        doc: text,
        language: 'code',
        languageName: kind,
        readOnly: true,
        spellcheck: false,
        wrap: this.wrap,
        lineNumbers: this.lineNumbers,
        tabSize,
        label: `${kind}, formatted`,
        onCursor: () => this.updateCursor(),
      });
    } catch (err) {
      if (this.pretty === pretty) this.pretty = null;
      host.remove();
      this.contentEl.hidden = false;
      errorToast(err, 'The pretty view could not be opened.');
      return;
    }
    if (this.pretty !== pretty) {
      // Closed (or the document changed) while the editor was loading.
      pretty.source.destroy();
      host.remove();
      return;
    }
    pretty.source.view.dom.classList.add('code-editor');
    this.showNotice({
      id: 'pretty',
      type: 'info',
      text: `Pretty view: the ${kind} formatted, read only. The file itself is unchanged.`,
      actions: [{ label: 'Back to the file', onClick: () => this.togglePretty(false) }],
    });
    this.renderToolbar();
    this.updateCursor();
  }

  closePretty() {
    const pretty = this.pretty;
    if (!pretty) return;
    this.pretty = null;
    pretty.source?.destroy();
    pretty.host.remove();
    this.contentEl.hidden = false;
    this.hideNotice('pretty');
    this.renderToolbar();
    this.updateCursor();
  }

  /** The file name the document has on the computer ("Plan.md", "main.py"). */
  fileName() {
    return this.kind === 'local' ? this.local.name : downloadNameFor(this.doc);
  }

  /** Where the document is in the library: "Work/Notes/Plan.md". */
  libraryPath() {
    if (this.kind !== 'library') return null;
    return [...folderPath(this.doc.folder_id).map((f) => f.name), this.fileName()].join('/');
  }

  /** The selected code, or all of it, as a Markdown code block. */
  codeBlock() {
    const view = this.cmView();
    const text = view ? view.state.doc.toString() : this.editor?.getContent() ?? '';
    const selected = view
      ? view.state.selection.ranges.filter((r) => !r.empty).map((r) => view.state.sliceDoc(r.from, r.to)).join('\n')
      : '';
    const code = selected || text;
    return code.trim() ? markdownCodeBlock(code, languageOf(this.doc)) : '';
  }

  /** Copy a Markdown document with its formatting, for an email, Word or Google Docs. */
  copyFormatted() {
    // Started right away (not after an await): browsers only allow copying during the click.
    copyFormatted(this.exportInfo())
      .then((ok) => toast(ok ? 'Copied with its formatting: paste it into an email, Word or Google Docs.' : 'Copying didn’t work in this browser.', { type: ok ? 'info' : 'error', timeout: ok ? 4000 : 5000 }))
      .catch((err) => errorToast(err, 'The document could not be copied.'));
  }

  /** Copy the whole text on screen (the formatted JSON or XML in the pretty view). */
  async copyAll() {
    const text = this.cmView()?.state.doc.toString() ?? this.editor?.getContent() ?? '';
    if (!text) {
      toast('There is nothing to copy.', { timeout: 2000 });
      return;
    }
    const ok = await copyText(text);
    toast(ok ? (this.pretty ? `Copied the formatted ${this.pretty.kind}.` : 'Copied all the code.') : 'Copying didn’t work in this browser.', { type: ok ? 'info' : 'error', timeout: 2500 });
  }

  async copyCodeBlock() {
    const block = this.codeBlock();
    if (!block) {
      toast('There is nothing to copy.', { timeout: 2000 });
      return;
    }
    const ok = await copyText(block);
    toast(ok ? 'Copied as a Markdown code block.' : 'Copying didn’t work in this browser.', { type: ok ? 'info' : 'error', timeout: 2500 });
  }

  openTextTools(anchor) {
    const cm = this.editor?.source?.cm;
    openMenu(anchor, textToolsMenu(() => this.cmView(), {
      code: this.type === 'code',
      tabSize: this.type === 'code' ? this.codeSettings().tabSize : 4,
      cm: cm || null,
      toggleComment: cm ? (view) => cm.toggleComment(view) : null,
      fileName: this.fileName(),
      libraryPath: this.libraryPath(),
      codeBlock: this.type === 'code' ? () => this.codeBlock() : null,
    }), { align: 'end' });
  }

  async copyAsImage() {
    const source = this.activeSource;
    if (!source) return;
    const { copyEditorImage } = await import('./codeimage.js');
    copyEditorImage(source.cm, source.view, classHighlighter(source.cm), { title: this.title, tabSize: this.codeSettings().tabSize });
  }

  async toggleLock() {
    if (!this.manageable) return;
    const locking = !this.locked;
    if (locking && this.changed && !(await this.save({ manual: true }))) {
      toast('Save your changes first; then the document can be locked.', { type: 'warning' });
      return;
    }
    try {
      const res = await api.post('document.update', { id: this.id, locked: locking });
      emit('doc-updated', res.document);
      toast(locking ? 'Locked. Unlock it to edit again.' : 'Unlocked.', { timeout: 2500 });
    } catch (err) {
      errorToast(err, locking ? 'The document could not be locked.' : 'The document could not be unlocked.');
    }
  }

  // ------------------------------------------------------------------ Language (code files)

  openLanguagePicker(anchor) {
    const fromName = languageForFile(this.title);
    const detected = fromName ? null : this.doc.detectedLanguage;
    const automatic = fromName ? `From the file name (${fromName})` : detected ? `From the content (${detected})` : 'From the file name';
    const current = this.doc.language || null;
    const input = h('input', { type: 'search', class: 'lang-search', placeholder: 'Find a language', 'aria-label': 'Find a language', spellcheck: 'false', autocomplete: 'off' });
    const list = h('div', { class: 'lang-list', role: 'listbox', 'aria-label': 'Languages' });
    const choose = (value) => {
      handle.close();
      this.setLanguage(value);
    };
    const option = (label, value, hint = '') => h('button', {
      type: 'button',
      class: `lang-option${(value ?? null) === current ? ' active' : ''}`,
      role: 'option',
      'aria-selected': String((value ?? null) === current),
      onClick: () => choose(value),
    }, h('span', { text: label }), hint ? h('span', { class: 'lang-hint', text: hint }) : null);
    const fill = () => {
      const q = input.value.trim().toLowerCase();
      const matches = LANGUAGES.filter((l) => !q || l.name.toLowerCase().includes(q) || (l.alias || []).some((a) => a.includes(q)) || (l.ext || []).some((e) => e === q.replace(/^\./, '')));
      list.replaceChildren(...[
        q ? null : option(automatic, null),
        q ? null : option('Plain text', 'Plain text'),
        ...matches.map((l) => option(l.name, l.name, (l.ext || []).slice(0, 3).map((e) => `.${e}`).join(' '))),
      ].filter(Boolean));
      if (!list.childElementCount) list.append(h('p', { class: 'lang-empty', text: 'No language with that name.' }));
    };
    input.addEventListener('input', fill);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        list.querySelector('.lang-option')?.click();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        list.querySelector('.lang-option')?.focus();
      }
    });
    list.addEventListener('keydown', (e) => {
      const options = [...list.querySelectorAll('.lang-option')];
      const i = options.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        options[Math.min(i + 1, options.length - 1)]?.focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (i <= 0) input.focus();
        else options[i - 1].focus();
      }
    });
    fill();
    const handle = openPopover(anchor, h('div', { class: 'lang-picker' }, input, list), { label: 'Language', align: 'end' });
    input.focus();
  }

  async setLanguage(language) {
    if ((this.doc.language || null) === (language || null)) return;
    if (this.kind === 'library' && this.manageable) {
      try {
        // applyMeta switches the highlighting when the change comes back.
        const res = await api.post('document.update', { id: this.id, language });
        emit('doc-updated', res.document);
      } catch (err) {
        errorToast(err, 'The language was not saved.');
      }
      return;
    }
    this.doc.language = language;
    this.renderStatus();
    this.applyLanguage();
  }

  async applyLanguage() {
    if (this.pretty && this.prettyKind() !== this.pretty.kind) this.closePretty();
    const name = languageOf(this.doc);
    const found = await this.editor?.setLanguage?.(name);
    if (name && found === false) toast(`Highlighting for ${name} could not be loaded.`, { type: 'warning' });
  }

  openIndentMenu(anchor) {
    const code = this.codeSettings();
    openMenu(anchor, [
      { heading: 'The Tab key inserts' },
      { label: 'Spaces', checked: !code.tabs, onClick: () => this.saveCodeView({ tabs: false }) },
      { label: 'A tab character', checked: code.tabs, onClick: () => this.saveCodeView({ tabs: true }) },
      { heading: 'Tab width' },
      ...[2, 4, 8].map((n) => ({ label: `${n}`, checked: code.tabSize === n, onClick: () => this.saveCodeView({ tabSize: n }) })),
      'sep',
      { note: 'For this file in this browser. Defaults are in Settings.' },
    ], { align: 'end' });
  }

  /** Apply new details from the server (never the content hash: only loads and saves set that). */
  applyMeta(meta) {
    const { hash, ...rest } = meta;
    const wasLocked = this.locked;
    const oldLanguage = languageOf(this.doc);
    this.doc = { ...this.doc, ...rest };
    this.renderToolbar();
    this.applyFont();
    if (this.type === 'code' && languageOf(this.doc) !== oldLanguage) {
      this.applyLanguage();
      this.renderStatus();
    }
    if (wasLocked !== this.locked && this.editor) {
      if (!this.changed && !this.trashed) this.setSaveState(this.locked ? 'locked' : 'saved');
      this.remountEditor();
    }
    this.notify();
  }

  // ------------------------------------------------------------------ Status bar

  renderStatus() {
    this.saveEl = h('span', { class: 'status-save' });
    this.cursorEl = h('span', { class: 'status-cursor' });
    this.statsEl = h('span', { class: 'status-stats' });
    let eol;
    if (this.editable) {
      eol = h('button', { type: 'button', class: 'status-btn status-eol', title: 'Line endings used when saving', text: eolLabel(this.eol) });
      eol.addEventListener('click', () => this.chooseEol(eol));
    } else {
      const label = this.local ? (this.local.mixedEol ? `Mixed (mostly ${eolLabel(this.local.eol)})` : eolLabel(this.local.eol)) : eolLabel(this.eol);
      eol = h('span', { class: 'status-eol', title: 'Line endings', text: label });
    }
    let encoding;
    if (this.local?.bytes) {
      encoding = h('button', { type: 'button', class: 'status-btn status-encoding', title: 'Text encoding: reopen the file with another', text: encodingLabel(this.local.encoding) });
      encoding.addEventListener('click', () => this.chooseEncoding(encoding));
    } else {
      encoding = h('span', { class: 'status-encoding', title: 'Text encoding', text: this.local ? encodingLabel(this.local.encoding) : 'UTF-8' });
    }
    let kind;
    let indent = null;
    if (this.type === 'code') {
      const language = languageOf(this.doc) || 'Plain text';
      const how = this.doc.language ? '' : languageForFile(this.title) ? ' (from the file name)' : this.doc.detectedLanguage ? ' (from the content)' : '';
      kind = h('button', { type: 'button', class: 'status-btn status-kind', title: `Language for highlighting${how}`, text: language });
      kind.addEventListener('click', () => this.openLanguagePicker(kind));
      const code = this.codeSettings();
      indent = h('button', { type: 'button', class: 'status-btn status-indent', title: 'Indentation', text: code.tabs ? `Tabs: ${code.tabSize}` : `Spaces: ${code.tabSize}` });
      indent.addEventListener('click', () => this.openIndentMenu(indent));
    } else {
      kind = h('span', { class: 'status-kind', text: this.type === 'markdown' ? 'Markdown' : 'Plain text' });
    }
    this.statusEl.replaceChildren(...[this.saveEl, h('span', { class: 'grow' }), this.cursorEl, this.statsEl, indent, eol, encoding, kind].filter(Boolean));
    this.renderSaveState();
    this.updateCursor();
    this.updateStats();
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
    const info = this.pretty ? this.pretty.source?.cursorInfo() : this.editor?.cursorInfo?.();
    this.cursorEl.textContent = info
      ? `Ln ${formatNumber(info.line)}, Col ${formatNumber(info.col)}${info.selected ? ` (${formatNumber(info.selected)} selected)` : ''}`
      : '';
  }

  updateStats() {
    if (!this.editor || !this.statsEl) return;
    const text = this.editor.getContent();
    const chars = text.length;
    const charText = `${formatNumber(chars)} character${chars === 1 ? '' : 's'}`;
    if (this.type === 'code') {
      // Code: lines count for more than words.
      const lines = this.editor.source?.view?.state.doc.lines ?? text.split('\n').length;
      this.statsEl.textContent = `${formatNumber(lines)} line${lines === 1 ? '' : 's'} · ${charText}`;
      return;
    }
    const words = chars > 3_000_000 ? null : countWords(text);
    const wordText = words === null ? '' : `${formatNumber(words)} word${words === 1 ? '' : 's'} · `;
    let readText = '';
    if (words) {
      const minutes = Math.round(words / READING_WPM);
      readText = ` · ${minutes < 1 ? 'under 1' : formatNumber(minutes)} min read`;
    }
    this.statsEl.textContent = `${wordText}${charText}${readText}`;
    this.statsEl.title = words ? `Reading time at about ${READING_WPM} words a minute` : '';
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
    this.refreshOutlineSoon();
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
    this.closePretty();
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
    } else if (err.code === 'locked') {
      this.setSaveState('error', err.message);
      this.showNotice({
        id: 'locked',
        text: 'This document was locked somewhere else, so your changes could not be saved. Unlock it to save them.',
        actions: [{ label: 'Unlock and save', primary: true, onClick: () => this.unlockAndSave() }],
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
    this.closePretty();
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
        language: this.doc.language ?? null,
        title: this.type === 'code' ? this.title.replace(/(\.[^.]+)?$/, ' (my version)$1') : `${this.title} (my version)`,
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

  async unlockAndSave() {
    try {
      const res = await api.post('document.update', { id: this.id, locked: false });
      this.hideNotice('locked');
      this.doc.locked = false;
      emit('doc-updated', res.document);
      this.save({ manual: true });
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

  /**
   * A file from the computer goes into the library. Pictures beside it in the folder or .zip
   * it was opened from are uploaded too, and its links then point at the uploaded copies.
   */
  async saveToLibrary() {
    let content = this.editor.getContent();
    let media = [];
    if (this.type === 'markdown' && this.local.pictures && this.local.path) {
      try {
        const { bringLocalPictures } = await import('./importer.js');
        const result = await bringLocalPictures(content, this.local);
        ({ content, media } = result);
        if (result.problems.length) {
          const names = result.problems.map((p) => p.path.split('/').pop());
          toast(`${names.length === 1 ? 'A picture' : `${names.length} pictures`} couldn’t be added: ${names.slice(0, 3).join(', ')}${names.length > 3 ? '…' : ''}. ${result.problems[0].reason}`, { type: 'warning', timeout: 10000 });
        }
      } catch (err) {
        errorToast(err, 'The pictures could not be uploaded, so nothing was saved.');
        return;
      }
    }
    const body = {
      type: this.type,
      ext: this.local.ext,
      title: this.local.title,
      language: this.type === 'code' && this.doc.language !== this.local.language ? this.doc.language : null,
      content,
      eol: this.local.eol === 'crlf' ? 'crlf' : 'lf',
      font: this.doc.font,
      media,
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
    this.refreshOutlineSoon.cancel();
    narrowQuery.removeEventListener('change', this.onScreenChange);
    this.saveFontSoon.flush();
    for (const off of this.unsubscribe) off();
    this.closePretty();
    this.editor?.destroy();
    this.local?.pictures?.release();
    this.el.remove();
  }
}
