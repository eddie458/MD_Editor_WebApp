// The Settings dialog: default fonts and views, the code editor, autosave, the theme for this
// device, and backups (exporting the library as a .zip, importing one).
import { api } from './api.js';
import { emit, state } from './state.js';
import { formatNumber, h, modName, openDialog } from './ui.js';
import { icon } from './icons.js';
import { FONTS, FONT_SIZE, LINE_HEIGHTS } from './fonts.js';
import { THEME_LABELS, WIDTH_LABELS, pageWidth, setPageWidth, setTheme, themeChoice } from './theme.js';

let count = 0;

function select(label, options, value, onChange = null) {
  const id = `setting-${++count}`;
  const el = h('select', { id }, options.map(([v, text]) => h('option', { value: String(v), selected: String(v) === String(value), text })));
  if (onChange) el.addEventListener('change', () => onChange(el.value));
  return { el, field: h('div', { class: 'field' }, h('label', { for: id, text: label }), el) };
}

function number(label, value, min, max) {
  const id = `setting-${++count}`;
  const el = h('input', { id, type: 'number', value: String(value), min: String(min), max: String(max), step: '1', required: true });
  return { el, field: h('div', { class: 'field' }, h('label', { for: id, text: label }), el) };
}

function checkbox(label, value) {
  const id = `setting-${++count}`;
  const el = h('input', { id, type: 'checkbox', checked: !!value });
  return { el, field: h('label', { class: 'checkbox', for: id }, el, label) };
}

function fontFields(prefix) {
  const s = state.settings;
  const lineHeights = LINE_HEIGHTS.includes(s[`${prefix}.line_height`]) ? LINE_HEIGHTS : [...LINE_HEIGHTS, s[`${prefix}.line_height`]].sort((a, b) => a - b);
  const family = select('Font', FONTS.map((f) => [f.id, f.label]), s[`${prefix}.font_family`]);
  const size = number('Size (px)', s[`${prefix}.font_size`], FONT_SIZE.min, FONT_SIZE.max);
  const leading = select('Line spacing', lineHeights.map((v) => [v, v.toFixed(1)]), s[`${prefix}.line_height`]);
  return { family, size, leading, row: h('div', { class: 'settings-grid' }, family.field, size.field, leading.field) };
}

