// Light, dark or follow the system. Stored on this device only (the page's inline script
// reads the same "mde.theme" value before the first paint).
import { setIcon } from './icons.js';
import { openMenu } from './ui.js';

const KEY = 'mde.theme';
const media = window.matchMedia('(prefers-color-scheme: dark)');
const LABELS = { system: 'Match the system', light: 'Light', dark: 'Dark' };
let button = null;

export function themeChoice() {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}

export function applyTheme() {
  const choice = themeChoice();
  const dark = choice === 'dark' || (choice === 'system' && media.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  if (button) {
    setIcon(button, choice === 'system' ? 'monitor' : dark ? 'moon' : 'sun');
    button.title = `Theme: ${LABELS[choice]}`;
  }
}

export function setTheme(choice) {
  try {
    if (choice === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {
    // Private browsing: the choice lasts until the page closes.
  }
  applyTheme();
}

export function initTheme(themeButton) {
  button = themeButton;
  media.addEventListener('change', () => {
    if (themeChoice() === 'system') applyTheme();
  });
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) applyTheme();
  });
  button.addEventListener('click', () => {
    const current = themeChoice();
    openMenu(button, [
      { heading: 'Theme' },
      ...['system', 'light', 'dark'].map((choice) => ({
        label: LABELS[choice],
        checked: current === choice,
        onClick: () => setTheme(choice),
      })),
    ], { align: 'end' });
  });
  applyTheme();
}

export { LABELS as THEME_LABELS };
