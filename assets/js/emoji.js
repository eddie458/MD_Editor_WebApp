// Emoji: a searchable picker (by category, with the ones used recently) and :shortcode:
// lookups for the editors. The data (assets/vendor/emoji.json) loads the first time it's needed.
import { h, openPopover } from './ui.js';
import { store } from './state.js';

const DATA_URL = new URL('../vendor/emoji.json', import.meta.url);
const RECENT_KEY = 'emoji.recent';
const RECENT_MAX = 32;

let dataPromise = null;
let groups = null;
let all = [];
const byCode = new Map();

export function loadEmoji() {
  dataPromise ??= fetch(DATA_URL)
    .then((res) => {
      if (!res.ok) throw new Error('The emoji list could not be loaded.');
      return res.json();
    })
    .then((json) => {
      groups = json.groups.map((group) => ({
        name: group.name,
        emojis: group.emojis.map(([char, name, codes, words]) => {
          const entry = { char, name, codes: codes ? codes.split(' ') : [], words: words || '' };
          entry.haystack = ` ${name} ${entry.codes.join(' ').replace(/_/g, ' ')} ${entry.words} `.toLowerCase();
          return entry;
        }),
      }));
      all = groups.flatMap((g) => g.emojis);
      for (const entry of all) for (const code of entry.codes) byCode.set(code, entry);
      return groups;
    })
    .catch((err) => {
      dataPromise = null;
      throw err;
    });
  return dataPromise;
}

/** The emoji for a :shortcode: (without colons), once the data has loaded. */
export function emojiForCode(code) {
  return byCode.get(String(code).toLowerCase())?.char ?? null;
}

/** Emoji whose shortcode, name or keywords match `query`, best matches first. */
export function searchEmoji(query, limit = 60) {
  const q = query.toLowerCase().replace(/^:|:$/g, '').trim();
  if (!q) return [];
  const words = q.split(/\s+/);
  const scored = [];
  for (const entry of all) {
    if (!words.every((w) => entry.haystack.includes(w))) continue;
    let score = 3;
    if (entry.codes.includes(q.replace(/ /g, '_'))) score = 0;
    else if (entry.codes.some((c) => c.startsWith(q.replace(/ /g, '_')))) score = 1;
    else if (entry.haystack.includes(` ${words[0]}`)) score = 2;
    scored.push([score, entry]);
  }
  scored.sort((a, b) => a[0] - b[0]);
  return scored.slice(0, limit).map(([, entry]) => entry);
}

function recent() {
  const chars = store.get(RECENT_KEY, []);
  return Array.isArray(chars) ? chars : [];
}

function remember(char) {
  store.set(RECENT_KEY, [char, ...recent().filter((c) => c !== char)].slice(0, RECENT_MAX));
}

function entryFor(char) {
  return all.find((e) => e.char === char) || { char, name: '', codes: [] };
}

const GROUP_ICONS = {
  'Smileys & Emotion': '😀',
  'People & Body': '👋',
  'Animals & Nature': '🐻',
  'Food & Drink': '🍎',
  'Travel & Places': '✈️',
  Activities: '⚽',
  Objects: '💡',
  Symbols: '🔣',
  Flags: '🏁',
};

/**
 * Open the emoji picker next to `anchor`. `onPick(char)` inserts the emoji; the picker stays
 * open with Shift (or a long list of picks), and closes otherwise.
 */
