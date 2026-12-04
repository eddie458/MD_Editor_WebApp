// CodeMirror 6: the text editor (.txt) and the Markdown Source view.
// Built together with the Milkdown bundle, so both share one copy of CodeMirror.
export {
  EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter,
  drawSelection, dropCursor, rectangularSelection, crosshairCursor,
  highlightSpecialChars, placeholder,
} from '@codemirror/view';
export { EditorState, EditorSelection, Compartment } from '@codemirror/state';
export {
  defaultKeymap, history, historyKeymap, indentWithTab, undo, redo,
} from '@codemirror/commands';
export {
  search, searchKeymap, openSearchPanel, closeSearchPanel, highlightSelectionMatches,
  gotoLine, findNext, findPrevious, replaceNext, replaceAll as replaceAllMatches,
} from '@codemirror/search';
export {
  syntaxHighlighting, HighlightStyle, bracketMatching, indentOnInput,
  foldGutter, foldKeymap, LanguageDescription,
} from '@codemirror/language';
export { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
export { markdown, markdownLanguage } from '@codemirror/lang-markdown';
export { languages } from '@codemirror/language-data';
export { tags } from '@lezer/highlight';