export function openSettings() {
  const s = state.settings;
  const theme = select('Theme (this device)', Object.entries(THEME_LABELS), themeChoice(), (v) => setTheme(v));
  const width = select('Markdown page width (this device)', Object.entries(WIDTH_LABELS), pageWidth(), (v) => setPageWidth(v));
  const md = fontFields('markdown');
  const mdMode = select('Open Markdown documents in', [['visual', 'Edit (visual editor)'], ['source', 'Source (Markdown text)'], ['read', 'Read']], s['markdown.default_mode']);
  const txt = fontFields('text');
  const wrap = checkbox('Wrap long lines', s['text.wrap']);
  const numbers = checkbox('Show line numbers', s['text.line_numbers']);
  const code = fontFields('code');
  const tabSize = select('Tab width', [[2, '2 spaces'], [4, '4 spaces'], [8, '8 spaces']], s['code.tab_size']);
  const indent = select('Tab key inserts', [['spaces', 'Spaces'], ['tabs', 'A tab character']], s['code.indent']);
  const codeWrap = checkbox('Wrap long lines', s['code.wrap']);
  const codeNumbers = checkbox('Show line numbers', s['code.line_numbers']);
  const whitespace = checkbox('Show spaces and tabs', s['code.whitespace']);
  const ligatures = checkbox('Font ligatures: show -\u200C> as → and similar, in fonts that have them', s['code.ligatures']);
  const autosave = select('Save changes', [
    [0, `Only when I press ${modName}+S`],
    [1, 'Automatically, after 1 second'],
    [2, 'Automatically, after 2 seconds'],
    [3, 'Automatically, after 3 seconds'],
    [5, 'Automatically, after 5 seconds'],
    [10, 'Automatically, after 10 seconds'],
    [30, 'Automatically, after 30 seconds'],
  ].concat([0, 1, 2, 3, 5, 10, 30].includes(s['autosave.delay']) ? [] : [[s['autosave.delay'], `Automatically, after ${s['autosave.delay']} seconds`]]), s['autosave.delay']);
  const version = state.session?.version || '';
  const trashDays = state.limits?.trash_days ?? 30;

  const content = h('div', {},
    h('section', { class: 'settings-section' }, h('h3', { text: 'Appearance' }),
      h('div', { class: 'settings-grid settings-grid-2' }, theme.field, width.field)),
    h('section', { class: 'settings-section' }, h('h3', { text: 'Markdown documents' }), md.row, mdMode.field),
    h('section', { class: 'settings-section' }, h('h3', { text: 'Text documents' }), txt.row,
      h('div', { class: 'settings-checks' }, wrap.field, numbers.field)),
    h('section', { class: 'settings-section' }, h('h3', { text: 'Code files' }), code.row,
      h('div', { class: 'settings-grid' }, tabSize.field, indent.field),
      h('div', { class: 'settings-checks' }, codeWrap.field, codeNumbers.field, whitespace.field, ligatures.field)),
    h('section', { class: 'settings-section' }, h('h3', { text: 'Saving' }), autosave.field,
      h('p', { class: 'hint', text: 'Unsaved changes are also kept in this browser until the server has them.' })),
    h('section', { class: 'settings-section' }, h('h3', { text: 'Backup' }),
      h('p', { class: 'hint', text: `Export every document as one .zip file, in its folders, with its pictures, tags and dates. Importing that .zip brings it all back, here or on another MD Editor.${trashDays ? ` Documents in the trash are deleted for good after ${formatNumber(trashDays)} days.` : ''}` }),
      h('div', { class: 'settings-actions' },
        h('button', { type: 'button', class: 'btn', onClick: () => import('./exporter.js').then((m) => m.exportLibrary()) }, icon('archive', 15), 'Export everything as .zip'),
        h('button', { type: 'button', class: 'btn', onClick: () => import('./importer.js').then((m) => m.importZip()) }, icon('folderInput', 15), 'Import a .zip file…'))),
    h('section', { class: 'settings-section' }, h('h3', { text: 'About' }),
      h('p', { class: 'hint' },
        `MD Editor ${version}. The fonts above are defaults: a font picked from a document’s toolbar is kept with that document. `,
        h('a', { href: 'assets/vendor/THIRD_PARTY_LICENSES.txt', target: '_blank', rel: 'noopener', text: 'Open-source licenses' }))));

  return openDialog({
    title: 'Settings',
    wide: true,
    content,
    buttons: [{ label: 'Cancel', cancel: true }, { label: 'Save settings', value: 'ok', primary: true }],
    onSubmit: async () => {
      const values = {
        'markdown.font_family': md.family.el.value,
        'markdown.font_size': Number(md.size.el.value),
        'markdown.line_height': Number(md.leading.el.value),
        'markdown.default_mode': mdMode.el.value,
        'text.font_family': txt.family.el.value,
        'text.font_size': Number(txt.size.el.value),
        'text.line_height': Number(txt.leading.el.value),
        'text.wrap': wrap.el.checked,
        'text.line_numbers': numbers.el.checked,
        'code.font_family': code.family.el.value,
        'code.font_size': Number(code.size.el.value),
        'code.line_height': Number(code.leading.el.value),
        'code.tab_size': Number(tabSize.el.value),
        'code.indent': indent.el.value,
        'code.wrap': codeWrap.el.checked,
        'code.line_numbers': codeNumbers.el.checked,
        'code.whitespace': whitespace.el.checked,
        'code.ligatures': ligatures.el.checked,
        'autosave.delay': Number(autosave.el.value),
      };
      const res = await api.post('settings.save', values);
      state.settings = { ...state.settings, ...res.settings };
      emit('settings', state.settings);
      return true;
    },
  });
}
