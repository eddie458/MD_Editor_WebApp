// The plain-text editor (.txt) and the code editor (any other text file): CodeMirror with find
// and replace, go to line, wrapping and line numbers. Code also gets highlighting for its
// language, folding, bracket matching and indentation. It only edits text; nothing in it is
// ever run.
import { createCodeEditor } from './cm.js';

export class TextEditor {
  /**
   * kind: 'text' or 'code'. language: the code's language name ("Python"), null for plain.
   * tabSize, indentWithTabs, whitespace: code settings.
   */
  constructor({ host, content, editable, wrap, lineNumbers, kind = 'text', language = null, tabSize = 4, indentWithTabs = false, whitespace = false, onChange, onCursor }) {
    this.host = host;
    this.content = content;
    this.editable = editable;
    this.wrap = wrap;
    this.lineNumbers = lineNumbers;
    this.kind = kind;
    this.language = language;
    this.tabSize = tabSize;
    this.indentWithTabs = indentWithTabs;
    this.whitespace = whitespace;
    this.onChange = onChange;
    this.onCursor = onCursor;
    this.mode = 'edit';
    this.source = null;
  }

  async mount() {
    this.host.classList.add('editor-host');
    this.source = await createCodeEditor(this.host, {
      doc: this.content,
      language: this.kind === 'code' ? 'code' : 'text',
      languageName: this.language,
      wrap: this.wrap,
      lineNumbers: this.lineNumbers,
      readOnly: !this.editable,
      spellcheck: false,
      tabSize: this.tabSize,
      indentWithTabs: this.indentWithTabs,
      whitespace: this.whitespace,
      label: this.kind === 'code' ? 'Code' : 'Text',
      onChange: () => this.onChange?.(),
      onCursor: () => this.onCursor?.(),
    });
    if (this.kind === 'code') this.source.view.dom.classList.add('code-editor');
  }

  get view() {
    return this.source?.view ?? null;
  }

  getContent() {
    return this.source ? this.source.getText() : this.content;
  }

  async setContent(text) {
    this.content = text;
    this.source?.setText(text);
  }

  /** Type text at the cursor (the emoji picker uses this). */
  insertText(text) {
    if (!this.editable || !this.source) return;
    this.source.insertText(text);
    this.source.focus();
  }

  setWrap(on) {
    this.wrap = on;
    this.source?.setWrap(on);
  }

  setLineNumbers(on) {
    this.lineNumbers = on;
    this.source?.setLineNumbers(on);
  }

  setReadOnly(readOnly) {
    this.editable = !readOnly;
    this.source?.setReadOnly(readOnly);
  }

  async setLanguage(name) {
    this.language = name;
    return this.source ? this.source.setLanguage(name) : false;
  }

  setIndent(tabSize, indentWithTabs) {
    this.tabSize = tabSize;
    this.indentWithTabs = indentWithTabs;
    this.source?.setIndent(tabSize, indentWithTabs);
  }

  setWhitespace(on) {
    this.whitespace = on;
    this.source?.setWhitespace(on);
  }

  showLines(from, to) {
    this.source?.showLines(from, to);
  }

  selectedLines() {
    return this.source?.selectedLines() ?? null;
  }

  openSearch() {
    this.source?.openSearch();
  }

  gotoLine() {
    this.source?.gotoLine();
  }

  cursorInfo() {
    return this.source ? this.source.cursorInfo() : null;
  }

  focus() {
    this.source?.focus();
  }

  destroy() {
    this.source?.destroy();
    this.source = null;
    this.host.replaceChildren();
  }
}
