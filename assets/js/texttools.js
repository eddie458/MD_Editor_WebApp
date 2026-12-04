// Text tools for the text and code editors and the Markdown Source view, in the spirit of
// Notepad++'s Edit menu: change case, sort, move and clean up lines, spaces and tabs, encode
// and decode, pretty JSON and XML, the date and time, copying, pasting HTML source and acting
// on the selection. Each tool that changes text works on the selection, or on the whole
// document when nothing is selected, and can be undone.
import { copyText, errorToast, isMac, modName, promptDialog, toast } from './ui.js';
import { compactXml, formatJson, formatXml } from './format.js';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const ALT = isMac ? '⌥' : 'Alt+';
const SHIFT = isMac ? '⇧' : 'Shift+';

/** Replace each selection (or the whole text) with fn(text). */
function editText(view, fn) {
  const { state } = view;
  const ranges = state.selection.ranges.filter((r) => !r.empty);
  if (!ranges.length) {
    const before = state.doc.toString();
    const after = fn(before);
    if (after === before) return false;
    view.dispatch({ changes: { from: 0, to: state.doc.length, insert: after }, userEvent: 'input.tools', scrollIntoView: true });
    return true;
  }
  let changed = false;
  view.dispatch(state.changeByRange((range) => {
    if (range.empty) return { range };
    const before = state.sliceDoc(range.from, range.to);
    const after = fn(before);
    if (after !== before) changed = true;
    return {
      changes: { from: range.from, to: range.to, insert: after },
      range: state.selection.constructor.range(range.from, range.from + after.length),
    };
  }), { userEvent: 'input.tools', scrollIntoView: true });
  return changed;
}

/** Replace the selected lines (whole lines; all lines when nothing is selected) with fn(lines). */
function editLines(view, fn) {
  const { state } = view;
  const doc = state.doc;
  const main = state.selection.main;
  let from = 0;
  let to = doc.length;
  if (!main.empty) {
    from = doc.lineAt(main.from).from;
    const last = doc.lineAt(main.to);
    // A selection that ends at the start of a line doesn't include that line.
    to = last.from === main.to && last.number > doc.lineAt(main.from).number ? last.from - 1 : last.to;
  }
  const before = state.sliceDoc(from, to);
  const after = fn(before.split('\n')).join('\n');
  if (after === before) return false;
  view.dispatch({
    changes: { from, to, insert: after },
    selection: main.empty ? undefined : { anchor: from, head: from + after.length },
    userEvent: 'input.tools',
    scrollIntoView: true,
  });
  return true;
}