export async function openEmojiPicker(anchor, onPick) {
  const search = h('input', { type: 'search', class: 'emoji-search', placeholder: 'Search emoji', 'aria-label': 'Search emoji', spellcheck: 'false', autocomplete: 'off' });
  const grid = h('div', { class: 'emoji-grid', role: 'listbox', 'aria-label': 'Emoji' }, h('p', { class: 'emoji-empty', text: 'Loading…' }));
  const tabs = h('div', { class: 'emoji-tabs', role: 'tablist' });
  const footer = h('div', { class: 'emoji-footer', text: 'Type :code: in a document to add an emoji too.' });
  const content = h('div', { class: 'emoji-picker' }, search, tabs, grid, footer);
  const handle = openPopover(anchor, content, { label: 'Emoji', className: 'emoji-popover', align: 'end' });
  search.focus();

  const button = (entry) => h('button', {
    type: 'button',
    class: 'emoji-btn',
    role: 'option',
    'aria-label': entry.name || entry.char,
    title: entry.codes[0] ? `${entry.name}  :${entry.codes[0]}:` : entry.name,
    text: entry.char,
    dataset: { char: entry.char },
  });

  try {
    await loadEmoji();
  } catch (err) {
    grid.replaceChildren(h('p', { class: 'emoji-empty', text: err.message }));
    return handle;
  }
  if (!content.isConnected) return handle;

  const sections = [];
  const recentChars = recent();
  const showAll = () => {
    grid.replaceChildren();
    sections.length = 0;
    const lists = recentChars.length ? [{ name: 'Recently used', emojis: recentChars.map(entryFor) }, ...groups] : groups;
    for (const group of lists) {
      const section = h('section', { class: 'emoji-section', dataset: { group: group.name } },
        h('h4', { text: group.name }),
        h('div', { class: 'emoji-row' }, group.emojis.map(button)));
      sections.push(section);
      grid.append(section);
    }
  };
  tabs.append(...(recentChars.length ? [['Recently used', '🕘'], ...groups.map((g) => [g.name, GROUP_ICONS[g.name] || g.emojis[0]?.char])] : groups.map((g) => [g.name, GROUP_ICONS[g.name] || g.emojis[0]?.char]))
    .map(([name, char]) => h('button', {
      type: 'button',
      class: 'emoji-tab',
      role: 'tab',
      title: name,
      'aria-label': name,
      text: char,
      onClick: () => {
        if (search.value) {
          search.value = '';
          showAll();
        }
        grid.querySelector(`[data-group="${CSS.escape(name)}"]`)?.scrollIntoView({ block: 'start' });
      },
    })));
  showAll();

  search.addEventListener('input', () => {
    const q = search.value.trim();
    if (!q) {
      showAll();
      return;
    }
    const found = searchEmoji(q, 120);
    grid.replaceChildren(found.length
      ? h('div', { class: 'emoji-row' }, found.map(button))
      : h('p', { class: 'emoji-empty', text: 'No emoji found.' }));
    grid.scrollTop = 0;
  });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      grid.querySelector('.emoji-btn')?.click();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      grid.querySelector('.emoji-btn')?.focus();
    }
  });
  grid.addEventListener('click', (e) => {
    const btn = e.target.closest('.emoji-btn');
    if (!btn) return;
    remember(btn.dataset.char);
    onPick(btn.dataset.char);
    if (!e.shiftKey) handle.close();
  });
  grid.addEventListener('mouseover', (e) => {
    const btn = e.target.closest('.emoji-btn');
    if (btn) footer.textContent = btn.title || btn.dataset.char;
  });
  grid.addEventListener('focusin', (e) => {
    const btn = e.target.closest('.emoji-btn');
    if (btn) footer.textContent = btn.title || btn.dataset.char;
  });
  grid.addEventListener('keydown', (e) => {
    const buttons = [...grid.querySelectorAll('.emoji-btn')];
    const index = buttons.indexOf(document.activeElement);
    if (index === -1) return;
    const perRow = Math.max(1, Math.round(grid.querySelector('.emoji-row').clientWidth / buttons[0].offsetWidth));
    const moves = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: perRow, ArrowUp: -perRow };
    if (e.key in moves) {
      e.preventDefault();
      const next = index + moves[e.key];
      if (next < 0) search.focus();
      else buttons[Math.min(next, buttons.length - 1)]?.focus();
    }
  });
  return handle;
}

/** CodeMirror completions for :shortcodes: in the Markdown Source view. */
export function emojiCompletions(context) {
  const match = context.matchBefore(/:[a-z0-9_+-]{2,}$/i);
  if (!match) return null;
  // Only after a space, the start of a line or an opening bracket ("10:30" is not an emoji).
  const before = context.state.sliceDoc(Math.max(0, match.from - 1), match.from);
  if (before && !/[\s([{"'>*_~]/.test(before)) return null;
  if (!groups) {
    loadEmoji().catch(() => {});
    return null;
  }
  const query = match.text.slice(1);
  const found = searchEmoji(query, 40).filter((e) => e.codes.length);
  if (!found.length) return null;
  return {
    from: match.from,
    filter: false,
    options: found.map((entry, i) => ({
      label: `:${entry.codes.find((c) => c.startsWith(query.toLowerCase())) || entry.codes[0]}:`,
      displayLabel: `${entry.char}  :${entry.codes.find((c) => c.startsWith(query.toLowerCase())) || entry.codes[0]}:`,
      detail: entry.name,
      apply: entry.char,
      boost: -i,
    })),
  };
}
