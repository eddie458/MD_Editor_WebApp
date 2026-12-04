// Light, sepia, dark or follow the system, and how wide Markdown pages are. Both are kept on
// this device only (the page's inline script reads the same "mde.theme" and "mde.width" values
// before the first paint).
import { setIcon } from './icons.js';
import { h, openMenu } from './ui.js';

const KEY = 'mde.theme';
const WIDTH_KEY = 'mde.width';
const media = window.matchMedia('(prefers-color-scheme: dark)');
const LABELS = { system: 'Match the system', light: 'Light', sepia: 'Sepia', dark: 'Dark' };
const WIDTH_LABELS = { narrow: 'Narrow', normal: 'Normal', wide: 'Wide', full: 'Full' };
let button = null;

function read(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Private browsing: the choice lasts until the page closes.
  }
}

export function themeChoice() {
  const value = read(KEY);
  return value === 'light' || value === 'sepia' || value === 'dark' ? value : 'system';
}

export function applyTheme() {
  const choice = themeChoice();
  const dark = choice === 'dark' || (choice === 'system' && media.matches);
  // Sepia is a light theme: diagrams, pictures of code and exports treat it as light.
  document.documentElement.dataset.theme = choice === 'sepia' ? 'sepia' : dark ? 'dark' : 'light';
  if (button) {
    setIcon(button, choice === 'system' ? 'monitor' : dark ? 'moon' : 'sun');
    button.title = `Theme: ${LABELS[choice]}`;
  }
}

export function setTheme(choice) {
  write(KEY, choice === 'system' ? null : choice);
  applyTheme();
}

/** How wide Markdown pages are: narrow, normal, wide or full. */
export function pageWidth() {
  const value = read(WIDTH_KEY);
  return value && Object.hasOwn(WIDTH_LABELS, value) ? value : 'normal';
}

function applyPageWidth() {
  const width = pageWidth();
  if (width === 'normal') delete document.documentElement.dataset.width;
  else document.documentElement.dataset.width = width;
}

export function setPageWidth(width) {
  write(WIDTH_KEY, width === 'normal' || !Object.hasOwn(WIDTH_LABELS, width) ? null : width);
  applyPageWidth();
}

/** Buttons for the page width (in the font picker of Markdown documents). */
export function pageWidthControl() {
  const buttons = Object.entries(WIDTH_LABELS).map(([id, label]) => h('button', {
    type: 'button',
    text: label,
    dataset: { width: id },
    'aria-pressed': String(pageWidth() === id),
    onClick: () => {
      setPageWidth(id);
      for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.width === id));
    },
  }));
  return h('div', { class: 'page-width-control' },
    h('span', { class: 'page-width-label', text: 'Page width' }),
    h('div', { class: 'seg seg-small', role: 'group', 'aria-label': 'Page width' }, buttons));
}

export function initTheme(themeButton) {
  button = themeButton;
  media.addEventListener('change', () => {
    if (themeChoice() === 'system') applyTheme();
  });
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) applyTheme();
    if (e.key === WIDTH_KEY) applyPageWidth();
  });
  button.addEventListener('click', () => {
    const current = themeChoice();
    openMenu(button, [
      { heading: 'Theme' },
      ...Object.keys(LABELS).map((choice) => ({
        label: LABELS[choice],
        checked: current === choice,
        onClick: () => setTheme(choice),
      })),
    ], { align: 'end' });
  });
  applyTheme();
  applyPageWidth();
}

export { LABELS as THEME_LABELS, WIDTH_LABELS };
