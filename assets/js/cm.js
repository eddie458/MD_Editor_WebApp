// CodeMirror 6 setup shared by the text and code editors and the Markdown Source view.
// Colors come from the app's CSS variables, so light and dark mode need no reconfiguring.
// The code editor only edits text: nothing typed or opened in it is ever run.
import { isMac } from './ui.js';

let cmPromise = null;

export function loadCodeMirror() {
  cmPromise ??= import('../vendor/codemirror.js');
  return cmPromise;
}

/** Labels for CodeMirror's search and go-to-line panels (its defaults are lower case). */
const PHRASES = {
  Find: 'Find',
  Replace: 'Replace',
  next: 'Next',
  previous: 'Previous',
  all: 'Select all',
  'match case': 'Match case',
  regexp: 'Regex',
  'by word': 'Whole word',
  replace: 'Replace',
  'replace all': 'Replace all',
  close: 'Close',
  'current match': 'current match',
  'on line': 'on line',
  'Go to line': 'Go to line',
  go: 'Go',
  'replaced match on line $': 'Replaced the match on line $',
  'replaced $ matches': 'Replaced $ matches',
};

const FRONT_MATTER = /^---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/;

/**
 * Markdown parser extension: YAML front matter at the top of a file is one block, shown in
 * the "meta" color, instead of a rule followed by a heading.
 */
function frontMatterSyntax(tags) {
  return {
    defineNodes: [{ name: 'FrontMatter', block: true, style: tags.meta }],
    parseBlock: [{
      name: 'FrontMatter',
      before: 'HorizontalRule',
      parse(cx, line) {
        if (cx.lineStart !== 0 || !/^---[ \t]*$/.test(line.text)) return false;
        const match = FRONT_MATTER.exec(cx.input.read(0, Math.min(cx.input.length, 100_000)));
        if (!match) return false;
        const end = match[0].replace(/\n$/, '').length;
        while (cx.lineStart + line.text.length < end && cx.nextLine()) { /* skip to the closing fence */ }
        cx.addElement(cx.elt('FrontMatter', 0, cx.lineStart + line.text.length));
        cx.nextLine();
        return true;
      },
    }],
  };
}

/**
 * Which color each kind of code gets. `cls` names a --tok-* color (and the tok-* class used for
 * printouts, exports and code pictures); `style` adds weight, slant or size.
 */
function tokenSpec(t) {
  return [
    { tag: t.heading1, cls: 'heading', style: { fontWeight: '700', fontSize: '1.3em' } },
    { tag: t.heading2, cls: 'heading', style: { fontWeight: '700', fontSize: '1.18em' } },
    { tag: t.heading3, cls: 'heading', style: { fontWeight: '700', fontSize: '1.08em' } },
    { tag: [t.heading4, t.heading5, t.heading6], cls: 'heading', style: { fontWeight: '700' } },
    { tag: t.strong, cls: 'strong', style: { fontWeight: '700' } },
    { tag: t.emphasis, cls: 'emphasis', style: { fontStyle: 'italic' } },
    { tag: t.strikethrough, cls: 'strike', style: { textDecoration: 'line-through' } },
    { tag: [t.link, t.url], cls: 'link' },
    { tag: t.monospace, cls: 'string', style: { fontFamily: 'var(--font-code)' } },
    { tag: t.quote, cls: 'quote' },
    { tag: [t.processingInstruction, t.contentSeparator, t.labelName], cls: 'meta' },
    { tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword], cls: 'keyword' },
    { tag: [t.string, t.special(t.string), t.regexp, t.escape], cls: 'string' },
    { tag: [t.number, t.bool, t.null, t.atom, t.unit], cls: 'number' },
    { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], cls: 'comment', style: { fontStyle: 'italic' } },
    { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], cls: 'function' },
    { tag: [t.typeName, t.className, t.namespace, t.standard(t.variableName)], cls: 'type' },
    { tag: [t.propertyName, t.attributeName], cls: 'property' },
    { tag: [t.tagName, t.angleBracket], cls: 'tag' },
    { tag: [t.meta, t.annotation], cls: 'meta' },
    { tag: t.inserted, cls: 'inserted' },
    { tag: t.deleted, cls: 'deleted' },
    { tag: t.invalid, cls: 'invalid' },
  ];
}

const TOKEN_COLORS = {
  strong: null, emphasis: null, strike: null, invalid: 'var(--danger)',
};

/** A highlighter that marks code with stable tok-* classes (see app.css), for printing and exports. */
export function classHighlighter(cm) {
  return cm.tagHighlighter(tokenSpec(cm.tags).map(({ tag, cls }) => ({ tag, class: `tok-${cls}` })));
}

