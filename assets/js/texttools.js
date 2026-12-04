// Text tools for the text and code editors and the Markdown Source view, in the spirit of
// Notepad++'s Edit menu: change case, sort and clean up lines, spaces and tabs, encode and
// decode, pretty JSON and XML, and the date and time. Each tool works on the selection, or on
// the whole document when nothing is selected, and can be undone.
import { errorToast, modName, toast } from './ui.js';
import { compactXml, formatJson, formatXml } from './format.js';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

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

/**
 * The Text tools menu items for an editor. getView() returns the CodeMirror view;
 * options: { code: true for code files, tabSize, onFormatted(language), toggleComment(view) }.
 */
export function textToolsMenu(getView, { code = false, tabSize = 4, onFormatted = null, toggleComment = null } = {}) {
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
        'sep',
        item('Join the lines', lines((ls) => [ls.map((l) => l.trim()).filter(Boolean).join(' ')])),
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
    code && toggleComment ? 'sep' : null,
    code && toggleComment ? item('Comment or uncomment lines', run((v) => {
      if (!toggleComment(v)) throw new Error('The editor doesn’t know how comments are written in this language. Pick a language first.');
      return true;
    }), { hint: `${modName}+/` }) : null,
    'sep',
    { note: 'Tools change the selection, or the whole document when nothing is selected.' },
  ];
}
