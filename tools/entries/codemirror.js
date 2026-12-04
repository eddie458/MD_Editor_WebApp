// CodeMirror 6: the text and code editors and the Markdown Source view.
// Built together with the Milkdown bundle, so both share one copy of CodeMirror.
export {
  EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter,
  drawSelection, dropCursor, rectangularSelection, crosshairCursor,
  highlightSpecialChars, placeholder, highlightWhitespace, highlightTrailingWhitespace,
  Decoration, ViewPlugin, WidgetType,
} from '@codemirror/view';
export {
  EditorState, EditorSelection, Compartment, StateField, StateEffect, RangeSetBuilder, Prec,
} from '@codemirror/state';
export {
  defaultKeymap, history, historyKeymap, indentWithTab, undo, redo,
  toggleComment, toggleBlockComment, copyLineDown, copyLineUp, moveLineUp, moveLineDown,
  deleteLine, indentMore, indentLess, insertBlankLine,
} from '@codemirror/commands';
export {
  search, searchKeymap, openSearchPanel, closeSearchPanel, highlightSelectionMatches,
  gotoLine, findNext, findPrevious, replaceNext, replaceAll as replaceAllMatches,
  selectNextOccurrence,
} from '@codemirror/search';
export {
  syntaxHighlighting, HighlightStyle, bracketMatching, indentOnInput, indentUnit,
  foldGutter, foldKeymap, foldAll, unfoldAll, codeFolding, LanguageDescription,
  StreamLanguage, LanguageSupport, syntaxTree, ensureSyntaxTree, highlightingFor,
} from '@codemirror/language';
export {
  closeBrackets, closeBracketsKeymap, autocompletion, completionKeymap, startCompletion,
} from '@codemirror/autocomplete';
export { markdown, markdownLanguage } from '@codemirror/lang-markdown';
export { languages } from '@codemirror/language-data';
export { tags, highlightTree, tagHighlighter } from '@lezer/highlight';