/** The editor theme and syntax colors (also used for code blocks in the visual editor). */
export function makeTheme(cm) {
  const { EditorView, HighlightStyle, syntaxHighlighting, tags: t } = cm;
  const base = EditorView.theme({
    '&': { color: 'var(--text)', backgroundColor: 'var(--bg)' },
    '.cm-content': { caretColor: 'var(--accent)' },
    '&.cm-focused': { outline: 'none' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
      backgroundColor: 'var(--selection) !important',
    },
    '.cm-activeLine': { backgroundColor: 'var(--editor-active-line)' },
    '.cm-gutters': {
      backgroundColor: 'var(--editor-gutter)',
      color: 'var(--text-faint)',
      borderRight: '1px solid var(--border)',
    },
    '.cm-activeLineGutter': { backgroundColor: 'var(--editor-active-line)', color: 'var(--text-muted)' },
    '.cm-selectionMatch': { backgroundColor: 'var(--selection-match)' },
    '.cm-searchMatch': { backgroundColor: 'var(--search-match)', borderRadius: '2px' },
    '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--search-match-selected)' },
    '&.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--accent-soft)' },
    '.cm-panels': { backgroundColor: 'var(--bg-subtle)', color: 'var(--text)' },
    '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--border)' },
    '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--border)' },
    '.cm-tooltip': { backgroundColor: 'var(--surface)', color: 'var(--text)', border: '1px solid var(--border)' },
    '.cm-placeholder': { color: 'var(--text-faint)' },
    '.cm-specialChar': { color: 'var(--danger)' },
  });
  const style = HighlightStyle.define(tokenSpec(t).map(({ tag, cls, style: extra }) => {
    const color = cls in TOKEN_COLORS ? TOKEN_COLORS[cls] : `var(--tok-${cls})`;
    return { tag, ...(color ? { color } : {}), ...(extra || {}) };
  }));
  return [base, syntaxHighlighting(style)];
}

// ------------------------------------------------------------------ Languages

let extraLanguagesCache = null;

/** Languages CodeMirror's list doesn't have: Mermaid (a simple highlighter for diagram code). */
function extraLanguages(cm) {
  if (extraLanguagesCache) return extraLanguagesCache;
  const keywords = /^(?:graph|flowchart|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|journey|gantt|pie|quadrantChart|requirementDiagram|gitGraph|mindmap|timeline|sankey-beta|xychart-beta|block-beta|packet-beta|kanban|architecture-beta|C4Context|radar-beta|treemap-beta|subgraph|end|participant|actor|loop|alt|else|opt|par|and|critical|break|rect|note|over|activate|deactivate|class|state|section|title|dateFormat|axisFormat|click|style|classDef|linkStyle|direction|accTitle|accDescr|TD|TB|BT|RL|LR)\b/;
  const mermaid = cm.StreamLanguage.define({
    name: 'mermaid',
    token(stream) {
      if (stream.match(/^%%.*/)) return 'comment';
      if (stream.match(/^"(?:[^"\\]|\\.)*"?/)) return 'string';
      if (stream.match(keywords)) return 'keyword';
      if (stream.match(/^(?:<?[-=.]+[->xo]|[-=]{2,}|\|)/)) return 'operator';
      if (stream.match(/^\d+(?:\.\d+)?/)) return 'number';
      if (stream.match(/^[A-Za-z_][\w-]*/)) return 'variableName';
      stream.next();
      return null;
    },
  });
  extraLanguagesCache = [cm.LanguageDescription.of({
    name: 'Mermaid',
    alias: ['mermaid', 'mmd'],
    extensions: ['mmd', 'mermaid'],
    support: new cm.LanguageSupport(mermaid),
  })];
  return extraLanguagesCache;
}

/** Every language the editors can highlight. */
export function languageList(cm) {
  return [...cm.languages, ...extraLanguages(cm)];
}

/** Load highlighting for a language by name ("Python"); null for plain text or an unknown name. */
export async function loadLanguage(cm, name) {
  if (!name) return null;
  const description = cm.LanguageDescription.matchLanguageName(languageList(cm), name, false);
  if (!description) return null;
  try {
    return description.support || await description.load();
  } catch {
    return null;
  }
}

/**
 * Highlighted HTML for code (tok-* classes, see app.css), for printing and exports. The text
 * is escaped; nothing in it is run.
 */
