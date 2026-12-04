// The plain-text editor (.txt): CodeMirror with find and replace, go to line, wrapping and
// line numbers. It only edits text; nothing in it is ever run.
import { createCodeEditor } from './cm.js';

export class TextEditor {
  constructor({ host, content, editable, wrap, lineNumbers, onChange, onCursor }) {
    this.host = host;
    this.content = content;
    this.editable = editable;
    this.wrap = wrap;
    this.lineNumbers = lineNumbers;
    this.onChange = onChange;
    this.onCursor = onCursor;
    this.mode = 'edit';
    this.source = null;
  }

  async mount() {
    this.host.classList.add('editor-host');
    this.source = await createCodeEditor(this.host, {
      doc: this.content,
      language: 'text',
      wrap: this.wrap,
      lineNumbers: this.lineNumbers,
      readOnly: !this.editable,
      spellcheck: false,
      label: 'Text',
      onChange: () => this.onChange?.(),
      onCursor: () => this.onCursor?.(),
    });
  }

  getContent() {
    return this.source ? this.source.getText() : this.content;
  }

  async setContent(text) {
    this.content = text;
    this.source?.setText(text);
  }

  setWrap(on) {
    this.wrap = on;
    this.source?.setWrap(on);
  }

  setLineNumbers(on) {
    this.lineNumbers = on;
    this.source?.setLineNumbers(on);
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
