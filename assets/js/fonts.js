// The fonts a document can be shown in (all self-hosted in assets/fonts) and the font picker.
import { state } from './state.js';
import { h, openPopover } from './ui.js';
import { icon } from './icons.js';

export const FONTS = [
  { id: 'system', label: 'System font', kind: 'Sans-serif', css: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif' },
  { id: 'inter', label: 'Inter', kind: 'Sans-serif', css: '"Inter Variable", system-ui, sans-serif' },
  { id: 'atkinson-hyperlegible-next', label: 'Atkinson Hyperlegible', kind: 'Easy to read', css: '"Atkinson Hyperlegible Next Variable", system-ui, sans-serif' },
  { id: 'literata', label: 'Literata', kind: 'Serif', css: '"Literata Variable", Georgia, serif' },
  { id: 'merriweather', label: 'Merriweather', kind: 'Serif', css: '"Merriweather Variable", Georgia, serif' },
  { id: 'jetbrains-mono', label: 'JetBrains Mono', kind: 'Monospace', css: '"JetBrains Mono Variable", ui-monospace, Menlo, Consolas, monospace' },
  { id: 'fira-code', label: 'Fira Code', kind: 'Monospace', css: '"Fira Code Variable", ui-monospace, Menlo, Consolas, monospace' },
  { id: 'ibm-plex-mono', label: 'IBM Plex Mono', kind: 'Monospace', css: '"IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace' },
  { id: 'opendyslexic', label: 'OpenDyslexic', kind: 'Dyslexia-friendly', css: '"OpenDyslexic", system-ui, sans-serif' },
];

export const FONT_SIZE = { min: 10, max: 40 };
export const LINE_HEIGHTS = [1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 2, 2.2, 2.5];

export function fontById(id) {
  return FONTS.find((f) => f.id === id) || FONTS[0];
}

/** The default font for a file type, from the settings. */
export function defaultFont(type) {
  const prefix = type === 'text' || type === 'code' ? type : 'markdown';
  const s = state.settings;
  return {
    family: s[`${prefix}.font_family`],
    size: s[`${prefix}.font_size`],
    line_height: s[`${prefix}.line_height`],
  };
}

/** A document's own choice, with the defaults filling the gaps. */
export function effectiveFont(type, own) {
  const d = defaultFont(type);
  return {
    family: own?.family ?? d.family,
    size: own?.size ?? d.size,
    line_height: own?.line_height ?? d.line_height,
  };
}

export function applyFont(el, font) {
  el.style.setProperty('--doc-font', fontById(font.family).css);
  el.style.setProperty('--doc-size', `${font.size}px`);
  el.style.setProperty('--doc-leading', String(font.line_height));
}

export function describeFont(font) {
  return `${fontById(font.family).label}, ${font.size}px`;
}

/**
 * The font picker. `own` is the document's choice ({family, size, line_height}, where null
 * means "default"); onChange receives the new choice on every change.
 */
export function openFontPicker(anchor, { type, own, onChange, note, extra = null }) {
  let choice = { family: own?.family ?? null, size: own?.size ?? null, line_height: own?.line_height ?? null };
  const list = h('div', { class: 'font-list', role: 'radiogroup', 'aria-label': 'Font' });
  const sizeOut = h('output', { 'aria-live': 'polite' });
  const lineSelect = h('select', { 'aria-label': 'Line spacing' });
  const resetButton = h('button', { type: 'button', class: 'btn btn-small font-reset' });

  const current = () => effectiveFont(type, choice);
  const update = (fire = true) => {
    const font = current();
    for (const button of list.children) {
      button.setAttribute('aria-checked', String(button.dataset.id === font.family));
    }
    sizeOut.textContent = `${font.size}px`;
    lineSelect.replaceChildren(...LINE_HEIGHTS.concat(LINE_HEIGHTS.includes(font.line_height) ? [] : [font.line_height])
      .sort((a, b) => a - b)
      .map((v) => h('option', { value: String(v), selected: v === font.line_height, text: v.toFixed(1) })));
    const d = defaultFont(type);
    resetButton.textContent = `Use the default (${describeFont(d)})`;
    resetButton.disabled = choice.family === null && choice.size === null && choice.line_height === null;
    if (fire) onChange({ ...choice });
  };

  for (const font of FONTS) {
    list.append(h('button', {
      type: 'button',
      class: 'font-option',
      role: 'radio',
      dataset: { id: font.id },
      style: { fontFamily: font.css },
      onClick: () => {
        choice.family = font.id;
        update();
      },
    }, h('span', { text: font.label }), h('small', { text: font.kind })));
  }

  const step = (delta) => {
    const size = Math.max(FONT_SIZE.min, Math.min(FONT_SIZE.max, current().size + delta));
    choice.size = size;
    update();
  };
  lineSelect.addEventListener('change', () => {
    choice.line_height = Number(lineSelect.value);
    update();
  });
  resetButton.addEventListener('click', () => {
    choice = { family: null, size: null, line_height: null };
    update();
  });

  const content = h('div', { class: 'font-picker' },
    list,
    h('div', { class: 'font-controls' },
      h('div', {},
        h('label', { text: 'Size' }),
        h('div', { class: 'stepper' },
          h('button', { type: 'button', class: 'icon-btn icon-btn-small', 'aria-label': 'Smaller', onClick: () => step(-1) }, h('span', { text: '−' })),
          sizeOut,
          h('button', { type: 'button', class: 'icon-btn icon-btn-small', 'aria-label': 'Bigger', onClick: () => step(1) }, icon('plus', 14)))),
      h('div', {},
        h('label', { text: 'Line spacing' }),
        lineSelect)),
    resetButton,
    note ? h('p', { class: 'hint font-note', text: note }) : null,
    extra);
  update(false);
  return openPopover(anchor, content, { align: 'end', label: 'Font', className: 'font-popover' });
}