export async function highlightToHtml(text, languageName) {
  const cm = await loadCodeMirror();
  const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const support = await loadLanguage(cm, languageName);
  if (!support) return escape(text);
  const tree = support.language.parser.parse(text);
  let html = '';
  let pos = 0;
  cm.highlightTree(tree, classHighlighter(cm), (from, to, classes) => {
    if (from > pos) html += escape(text.slice(pos, from));
    html += `<span class="${classes}">${escape(text.slice(from, to))}</span>`;
    pos = to;
  });
  if (pos < text.length) html += escape(text.slice(pos));
  return html;
}

/** Lines picked by a link such as #L10-L20 get a highlight (see setLinkedLines). */
function linkedLinesField(cm) {
  const { StateField, StateEffect, Decoration, EditorView } = cm;
  const setLines = StateEffect.define();
  const mark = Decoration.line({ class: 'cm-linkedLine' });
  const field = StateField.define({
    create: () => Decoration.none,
    update(deco, tr) {
      for (const e of tr.effects) {
        if (e.is(setLines)) {
          if (!e.value) return Decoration.none;
          const ranges = [];
          for (let n = e.value.from; n <= e.value.to && n <= tr.state.doc.lines; n++) ranges.push(mark.range(tr.state.doc.line(n).from));
          return Decoration.set(ranges);
        }
      }
      return tr.docChanged ? deco.map(tr.changes) : deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
  return { field, setLines };
}

/**
 * Create an editor inside `parent`.
 * options: doc, language ('markdown' | 'text' | 'code'), languageName (code: "Python"…),
 *          lineNumbers, wrap, readOnly, spellcheck, label, keys (extra key bindings),
 *          tabSize, indentWithTabs, whitespace (show spaces and tabs), completions (sources),
 *          onChange(), onCursor(), onPaste(e, view), onDrop(e, view)
 */
export async function createCodeEditor(parent, options) {
  const cm = await loadCodeMirror();
  const {
    EditorView, EditorState, Compartment, keymap, lineNumbers, highlightActiveLineGutter,
    highlightSpecialChars, history, drawSelection, dropCursor, rectangularSelection,
    crosshairCursor, highlightActiveLine, highlightSelectionMatches, search, searchKeymap,
    historyKeymap, defaultKeymap, indentWithTab,
  } = cm;

  const isCode = options.language === 'code';
  const numbers = new Compartment();
  const wrapping = new Compartment();
  const editable = new Compartment();
  const languageConf = new Compartment();
  const indentConf = new Compartment();
  const whitespaceConf = new Compartment();
  const gutterExtensions = () => [lineNumbers(), highlightActiveLineGutter(), ...(isCode ? [cm.foldGutter({ markerDOM: foldMarker })] : [])];
  const readOnlyExtensions = (ro) => [EditorState.readOnly.of(ro), EditorView.editable.of(!ro)];
  const indentExtensions = (size, tabs) => [EditorState.tabSize.of(size), cm.indentUnit.of(tabs ? '\t' : ' '.repeat(size))];
  const whitespaceExtensions = (on) => (on ? [cm.highlightWhitespace(), cm.highlightTrailingWhitespace()] : []);
  const linked = linkedLinesField(cm);
  const tabSize = options.tabSize || 4;

  let tabKey;
  if (options.language === 'markdown') {
    tabKey = indentWithTab;
  } else if (isCode) {
    // Code: Tab indents the selected lines, or adds one indent at the cursor.
    tabKey = {
      key: 'Tab',
      run(view) {
        if (view.state.selection.ranges.some((r) => !r.empty)) return cm.indentMore(view);
        view.dispatch(view.state.update(view.state.changeByRange((range) => {
          const unit = view.state.facet(cm.indentUnit);
          const line = view.state.doc.lineAt(range.head);
          const insert = unit === '\t' ? '\t' : ' '.repeat(unit.length - ((range.head - line.from) % unit.length || 0));
          return { changes: { from: range.head, insert }, range: cm.EditorSelection.cursor(range.head + insert.length) };
        }), { scrollIntoView: true, userEvent: 'input.type' }));
        return true;
      },
      shift: (view) => cm.indentLess(view),
    };
  } else {
    tabKey = {
      key: 'Tab',
      // Plain text: Tab types a tab, unless several lines are selected (then they are indented).
      run(view) {
        const range = view.state.selection.main;
        const doc = view.state.doc;
        if (!range.empty && doc.lineAt(range.from).number !== doc.lineAt(range.to).number) {
          return indentWithTab.run(view);
        }
        view.dispatch(view.state.update(view.state.replaceSelection('\t'), { scrollIntoView: true, userEvent: 'input.type' }));
        return true;
      },
      shift: indentWithTab.shift,
    };
  }

  const extraKeys = [...(options.keys || [])];
  if (!isMac) {
    // Notepad-style shortcuts on Windows and Linux.
    extraKeys.push({ key: 'Ctrl-g', run: cm.gotoLine, preventDefault: true });
    extraKeys.push({ key: 'Ctrl-h', run: cm.openSearchPanel, preventDefault: true });
  }

  const completionSources = options.completions || [];
  const extensions = [
    numbers.of(options.lineNumbers ? gutterExtensions() : []),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    indentConf.of(indentExtensions(tabSize, !!options.indentWithTabs)),
    whitespaceConf.of(whitespaceExtensions(!!options.whitespace)),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    search({ top: true }),
    linked.field,
    isCode ? [cm.codeFolding(), cm.bracketMatching(), cm.closeBrackets(), cm.indentOnInput()] : [],
    completionSources.length ? cm.autocompletion({ override: completionSources, icons: false }) : [],
    keymap.of([
      ...extraKeys,
      ...(completionSources.length ? cm.completionKeymap : []),
      ...(isCode ? cm.closeBracketsKeymap : []),
      tabKey,
      ...searchKeymap,
      ...historyKeymap,
      ...(isCode ? cm.foldKeymap : []),
      ...defaultKeymap,
    ]),
    wrapping.of(options.wrap ? EditorView.lineWrapping : []),
    editable.of(readOnlyExtensions(!!options.readOnly)),
    languageConf.of(options.language === 'markdown'
      ? cm.markdown({ base: cm.markdownLanguage, codeLanguages: languageList(cm), extensions: [frontMatterSyntax(cm.tags)] })
      : []),
    EditorState.phrases.of(PHRASES),
    makeTheme(cm),
    EditorView.contentAttributes.of({
      spellcheck: options.spellcheck ? 'true' : 'false',
      autocorrect: 'off',
      autocapitalize: 'off',
      'aria-label': options.label || 'Editor',
    }),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) options.onChange?.(update);
      if (update.docChanged || update.selectionSet) options.onCursor?.();
    }),
    EditorView.domEventHandlers({
      paste: (e, view) => options.onPaste?.(e, view) || false,
      drop: (e, view) => options.onDrop?.(e, view) || false,
    }),
  ];

  const view = new EditorView({
    state: EditorState.create({ doc: options.doc || '', extensions }),
    parent,
  });
  let languageRequest = 0;

  const api = {
    cm,
    view,
    /** Highlight code as `name` ("Python"); null or an unknown name for plain text. */
    async setLanguage(name) {
      const request = ++languageRequest;
      const support = await loadLanguage(cm, name);
      if (request !== languageRequest || !view.dom.isConnected) return !!support;
      view.dispatch({ effects: languageConf.reconfigure(support || []) });
      return !!support;
    },
    setIndent(size, tabs) {
      view.dispatch({ effects: indentConf.reconfigure(indentExtensions(size, tabs)) });
    },
    setWhitespace(on) {
      view.dispatch({ effects: whitespaceConf.reconfigure(whitespaceExtensions(on)) });
    },
    /** Put line `n` at the top of the view, with the cursor at its start. */
    revealLine(n) {
      const line = view.state.doc.line(Math.max(1, Math.min(n, view.state.doc.lines)));
      view.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 12 }) });
    },
    /** Select and highlight lines `from` to `to` (a #L10-L20 link). */
    showLines(from, to = from) {
      const doc = view.state.doc;
      const first = Math.max(1, Math.min(from, doc.lines));
      const last = Math.max(first, Math.min(to, doc.lines));
      view.dispatch({
        selection: { anchor: doc.line(first).from, head: doc.line(last).to },
        effects: [linked.setLines.of({ from: first, to: last }), EditorView.scrollIntoView(doc.line(first).from, { y: 'center' })],
      });
    },
    clearLinkedLines() {
      view.dispatch({ effects: linked.setLines.of(null) });
    },
    /** The first line shown at the top of the view. */
    topLine() {
      const top = view.scrollDOM.getBoundingClientRect().top - view.documentTop;
      const block = view.lineBlockAtHeight(Math.max(0, top));
      return view.state.doc.lineAt(block.from).number;
    },
    selectedLines() {
      const { from, to } = view.state.selection.main;
      const doc = view.state.doc;
      const first = doc.lineAt(from).number;
      let last = doc.lineAt(to).number;
      if (last > first && doc.line(last).from === to) last--;
      return { from: first, to: last };
    },
    getText: () => view.state.doc.toString(),
    getSelection: () => {
      const { from, to } = view.state.selection.main;
      return view.state.sliceDoc(from, to);
    },
    setText(text) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
    },
    setWrap(on) {
      view.dispatch({ effects: wrapping.reconfigure(on ? EditorView.lineWrapping : []) });
    },
    setLineNumbers(on) {
      view.dispatch({ effects: numbers.reconfigure(on ? gutterExtensions() : []) });
    },
    setReadOnly(ro) {
      view.dispatch({ effects: editable.reconfigure(readOnlyExtensions(ro)) });
    },
    insertText(text) {
      view.dispatch(view.state.update(view.state.replaceSelection(text), { scrollIntoView: true, userEvent: 'input' }));
    },
    openSearch() {
      cm.openSearchPanel(view);
    },
    gotoLine() {
      cm.gotoLine(view);
    },
    cursorInfo() {
      const s = view.state;
      const head = s.selection.main.head;
      const line = s.doc.lineAt(head);
      let selected = 0;
      for (const range of s.selection.ranges) selected += range.to - range.from;
      return { line: line.number, col: head - line.from + 1, selected, lines: s.doc.lines };
    },
    scrollRatio() {
      const el = view.scrollDOM;
      const max = el.scrollHeight - el.clientHeight;
      return max > 0 ? el.scrollTop / max : 0;
    },
    setScrollRatio(ratio) {
      const el = view.scrollDOM;
      el.scrollTop = ratio * (el.scrollHeight - el.clientHeight);
    },
    focus() {
      view.focus();
    },
    destroy() {
      view.destroy();
    },
  };
  if (isCode && options.languageName) await api.setLanguage(options.languageName);
  return api;
}

