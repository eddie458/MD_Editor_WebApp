// Dialogs shared by the library and open documents: export, choose a folder, edit tags.
import { api } from './api.js';
import { folderTree, refreshLibrary, state } from './state.js';
import { errorToast, h, openDialog, promptDialog } from './ui.js';
import { icon } from './icons.js';
import {
  ENCODINGS, EOLS, countUnencodable, downloadBytes, downloadNameFor, encodeText, fileNameFor, mimeFor,
} from './files.js';

let fieldCount = 0;
const fieldId = () => `field-${++fieldCount}`;

function selectField(label, options, value, hint = '') {
  const id = fieldId();
  const select = h('select', { id }, options.map((o) => h('option', { value: o.id, selected: o.id === value, text: o.label })));
  return { select, field: h('div', { class: 'field' }, h('label', { for: id, text: label }), select, hint ? h('p', { class: 'hint', text: hint }) : null) };
}

/** Save a document to the computer, choosing the encoding and line endings. */
export async function exportDialog({ title, type, content, eol = 'lf', encoding = 'utf-8' }) {
  const isCode = type === 'code';
  const exts = type === 'markdown' ? ['md', 'markdown', 'txt'] : ['txt', 'text', 'log', 'md'];
  const nameId = fieldId();
  // A code file keeps its whole name ("main.py"); documents pick an extension.
  const startName = isCode ? downloadNameFor({ type, title }) : fileNameFor(title, '').replace(/\.$/, '');
  const nameInput = h('input', { id: nameId, type: 'text', value: startName, maxlength: '120', required: true, spellcheck: 'false' });
  const ext = selectField('Type', exts.map((e) => ({ id: e, label: `.${e}` })), exts[0]);
  const enc = selectField('Encoding', ENCODINGS, ENCODINGS.some((e) => e.id === encoding) ? encoding : 'utf-8',
    'UTF-8 works everywhere. Pick another encoding only for programs that need it.');
  const lines = selectField('Line endings', EOLS.map((e) => ({ id: e.id, label: e.long })), eol === 'crlf' || eol === 'cr' ? eol : 'lf');
  const warning = h('p', { class: 'form-warning', hidden: true });
  const check = () => {
    const lost = countUnencodable(content, enc.select.value);
    warning.hidden = lost === 0;
    warning.textContent = lost
      ? `${lost} character${lost === 1 ? '' : 's'} can’t be stored in ${ENCODINGS.find((e) => e.id === enc.select.value).label} and will become “?”.`
      : '';
  };
  enc.select.addEventListener('change', check);
  check();

  const content_ = h('div', {},
    h('div', { class: 'field-row' },
      h('div', { class: 'field', style: { flex: '3' } }, h('label', { for: nameId, text: 'File name' }), nameInput),
      isCode ? null : ext.field),
    h('div', { class: 'field-row' }, enc.field, lines.field),
    warning);

  return openDialog({
    title: 'Download a copy',
    content: content_,
    buttons: [{ label: 'Cancel', cancel: true }, { label: 'Download', value: 'ok', primary: true }],
    onOpen: () => nameInput.focus(),
    onSubmit: () => {
      const { bytes } = encodeText(content, enc.select.value, lines.select.value);
      const charset = enc.select.value.replace('-bom', '');
      if (isCode) {
        downloadBytes(bytes, downloadNameFor({ type, title: nameInput.value }), `text/plain;charset=${charset}`);
        return true;
      }
      const chosenExt = ext.select.value;
      const base = nameInput.value.trim().replace(new RegExp(`\\.${chosenExt}$`, 'i'), '');
      downloadBytes(bytes, fileNameFor(base, chosenExt), `${mimeFor(type)};charset=${charset}`);
      return true;
    },
  });
}

