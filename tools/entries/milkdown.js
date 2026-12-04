// Visual Markdown editor: Milkdown's Crepe, with only the features the app uses.
// The AI feature is left out on purpose, so it is not bundled.
export { CrepeBuilder } from '@milkdown/crepe/builder';
export { blockEdit } from '@milkdown/crepe/feature/block-edit';
export { codeMirror, setCodeMirrorTheme } from '@milkdown/crepe/feature/code-mirror';
export { cursor } from '@milkdown/crepe/feature/cursor';
export { imageBlock } from '@milkdown/crepe/feature/image-block';
export { latex } from '@milkdown/crepe/feature/latex';
export { linkTooltip } from '@milkdown/crepe/feature/link-tooltip';
export { listItem } from '@milkdown/crepe/feature/list-item';
export { placeholder } from '@milkdown/crepe/feature/placeholder';
export { table } from '@milkdown/crepe/feature/table';
export { toolbar } from '@milkdown/crepe/feature/toolbar';
export { topBar } from '@milkdown/crepe/feature/top-bar';
export {
  editorViewCtx, editorViewOptionsCtx, parserCtx, serializerCtx, remarkStringifyOptionsCtx,
} from '@milkdown/kit/core';
export { uploadConfig } from '@milkdown/kit/plugin/upload';
export { $prose, $inputRule } from '@milkdown/kit/utils';
export { Slice, Fragment } from '@milkdown/kit/prose/model';
export { Plugin, PluginKey, TextSelection, NodeSelection } from '@milkdown/kit/prose/state';
export { InputRule } from '@milkdown/kit/prose/inputrules';
// Find and replace in the visual editor.
export {
  search as searchPlugin, SearchQuery, setSearchState, getSearchState, getMatchHighlights,
  findNext as pmFindNext, findPrev as pmFindPrev, replaceNext as pmReplaceNext,
  replaceCurrent as pmReplaceCurrent, replaceAll as pmReplaceAll,
} from 'prosemirror-search';
