// CodeMirror 6 setup shared by the text editor and the Markdown Source view.
// Colors come from the app's CSS variables, so light and dark mode need no reconfiguring.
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
  const style = HighlightStyle.define([
    { tag: t.heading1, fontWeight: '700', fontSize: '1.3em', color: 'var(--tok-heading)' },
    { tag: t.heading2, fontWeight: '700', fontSize: '1.18em', color: 'var(--tok-heading)' },
    { tag: t.heading3, fontWeight: '700', fontSize: '1.08em', color: 'var(--tok-heading)' },
    { tag: [t.heading4, t.heading5, t.heading6], fontWeight: '700', color: 'var(--tok-heading)' },
    { tag: t.strong, fontWeight: '700' },
    { tag: t.emphasis, fontStyle: 'italic' },
    { tag: t.strikethrough, textDecoration: 'line-through' },
    { tag: [t.link, t.url], color: 'var(--tok-link)' },
    { tag: t.monospace, fontFamily: 'var(--font-code)', color: 'var(--tok-string)' },
    { tag: t.quote, color: 'var(--tok-quote)' },
    { tag: [t.processingInstruction, t.contentSeparator, t.labelName], color: 'var(--tok-meta)' },
    { tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword], color: 'var(--tok-keyword)' },
    { tag: [t.string, t.special(t.string), t.regexp, t.escape], color: 'var(--tok-string)' },
    { tag: [t.number, t.bool, t.null, t.atom, t.unit], color: 'var(--tok-number)' },
    { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: 'var(--tok-comment)', fontStyle: 'italic' },
    { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], color: 'var(--tok-function)' },
    { tag: [t.typeName, t.className, t.namespace, t.standard(t.variableName)], color: 'var(--tok-type)' },
    { tag: [t.propertyName, t.attributeName], color: 'var(--tok-property)' },
    { tag: [t.tagName, t.angleBracket], color: 'var(--tok-tag)' },
    { tag: [t.meta, t.annotation], color: 'var(--tok-meta)' },
    { tag: t.inserted, color: 'var(--tok-inserted)' },
    { tag: t.deleted, color: 'var(--tok-deleted)' },
    { tag: t.invalid, color: 'var(--danger)' },
  ]);
  return [base, syntaxHighlighting(style)];
}

/**
 * Create an editor inside `parent`.
 * options: doc, language ('markdown' | 'text'), lineNumbers, wrap, readOnly, spellcheck,
 *          label, keys (extra key bindings), onChange(), onCursor(), onPaste(e, view), onDrop(e, view)
 */
export async function createCodeEditor(parent, options) {
  const cm = await loadCodeMirror();
  const {
    EditorView, EditorState, Compartment, keymap, lineNumbers, highlightActiveLineGutter,
    highlightSpecialChars, history, drawSelection, dropCursor, rectangularSelection,
    crosshairCursor, highlightActiveLine, highlightSelectionMatches, search, searchKeymap,
    historyKeymap, defaultKeymap, indentWithTab,
  } = cm;

  const numbers = new Compartment();
  const wrapping = new Compartment();
  const editable = new Compartment();
  const gutterExtensions = () => [lineNumbers(), highlightActiveLineGutter()];
  const readOnlyExtensions = (ro) => [EditorState.readOnly.of(ro), EditorView.editable.of(!ro)];

  const tabKey = options.language === 'markdown'
    ? indentWithTab
    : {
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

  const extraKeys = [...(options.keys || [])];
  if (!isMac) {
    // Notepad-style shortcuts on Windows and Linux.
    extraKeys.push({ key: 'Ctrl-g', run: cm.gotoLine, preventDefault: true });
    extraKeys.push({ key: 'Ctrl-h', run: cm.openSearchPanel, preventDefault: true });
  }

  const extensions = [
    numbers.of(options.lineNumbers ? gutterExtensions() : []),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    EditorState.tabSize.of(4),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    search({ top: true }),
    keymap.of([...extraKeys, tabKey, ...searchKeymap, ...historyKeymap, ...defaultKeymap]),
    wrapping.of(options.wrap ? EditorView.lineWrapping : []),
    editable.of(readOnlyExtensions(!!options.readOnly)),
    options.language === 'markdown'
      ? cm.markdown({ base: cm.markdownLanguage, codeLanguages: cm.languages, extensions: [frontMatterSyntax(cm.tags)] })
      : [],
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

  return {
    cm,
    view,
    getText: () => view.state.doc.toString(),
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