function titleCase(text) {
  return text.toLowerCase().replace(/(^|[\s\-–—_("'“‘/])(\p{L})/gu, (m, before, letter) => before + letter.toUpperCase());
}

function sentenceCase(text) {
  return text.toLowerCase().replace(/(^\s*|[.!?]\s+|\n\s*)(\p{L})/gu, (m, before, letter) => before + letter.toUpperCase());
}

function invertCase(text) {
  return [...text].map((c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase())).join('');
}

function base64Encode(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function base64Decode(text) {
  const clean = text.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  let binary;
  try {
    binary = atob(clean + '='.repeat((4 - (clean.length % 4)) % 4));
  } catch {
    throw new Error('This isn’t valid Base64.');
  }
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('The decoded data isn’t text.');
  }
}

function urlDecode(text) {
  try {
    return decodeURIComponent(text.replace(/\+/g, ' '));
  } catch {
    throw new Error('This isn’t valid URL encoding.');
  }
}

function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function unescapeHtml(text) {
  // An inert document: nothing in the text runs or loads.
  const doc = new DOMParser().parseFromString(`<!doctype html><body><textarea>${text.replace(/<\/textarea/gi, '&lt;/textarea')}</textarea>`, 'text/html');
  return doc.querySelector('textarea')?.value ?? text;
}

function tabsToSpaces(lines, size) {
  return lines.map((line) => {
    let out = '';
    for (const c of line) {
      if (c === '\t') out += ' '.repeat(size - (out.length % size));
      else out += c;
    }
    return out;
  });
}

function leadingSpacesToTabs(lines, size) {
  return lines.map((line) => line.replace(/^[ \t]+/, (lead) => {
    const width = tabsToSpaces([lead], size)[0].length;
    return '\t'.repeat(Math.floor(width / size)) + ' '.repeat(width % size);
  }));
}

function shuffle(lines) {
  const out = [...lines];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function now(kind) {
  const d = new Date();
  if (kind === 'iso') {
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  return d.toLocaleString(undefined, kind === 'long'
    ? { dateStyle: 'full', timeStyle: 'short' }
    : { dateStyle: 'short', timeStyle: 'short' });
}

/** Break lines longer than `width` at spaces; the pieces keep the line's indent. */
export function splitLongLines(lines, width) {
  const out = [];
  for (const line of lines) {
    if (line.length <= width) {
      out.push(line);
      continue;
    }
    const indent = /^[ \t]*/.exec(line)[0];
    let rest = line;
    while (rest.length > width) {
      let cut = rest.lastIndexOf(' ', width);
      if (cut <= indent.length) cut = rest.indexOf(' ', width); // One long word: break after it.
      if (cut <= indent.length) break;
      out.push(rest.slice(0, cut).replace(/[ \t]+$/, ''));
      const next = rest.slice(cut + 1).replace(/^[ \t]+/, '');
      if (!next) {
        rest = '';
        break;
      }
      rest = indent + next;
    }
    if (rest) out.push(rest);
  }
  return out;
}

/** The selected text, or the word at the cursor when nothing is selected. */
function selectionOrWord(view) {
  const { state } = view;
  const main = state.selection.main;
  if (!main.empty) return { from: main.from, to: main.to, text: state.sliceDoc(main.from, main.to) };
  const word = state.wordAt(main.head);
  return word ? { from: word.from, to: word.to, text: state.sliceDoc(word.from, word.to) } : null;
}

/** Select the next (or previous) place the selected text appears, going round the end. */
function jumpToMatch(view, backwards) {
  const target = selectionOrWord(view);
  if (!target || !target.text) throw new Error('Select some text first, or put the cursor in a word.');
  const doc = view.state.doc.toString();
  let at = -1;
  if (!backwards) at = doc.indexOf(target.text, target.to);
  else if (target.from > 0) at = doc.lastIndexOf(target.text, target.from - 1);
  if (at < 0) at = backwards ? doc.lastIndexOf(target.text) : doc.indexOf(target.text);
  if (at < 0 || at === target.from) {
    toast('There is no other match.', { timeout: 2000 });
    return true;
  }
  view.dispatch({ selection: { anchor: at, head: at + target.text.length }, scrollIntoView: true, userEvent: 'select.search' });
  return true;
}

/** A web address in the text ("https://…", "www.…" or "example.com/…"), or null. */
export function webAddress(text) {
  const t = String(text || '').trim().replace(/^<|>$/g, '');
  if (!t || /\s/.test(t) || t.length > 2000) return null;
  let candidate = t;
  if (!/^https?:\/\//i.test(candidate)) {
    if (!/^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:[/:?#]|$)/i.test(candidate)) return null;
    candidate = `https://${candidate}`;
  }
  try {
    const url = new URL(candidate);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function openOutside(url) {
  const win = window.open(url, '_blank', 'noopener,noreferrer');
  if (!win) toast('The browser blocked the new tab. Allow pop-ups for this site to open links.', { type: 'warning' });
}

function insertAtSelection(view, text) {
  view.dispatch(view.state.update(view.state.replaceSelection(text), { scrollIntoView: true, userEvent: 'input.paste' }));
  view.focus();
}

/**
 * Paste the HTML source of what is on the clipboard (copied from a web page) instead of its
 * plain text. Reads the clipboard when the browser allows it; otherwise the next paste in this
 * editor (⌘V) brings the HTML source.
 */
async function pasteHtmlSource(view) {
  if (navigator.clipboard?.read) {
    try {
      const items = await navigator.clipboard.read({ unsanitized: ['text/html'] });
      const item = items.find((i) => i.types.includes('text/html'));
      if (!item) {
        toast('The clipboard holds no web content. Copy part of a web page first.', { timeout: 4000 });
        return;
      }
      insertAtSelection(view, await (await item.getType('text/html')).text());
      return;
    } catch {
      // Not allowed (or not supported): wait for the next paste instead.
    }
  }
  const dom = view.dom;
  const disarm = () => {
    dom.removeEventListener('paste', onPaste, true);
    clearTimeout(timer);
  };
  function onPaste(e) {
    disarm();
    const html = e.clipboardData?.getData('text/html');
    if (!html) return; // No HTML: an ordinary paste.
    e.preventDefault();
    e.stopPropagation();
    insertAtSelection(view, html);
  }
  const timer = setTimeout(disarm, 60_000);
  dom.addEventListener('paste', onPaste, true);
  view.focus();
  toast(`Press ${modName}+V now to paste the HTML source.`, { timeout: 6000 });
}

async function askSplitWidth() {
  const value = await promptDialog({
    title: 'Split long lines',
    label: 'Longest line, in characters',
    value: '80',
    confirmLabel: 'Split',
    hint: 'Lines are broken at spaces. A word longer than this stays whole.',
    maxLength: 4,
    validate: (text) => (/^\d+$/.test(text) && Number(text) >= 10 && Number(text) <= 1000 ? null : 'Type a number from 10 to 1000.'),
  });
  return value ? Number(value) : null;
}

/**
 * The Text tools menu items for an editor. getView() returns the CodeMirror view; options:
 * code (a code file), tabSize, cm (the CodeMirror module), toggleComment(view), onFormatted(language),
 * fileName, libraryPath (null outside the library), codeBlock() (the code as a Markdown code block).
 */
export function textToolsMenu(getView, {
  code = false, tabSize = 4, cm = null, onFormatted = null, toggleComment = null,
  fileName = '', libraryPath = null, codeBlock = null,
} = {}) {
  const view = getView();
  const readOnly = !view || view.state.readOnly;
  const run = (fn, done = null) => () => {
    const v = getView();
    if (!v) return;
    try {
      const changed = fn(v);
      if (changed === false) toast('Nothing to change.', { timeout: 2000 });
      else if (done) toast(done, { timeout: 2500 });
      v.focus();
    } catch (err) {
      errorToast(err);
    }
  };
  const text = (fn) => run((v) => editText(v, fn));
  const lines = (fn, done = null) => run((v) => editLines(v, fn), done);
  const item = (label, onClick, extra = {}) => ({ label, onClick, disabled: readOnly, ...extra });
  const indent = code ? tabSize : 2;
  // Copying and looking around also work in a read-only document.
  const copy = (label, getText, what, extra = {}) => ({
    label,
    disabled: !view,
    ...extra,
    onClick: async () => {
      const value = getText();
      if (!value) {
        toast('There is nothing to copy.', { timeout: 2000 });
        return;
      }
      const ok = await copyText(value);
      toast(ok ? `Copied ${what}.` : 'Copying didn’t work in this browser.', { type: ok ? 'info' : 'error', timeout: 2500 });
    },
  });
  const command = (fn) => run((v) => {
    if (!cm) throw new Error('The editor isn’t ready yet.');
    return fn(v) !== false;
  });
  const onSelection = (fn) => () => {
    const v = getView();
    if (!v) return;
    try {
      fn(v);
    } catch (err) {
      errorToast(err);
    }
  };

  return [
    { heading: 'Text tools' },
    {
      label: 'Change case',
      icon: 'case',
      disabled: readOnly,
      submenu: [
        item('UPPERCASE', text((t) => t.toUpperCase())),
        item('lowercase', text((t) => t.toLowerCase())),
        item('Title Case', text(titleCase)),
        item('Sentence case', text(sentenceCase)),
        item('iNVERT cASE', text(invertCase)),
      ],
    },
    {
      label: 'Sort lines',
      icon: 'sort',
      disabled: readOnly,
      submenu: [
        item('A to Z', lines((ls) => [...ls].sort(collator.compare))),
        item('Z to A', lines((ls) => [...ls].sort((a, b) => collator.compare(b, a)))),
        item('Shortest first', lines((ls) => [...ls].sort((a, b) => a.length - b.length || collator.compare(a, b)))),
        item('Reverse the order', lines((ls) => [...ls].reverse())),
        item('Shuffle', lines(shuffle)),
      ],
    },
    {
      label: 'Lines',
      icon: 'lines',
      disabled: readOnly,
      submenu: [
        item('Duplicate', command((v) => cm.copyLineDown(v)), { hint: `${SHIFT}${ALT}↓` }),
        item('Move up', command((v) => cm.moveLineUp(v)), { hint: `${ALT}↑` }),
        item('Move down', command((v) => cm.moveLineDown(v)), { hint: `${ALT}↓` }),
        item('Delete', command((v) => cm.deleteLine(v)), { hint: isMac ? '⇧⌘K' : 'Ctrl+Shift+K' }),
        'sep',
        item('Join into one line', lines((ls) => [ls.map((l) => l.trim()).filter(Boolean).join(' ')])),
        item('Split long lines…', async () => {
          const width = await askSplitWidth();
          if (width) run((v) => editLines(v, (ls) => splitLongLines(ls, width)))();
        }),
      ],
    },
    {
      label: 'Remove lines',
      icon: 'listX',
      disabled: readOnly,
      submenu: [
        item('Duplicate lines', lines((ls) => {
          const seen = new Set();
          return ls.filter((l) => (seen.has(l) ? false : (seen.add(l), true)));
        }), { hint: 'keeps the first' }),
        item('Repeated lines next to each other', lines((ls) => ls.filter((l, i) => i === 0 || l !== ls[i - 1]))),
        item('Empty lines', lines((ls) => ls.filter((l) => l !== ''))),
        item('Blank lines', lines((ls) => ls.filter((l) => l.trim() !== '')), { hint: 'empty or only spaces' }),
      ],
    },
    {
      label: 'Spaces and tabs',
      icon: 'space',
      disabled: readOnly,
      submenu: [
        item('Trim trailing spaces', lines((ls) => ls.map((l) => l.replace(/[ \t]+$/, '')))),
        item('Trim leading spaces', lines((ls) => ls.map((l) => l.replace(/^[ \t]+/, '')))),
        item('Trim both', lines((ls) => ls.map((l) => l.trim()))),
        item('Squeeze repeated spaces', lines((ls) => ls.map((l) => l.replace(/(\S)[ \t]{2,}(?=\S)/g, '$1 ')))),
        'sep',
        item('Tabs to spaces', lines((ls) => tabsToSpaces(ls, tabSize)), { hint: `${tabSize} wide` }),
        item('Leading spaces to tabs', lines((ls) => leadingSpacesToTabs(ls, tabSize)), { hint: `${tabSize} wide` }),
      ],
    },
    {
      label: 'Encode and decode',
      icon: 'binary',
      disabled: readOnly,
      submenu: [
        item('URL encode', text((t) => encodeURIComponent(t))),
        item('URL decode', text(urlDecode)),
        'sep',
        item('Base64 encode', text(base64Encode)),
        item('Base64 decode', text(base64Decode)),
        'sep',
        item('Escape HTML', text(escapeHtml), { hint: '< → &lt;' }),
        item('Unescape HTML', text(unescapeHtml), { hint: '&lt; → <' }),
      ],
    },
    {
      label: 'JSON and XML',
      icon: 'braces',
      disabled: readOnly,
      submenu: [
        item('Pretty JSON', text((t) => {
          const out = formatJson(t, indent);
          onFormatted?.('JSON');
          return out;
        })),
        item('Compact JSON', text((t) => formatJson(t, 0))),
        'sep',
        item('Pretty XML', text((t) => {
          const out = formatXml(t, indent);
          onFormatted?.('XML');
          return out;
        })),
        item('Compact XML', text(compactXml)),
      ],
    },
    {
      label: 'Insert date and time',
      icon: 'clock',
      disabled: readOnly,
      submenu: [
        item(now('short'), run((v) => v.dispatch(v.state.replaceSelection(now('short'))))),
        item(now('long'), run((v) => v.dispatch(v.state.replaceSelection(now('long'))))),
        item(now('iso'), run((v) => v.dispatch(v.state.replaceSelection(now('iso'))))),
      ],
    },
    'sep',
    {
      label: 'Copy',
      icon: 'copy',
      disabled: !view,
      submenu: [
        copy('File name', () => fileName, 'the file name', { hint: fileName }),
        libraryPath ? copy('Library path', () => libraryPath, 'the library path', { hint: libraryPath.length > 28 ? `…${libraryPath.slice(-27)}` : libraryPath }) : null,
        copy('All the text', () => getView()?.state.doc.toString(), 'all the text'),
        codeBlock ? copy('As a Markdown code block', () => codeBlock(), 'a Markdown code block', { hint: 'selection or all' }) : null,
      ],
    },
    item('Paste HTML source', () => {
      const v = getView();
      if (v) pasteHtmlSource(v).catch((err) => errorToast(err));
    }, { icon: 'paste' }),
    {
      label: 'Selection',
      icon: 'cursorText',
      disabled: !view,
      submenu: [
        { label: 'Search the web', hint: 'DuckDuckGo', onClick: onSelection((v) => {
          const target = selectionOrWord(v);
          if (!target?.text.trim()) throw new Error('Select some text first, or put the cursor in a word.');
          openOutside(`https://duckduckgo.com/?q=${encodeURIComponent(target.text.trim().slice(0, 500))}`);
        }) },
        { label: 'Open as a link', onClick: onSelection((v) => {
          const target = selectionOrWord(v);
          const url = webAddress(v.state.selection.main.empty ? linkAround(v) : target?.text);
          if (!url) throw new Error('The selection isn’t a web address. Select one such as https://example.com.');
          openOutside(url);
        }) },
        'sep',
        { label: 'Next match', hint: 'of the selection', onClick: onSelection((v) => jumpToMatch(v, false)) },
        { label: 'Previous match', onClick: onSelection((v) => jumpToMatch(v, true)) },
      ],
    },
    code && toggleComment ? 'sep' : null,
    code && toggleComment ? item('Comment or uncomment lines', run((v) => {
      if (!toggleComment(v)) throw new Error('The editor doesn’t know how comments are written in this language. Pick a language first.');
      return true;
    }), { hint: `${modName}+/` }) : null,
    'sep',
    { note: 'Tools change the selection, or the whole document when nothing is selected.' },
  ];
}

/** The web address around the cursor (text without spaces), for "Open as a link" with no selection. */
function linkAround(view) {
  const { state } = view;
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  const offset = head - line.from;
  const before = /\S*$/.exec(line.text.slice(0, offset))[0];
  const after = /^\S*/.exec(line.text.slice(offset))[0];
  return (before + after).replace(/^[("'<[]+|[)"'>\].,;:!?]+$/g, '');
}