function foldMarker(open) {
  const el = document.createElement('span');
  el.className = `cm-fold-marker${open ? ' open' : ''}`;
  el.title = open ? 'Fold' : 'Unfold';
  el.textContent = open ? '⌄' : '›';
  return el;
}

// ------------------------------------------------------------------ Markdown shortcuts for the Source view

function toggleWrap(mark) {
  return (view) => {
    const { state } = view;
    const len = mark.length;
    view.dispatch(state.changeByRange((range) => {
      const before = state.sliceDoc(range.from - len, range.from);
      const after = state.sliceDoc(range.to, range.to + len);
      if (before === mark && after === mark) {
        return {
          changes: [{ from: range.from - len, to: range.from }, { from: range.to, to: range.to + len }],
          range: view.state.selection.constructor.range(range.from - len, range.to - len),
        };
      }
      return {
        changes: [{ from: range.from, insert: mark }, { from: range.to, insert: mark }],
        range: view.state.selection.constructor.range(range.from + len, range.to + len),
      };
    }), { userEvent: 'input', scrollIntoView: true });
    return true;
  };
}

function setHeading(level) {
  return (view) => {
    const { state } = view;
    const changes = [];
    const seen = new Set();
    for (const range of state.selection.ranges) {
      for (let pos = range.from; pos <= range.to;) {
        const line = state.doc.lineAt(pos);
        if (!seen.has(line.number)) {
          seen.add(line.number);
          const match = /^(#{1,6})[ \t]+/.exec(line.text) || /^(#{1,6})$/.exec(line.text);
          const current = match ? match[1].length : 0;
          const removeTo = match ? line.from + match[0].length : line.from;
          const prefix = level === 0 || current === level ? '' : `${'#'.repeat(level)} `;
          changes.push({ from: line.from, to: removeTo, insert: prefix });
        }
        pos = line.to + 1;
      }
    }
    view.dispatch({ changes, userEvent: 'input', scrollIntoView: true });
    return true;
  };
}

function insertLink(view) {
  const { state } = view;
  const range = state.selection.main;
  const text = state.sliceDoc(range.from, range.to);
  const insert = `[${text}](https://)`;
  const urlStart = range.from + text.length + 3;
  view.dispatch({
    changes: { from: range.from, to: range.to, insert },
    selection: text ? { anchor: urlStart, head: urlStart + 8 } : { anchor: range.from + 1 },
    userEvent: 'input',
    scrollIntoView: true,
  });
  return true;
}

/** Key bindings for Markdown in the Source view (headings use Ctrl+Alt+1–6, ⌘⌥1–6 on a Mac). */
export const markdownKeys = [
  { key: 'Mod-b', run: toggleWrap('**') },
  { key: 'Mod-i', run: toggleWrap('*') },
  { key: 'Mod-k', run: insertLink },
  { key: 'Mod-Shift-x', run: toggleWrap('~~') },
  { key: 'Mod-e', run: toggleWrap('`') },
  ...[1, 2, 3, 4, 5, 6].map((n) => ({ key: `Mod-Alt-${n}`, run: setHeading(n), preventDefault: true })),
  { key: 'Mod-Alt-0', run: setHeading(0), preventDefault: true },
];
