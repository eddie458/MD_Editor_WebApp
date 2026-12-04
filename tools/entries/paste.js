// Turns HTML from the clipboard (web pages, Word, Google Docs) into Markdown.
import gfmPlugin from '@joplin/turndown-plugin-gfm';

export { default as TurndownService } from 'turndown';
export const turndownGfm = gfmPlugin.gfm;
