// The version history screen: earlier versions of a library document, what changed since each
// one (or in each save), and restoring one. Restoring keeps the replaced text as a version too.
import { api } from './api.js';
import { emit } from './state.js';
import { DiffView } from './compare.js';
import {
  confirmDialog, copyText, errorToast, formatBytes, formatDateTime, formatRelative, h, openScreen, toast,
} from './ui.js';
import { icon } from './icons.js';

const REASONS = {
  original: 'The text before the first change',
  restore: 'Replaced by restoring an older version',
};

/**
 * Open the history of the document shown in `pane` (a library DocumentPane). The pane's
 * current text, saved or not, is what versions are compared with.
 */
export async function openHistory(pane) {
  let data;
  try {
    data = await api.get('versions', { id: pane.id });
  } catch (err) {
    errorToast(err, 'The version history could not be loaded.');
    return;
  }
  let versions = data.versions;
  const contents = new Map();
  let selected = null;
  let against = 'current'; // or 'next': the version that came after it

  const current = () => ({
    label: pane.changed ? 'Current text (not saved yet)' : 'Current text',
    text: pane.editor.getContent(),
  });
  const list = h('ul', { class: 'history-list', role: 'listbox', 'aria-label': 'Versions' });
  const detail = h('div', { class: 'history-detail' });
  const view = new DiffView({ left: { label: '', text: '' }, right: current() });
  const restoreButton = h('button', { type: 'button', class: 'btn btn-primary', onClick: () => restore() }, icon('restore', 15), 'Restore this version');
  const copyButton = h('button', { type: 'button', class: 'btn', onClick: () => copyVersion() }, icon('copy', 15), 'Copy its text');
  const note = h('p', { class: 'history-note muted' });
  const againstGroup = h('div', { class: 'seg seg-small', role: 'group', 'aria-label': 'Compare with' },
    [['current', 'With the current text'], ['next', 'With the next version']].map(([value, label]) => h('button', {
      type: 'button',
      'aria-pressed': String(against === value),
      text: label,
      dataset: { value },
      onClick: () => {
        against = value;
        for (const b of againstGroup.children) b.setAttribute('aria-pressed', String(b.dataset.value === against));
        show(selected);
      },
    })));

  detail.append(
    h('div', { class: 'history-actions' }, againstGroup, h('span', { class: 'spacer' }), copyButton, restoreButton),
    note,
    view.el);

  const body = h('div', { class: 'history' },
    h('div', { class: 'history-side' }, list),
    detail);
  const screen = openScreen({
    title: `Version history — ${pane.title}`,
    className: 'history-screen',
    toolbar: [view.summaryEl, ...view.controls()],
    content: body,
    onClose: () => view.destroy(),
  });

  function renderList() {
    list.replaceChildren();
    if (!versions.length) {
      list.append(h('li', { class: 'history-empty' },
        icon('clock', 28),
        h('p', { text: 'No earlier versions yet.' }),
        h('p', { class: 'muted', text: 'A version is kept when you change the document: the first time, then at most every ten minutes while you work (every minute when you save with ⌘S or Ctrl+S). The newest 50 are kept.' })));
      detail.hidden = true;
      return;
    }
    detail.hidden = false;
    for (const version of versions) {
      const item = h('li', {
        class: 'history-item',
        role: 'option',
        tabindex: '0',
        'aria-selected': String(selected?.id === version.id),
        dataset: { id: String(version.id) },
        onClick: () => show(version),
        onKeydown: (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            show(version);
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const next = e.key === 'ArrowDown' ? item.nextElementSibling : item.previousElementSibling;
            if (next) {
              next.focus();
              next.click();
            }
          }
        },
      },
      h('span', { class: 'history-when', text: formatDateTime(version.saved_at) }),
      h('span', { class: 'history-meta' },
        h('span', { text: formatRelative(version.saved_at) }),
        h('span', { text: formatBytes(version.size) })),
      REASONS[version.reason] ? h('span', { class: 'history-reason', text: REASONS[version.reason] }) : null);
      list.append(item);
    }
  }

  async function textOf(version) {
    if (!contents.has(version.id)) {
      const res = await api.get('version', { id: pane.id, version: version.id });
      contents.set(version.id, res.content);
    }
    return contents.get(version.id);
  }

  async function show(version) {
    if (!version) return;
    selected = version;
    for (const item of list.children) item.setAttribute('aria-selected', String(item.dataset.id === String(version.id)));
    let text;
    let right;
    try {
      text = await textOf(version);
      const index = versions.indexOf(version);
      if (against === 'next' && index > 0) {
        const newer = versions[index - 1];
        right = { label: `Version of ${formatDateTime(newer.saved_at)}`, text: await textOf(newer) };
      } else {
        right = current();
      }
    } catch (err) {
      errorToast(err, 'This version could not be loaded.');
      return;
    }
    if (selected !== version) return; // Another one was picked meanwhile.
    view.setTexts({ label: `Version of ${formatDateTime(version.saved_at)}`, text }, right);

    const same = text === pane.editor.getContent();
    const blocked = pane.trashed ? 'Restore the document from the trash to restore a version.'
      : pane.locked ? 'Unlock the document to restore a version.'
        : same ? 'This version is the same as the current text.' : '';
    restoreButton.disabled = !!blocked;
    note.textContent = blocked || (against === 'next' && versions.indexOf(version) === 0
      ? 'This is the newest version, so it is compared with the current text.'
      : 'Restoring keeps the current text as a version too, so you can come back to it.');
  }

  async function copyVersion() {
    if (!selected) return;
    const ok = await copyText(await textOf(selected));
    toast(ok ? 'Copied the text of this version.' : 'Copying didn’t work in this browser.', { type: ok ? 'success' : 'error', timeout: 2500 });
  }

  async function restore() {
    const version = selected;
    if (!version) return;
    const ok = await confirmDialog({
      title: 'Restore this version?',
      message: `The document goes back to its text of ${formatDateTime(version.saved_at)}. The current text is kept as a version, so you can restore it again later.`,
      confirmLabel: 'Restore',
    });
    if (!ok) return;
    if (pane.changed && !(await pane.save({ manual: true }))) {
      toast('Your latest changes could not be saved, so nothing was restored. Try again when they are saved.', { type: 'warning', timeout: 8000 });
      return;
    }
    let res;
    try {
      res = await api.post('version.restore', { id: pane.id, version: version.id, base_hash: pane.baseHash });
    } catch (err) {
      errorToast(err, 'The version could not be restored.');
      return;
    }
    await pane.replaceContent(res.content, res.document);
    emit('doc-updated', res.document);
    emit('doc-saved', res.document);
    screen.close();
    toast(res.unchanged ? 'That version is already the current text.' : `Restored the version of ${formatDateTime(version.saved_at)}.`, { type: 'success' });
  }

  renderList();
  if (versions.length) {
    await show(versions[0]);
    list.firstElementChild?.focus();
  }
}