/** Pick a folder. Resolves with a folder ID, null for the top level, or undefined when cancelled. */
export async function chooseFolder({ title = 'Move to folder', current = null, exclude = null, confirmLabel = 'Move' } = {}) {
  let selected = current ?? null;
  const list = h('div', { class: 'folder-picker', role: 'listbox', 'aria-label': 'Folders' });
  const excluded = new Set();
  if (exclude) {
    // A folder can't move inside itself or its own subfolders.
    excluded.add(exclude);
    let grew = true;
    while (grew) {
      grew = false;
      for (const f of state.library.folders) {
        if (f.parent_id && excluded.has(f.parent_id) && !excluded.has(f.id)) {
          excluded.add(f.id);
          grew = true;
        }
      }
    }
  }
  const render = () => {
    const items = [{ id: null, name: 'Top level (no folder)', depth: 0 }]
      .concat(folderTree().filter(({ folder }) => !excluded.has(folder.id)).map(({ folder, depth }) => ({ id: folder.id, name: folder.name, depth: depth + 1 })));
    list.replaceChildren(...items.map((item) => h('button', {
      type: 'button',
      class: 'folder-option',
      role: 'option',
      'aria-selected': String(item.id === selected),
      style: { paddingLeft: `${10 + item.depth * 18}px` },
      onClick: () => {
        selected = item.id;
        render();
      },
      onDblclick: () => list.closest('form')?.requestSubmit(),
    }, icon(item.id === null ? 'inbox' : 'folder'), h('span', { text: item.name }))));
  };
  render();
  const newFolder = h('button', {
    type: 'button',
    class: 'btn btn-small',
    onClick: async () => {
      const name = await promptDialog({ title: 'New folder', label: 'Folder name', confirmLabel: 'Create', maxLength: 100 });
      if (!name) return;
      try {
        const res = await api.post('folder.create', { name, parent_id: selected });
        await refreshLibrary();
        selected = res.folder.id;
        render();
      } catch (err) {
        errorToast(err);
      }
    },
  }, icon('folderPlus', 14), 'New folder');

  const result = await openDialog({
    title,
    content: h('div', {}, list, h('div', { class: 'folder-picker-foot' }, newFolder)),
    buttons: [{ label: 'Cancel', cancel: true }, { label: confirmLabel, value: 'ok', primary: true }],
    onOpen: () => list.querySelector('[aria-selected="true"]')?.focus(),
    onSubmit: () => ({ folder: selected }),
  });
  return result ? result.folder : undefined;
}

/** Edit a document's tags. Resolves with the new list, or null when cancelled. */
export async function editTagsDialog(currentTags) {
  let tags = [...currentTags];
  const listId = fieldId();
  const input = h('input', { type: 'text', list: listId, 'aria-label': 'New tag', maxlength: '50', spellcheck: 'false' });
  // Only the chips are redrawn: moving the input in the page would take the focus away from it.
  const chipList = h('span', { class: 'chip-list' });
  const chips = h('div', { class: 'chips' }, chipList, input);
  const datalist = h('datalist', { id: listId }, state.library.tags.map((t) => h('option', { value: t.name })));
  const add = (raw) => {
    for (const part of String(raw).split(',')) {
      const tag = part.trim().replace(/^#+/, '').trim().slice(0, 50);
      if (tag && !tags.some((t) => t.toLowerCase() === tag.toLowerCase()) && tags.length < 30) tags.push(tag);
    }
    render();
  };
  const render = () => {
    input.placeholder = tags.length ? 'Add another tag' : 'Type a tag and press Enter';
    chipList.replaceChildren(...tags.map((tag) => h('span', { class: 'chip' },
      h('span', { text: `#${tag}` }),
      h('button', {
        type: 'button',
        class: 'chip-remove',
        'aria-label': `Remove ${tag}`,
        onClick: () => {
          tags = tags.filter((t) => t !== tag);
          render();
          input.focus();
        },
      }, icon('x', 12)))));
  };
  input.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ',') && input.value.trim()) {
      e.preventDefault();
      add(input.value);
      input.value = '';
    } else if (e.key === 'Backspace' && !input.value && tags.length) {
      tags.pop();
      render();
    }
  });
  // Commas that arrive without a key press (pasted text, phone keyboards) also end a tag.
  input.addEventListener('input', () => {
    if (!input.value.includes(',')) return;
    const parts = input.value.split(',');
    const rest = parts.pop();
    add(parts.join(','));
    input.value = rest.trimStart();
  });
  render();
  const result = await openDialog({
    title: 'Tags',
    content: h('div', {}, h('div', { class: 'chips-box', onClick: () => input.focus() }, chips), datalist,
      h('p', { class: 'hint', text: 'Press Enter or type a comma after each tag.' })),
    buttons: [{ label: 'Cancel', cancel: true }, { label: 'Save tags', value: 'ok', primary: true }],
    onOpen: () => input.focus(),
    onSubmit: () => {
      if (input.value.trim()) add(input.value);
      return { tags };
    },
  });
  return result ? result.tags : null;
}
