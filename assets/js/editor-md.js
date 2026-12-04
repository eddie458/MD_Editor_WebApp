// The Markdown editor: Read (rendered), Edit (visual, Milkdown Crepe) and Source (CodeMirror).
import { createCodeEditor, loadCodeMirror, makeTheme, markdownKeys } from './cm.js';
import { frontMatterElement, renderMarkdown, splitFrontMatterBlock } from './viewer.js';
import { altTextFor, imageFilesFrom, isImageFile, uploadImage } from './images.js';
import { errorToast, h, toast } from './ui.js';

let milkdownPromise = null;

function loadMilkdown() {
  milkdownPromise ??= import('../vendor/milkdown.js');
  return milkdownPromise;
}

const trimEnd = (s) => s.replace(/\s+$/, '');

/**
 * Undo escapes the visual editor adds where they change the meaning: "> [!NOTE]" starts a
 * GitHub alert, but the editor sees plain text in a quote and writes "> \[!NOTE]".
 */
function tidyVisualMarkdown(markdown) {
  return markdown
    .replace(/^((?:[ \t]*>[ \t]?)+)\\\[!(note|tip|important|warning|caution)\]/gim, '$1[!$2]')
    // An image without alt text at its normal size comes out as "![1.00](…)".
    .replace(/!\[1\.00\]\(/g, '![](');
}

/** Put front matter (kept out of the visual editor) back in front of the Markdown. */
function joinFrontMatter(block, body) {
  if (!block) return body;
  return (block.endsWith('\n') ? block : `${block}\n\n`) + body;
}

export class MarkdownEditor {
  /**
   * host: the scrolling element to fill. editable: false allows only Read and Source (read-only).
   * documentId: the library document images are uploaded for.
   */
  constructor({ host, content, mode, editable, documentId = null, onChange, onCursor, onMode }) {
    this.host = host;
    this.content = content;
    this.editable = editable;
    this.documentId = documentId;
    this.onChange = onChange;
    this.onCursor = onCursor;
    this.onMode = onMode;
    this.mode = null;
    this.crepe = null;
    this.source = null;
    this.queue = Promise.resolve();
    this.firstMode = mode;
  }

  mount() {
    return this.setMode(this.firstMode);
  }

  /** Switch views. Calls are queued, so quick clicks can't overlap. */
  setMode(mode) {
    this.queue = this.queue
      .then(() => this.switchTo(mode))
      .catch((err) => errorToast(err, 'The view could not be opened.'));
    return this.queue;
  }

  async switchTo(mode) {
    if (!this.editable && mode === 'visual') mode = 'read';
    if (mode === this.mode) return;
    const ratio = this.scrollRatio();
    if (this.mode) this.content = this.getContent();
    this.teardown();
    this.mode = mode;
    if (mode === 'visual') await this.mountVisual();
    else if (mode === 'source') await this.mountSource();
    else await this.mountRead();
    requestAnimationFrame(() => this.setScrollRatio(ratio));
    this.onMode?.(mode);
    this.onCursor?.();
  }

  teardown() {
    if (this.crepe) {
      const crepe = this.crepe;
      this.crepe = null;
      crepe.destroy().catch(() => {});
    }
    if (this.source) {
      this.source.destroy();
      this.source = null;
    }
    this.host.replaceChildren();
    this.host.classList.remove('editor-host');
    this.host.scrollTop = 0;
  }

  async mountRead() {
    const article = h('article', { class: 'md-body' });
    this.host.append(article);
    await renderMarkdown(this.content, article);
  }

  async mountSource() {
    this.host.classList.add('editor-host');
    this.source = await createCodeEditor(this.host, {
      doc: this.content,
      language: 'markdown',
      wrap: true,
      lineNumbers: false,
      readOnly: !this.editable,
      spellcheck: this.editable,
      label: 'Markdown source',
      keys: this.editable ? markdownKeys : [],
      onChange: () => this.onChange?.(),
      onCursor: () => this.onCursor?.(),
      onPaste: (e, view) => this.takeImages(e, e.clipboardData, view, false),
      onDrop: (e, view) => this.takeImages(e, e.dataTransfer, view, true),
    });
    this.source.view.dom.classList.add('source-editor');
  }

  async mountVisual() {
    const [lib, cm] = await Promise.all([loadMilkdown(), loadCodeMirror()]);
    const root = h('div', { class: 'visual-host' });
    this.host.append(root);
    const original = this.content;
    // The visual editor would turn YAML front matter into a rule and a heading, so it only
    // gets the text after it. The front matter is shown above and saved exactly as it was.
    const { block, yaml, body } = splitFrontMatterBlock(original);
    const crepe = new lib.CrepeBuilder({ root, defaultValue: body });
    crepe
      .addFeature(lib.cursor)
      .addFeature(lib.listItem)
      .addFeature(lib.linkTooltip, { onCopyLink: () => toast('Link copied.', { timeout: 2000 }) })
      .addFeature(lib.imageBlock, { onUpload: (file) => this.uploadForVisual(file) })
      .addFeature(lib.blockEdit)
      .addFeature(lib.toolbar)
      .addFeature(lib.placeholder, { text: 'Start writing, or type / to add a heading, list, table…', mode: 'doc' })
      .addFeature(lib.table)
      .addFeature(lib.codeMirror, { languages: cm.languages, theme: makeTheme(cm) })
      .addFeature(lib.topBar);
    // Write Markdown the way most people do: "-" for bullets and "---" for rules.
    crepe.editor.config((ctx) => {
      ctx.update(lib.remarkStringifyOptionsCtx, (prev) => ({ ...prev, bullet: '-', rule: '-' }));
      // Images dropped or pasted into the visual editor go to the server, named after the file.
      ctx.update(lib.uploadConfig.key, (prev) => ({ ...prev, uploader: (files, schema) => this.uploadDropped(files, schema) }));
    });
    crepe.on((listener) => {
      listener.markdownUpdated(() => {
        if (this.crepe === crepe) this.onChange?.();
      });
    });
    await crepe.create();
    this.crepe = crepe;
    this.visualOriginal = original;
    this.frontMatter = block;
    // Crepe writes Markdown in its own style (for example "-" for bullets). Until the text
    // really changes, keep the original text so opening the editor never rewrites a file.
    this.visualBaseline = trimEnd(crepe.getMarkdown());
    if (yaml !== null) {
      const card = await frontMatterElement(yaml);
      card.classList.add('fm-visual');
      card.append(h('p', { class: 'fm-note' },
        'Front matter is kept exactly as written. ',
        h('button', { type: 'button', class: 'text-button', text: 'Edit it in Source view', onClick: () => this.setMode('source') })));
      const topBar = root.querySelector('.milkdown-top-bar');
      if (topBar) topBar.after(card);
      else root.prepend(card);
    }
  }

  /** The current Markdown text. */
  getContent() {
    if (this.mode === 'source' && this.source) return this.source.getText();
    if (this.mode === 'visual' && this.crepe) {
      const markdown = this.crepe.getMarkdown();
      return trimEnd(markdown) === this.visualBaseline
        ? this.visualOriginal
        : joinFrontMatter(this.frontMatter, tidyVisualMarkdown(markdown));
    }
    return this.content;
  }

  /** Replace the whole text (for example with a newer version from the server). */
  setContent(text) {
    const run = this.queue.then(async () => {
      this.content = text;
      if (this.mode === 'source' && this.source) {
        this.source.setText(text);
        return;
      }
      if (!this.mode) return;
      // Rebuild the view: simpler and safer than patching the visual editor's document.
      const mode = this.mode;
      const ratio = this.scrollRatio();
      this.teardown();
      if (mode === 'visual') await this.mountVisual();
      else await this.mountRead();
      requestAnimationFrame(() => this.setScrollRatio(ratio));
    });
    this.queue = run.catch(() => {});
    return run;
  }

  cursorInfo() {
    return this.mode === 'source' && this.source ? this.source.cursorInfo() : null;
  }

  focus() {
    if (this.mode === 'source' && this.source) {
      this.source.focus();
    } else if (this.mode === 'visual' && this.crepe) {
      loadMilkdown().then((lib) => this.crepe?.editor.action((ctx) => ctx.get(lib.editorViewCtx).focus()));
    }
  }

  openSearch() {
    if (this.mode === 'source' && this.source) this.source.openSearch();
  }

  scrollRatio() {
    if (this.source) return this.source.scrollRatio();
    const max = this.host.scrollHeight - this.host.clientHeight;
    return max > 0 ? this.host.scrollTop / max : 0;
  }

  setScrollRatio(ratio) {
    if (!ratio) return;
    if (this.source) {
      this.source.setScrollRatio(ratio);
    } else {
      this.host.scrollTop = ratio * (this.host.scrollHeight - this.host.clientHeight);
    }
  }

  // ------------------------------------------------------------------ Images

  async uploadForVisual(file) {
    try {
      const media = await uploadImage(file, this.documentId);
      return media.url;
    } catch (err) {
      errorToast(err, 'The image could not be added.');
      throw err;
    }
  }

  /**
   * The visual editor's uploader for dropped and pasted files. It must not throw: the editor
   * would keep showing its "uploading" placeholder.
   */
  async uploadDropped(files, schema) {
    const type = schema.nodes['image-block'] || schema.nodes.image;
    const nodes = [];
    for (const file of Array.from(files).filter(isImageFile)) {
      try {
        const media = await uploadImage(file, this.documentId);
        const node = type.createAndFill({ src: media.url, alt: altTextFor(file) });
        if (node) nodes.push(node);
      } catch (err) {
        errorToast(err, 'The image could not be added.');
      }
    }
    return nodes;
  }

  takeImages(e, dataTransfer, view, isDrop) {
    if (!this.editable) return false;
    const files = imageFilesFrom(dataTransfer);
    if (!files.length) return false;
    e.preventDefault();
    if (isDrop) {
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
      if (pos !== null) view.dispatch({ selection: { anchor: pos } });
    }
    this.insertImages(files);
    return true;
  }

  /** Upload images and put them at the cursor. */
  async insertImages(files) {
    for (const file of files) {
      try {
        const media = await uploadImage(file, this.documentId);
        await this.insertImage(media.url, altTextFor(file));
      } catch (err) {
        errorToast(err, 'The image could not be added.');
      }
    }
  }

  async insertImage(url, alt) {
    if (this.mode === 'source' && this.source) {
      let text = `![${alt}](${url})`;
      // On an empty line the image becomes a paragraph of its own: keep it apart from
      // the text around it, or Markdown would join it to that paragraph.
      const { state } = this.source.view;
      const line = state.doc.lineAt(state.selection.main.from);
      if (!line.text.trim()) {
        const above = line.number > 1 ? state.doc.line(line.number - 1).text : '';
        const below = line.number < state.doc.lines ? state.doc.line(line.number + 1).text : '';
        if (above.trim()) text = `\n${text}`;
        if (below.trim()) text = `${text}\n`;
      }
      this.source.insertText(text);
      this.source.focus();
    } else if (this.mode === 'visual' && this.crepe) {
      const lib = await loadMilkdown();
      this.crepe.editor.action((ctx) => {
        const view = ctx.get(lib.editorViewCtx);
        const { schema } = view.state;
        const block = schema.nodes['image-block'];
        const node = block ? block.create({ src: url, alt, caption: '', ratio: 1 }) : schema.nodes.image.create({ src: url, alt });
        view.dispatch(view.state.tr.replaceSelectionWith(node).scrollIntoView());
        view.focus();
      });
    }
  }

  destroy() {
    this.teardown();
  }
}
