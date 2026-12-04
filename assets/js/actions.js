// Actions on documents, folders and tags, shared by the library list and open documents.
// They tell the rest of the app what changed with events:
//   doc-updated (document)   title, folder, tags, favorite or font changed
//   doc-trashed / doc-restored (document), doc-purged (document)
//   docs-changed             lists should reload
import { api } from './api.js';
import { emit, refreshLibrary } from './state.js';
import { confirmDialog, errorToast, promptDialog, toast } from './ui.js';
import { chooseFolder, editTagsDialog, exportDialog } from './dialogs.js';
import { downloadBytes, downloadNameFor, encodeText, mimeFor } from './files.js';

const refresh = () => refreshLibrary().catch(() => {});

export async function updateDocument(id, fields, { countsChanged = false } = {}) {
  try {
    const res = await api.post('document.update', { id, ...fields });
    emit('doc-updated', res.document);
    if (countsChanged) refresh();
    return res.document;
  } catch (err) {
    errorToast(err);
    return null;
  }
}

export async function renameDocument(doc) {
  let updated = null;
  await promptDialog({
    title: 'Rename',
    label: doc.type === 'code' ? 'File name' : 'Title',
    hint: doc.type === 'code' ? 'The extension (such as .py) sets the highlighting, unless you picked a language.' : '',
    value: doc.title,
    confirmLabel: 'Rename',
    maxLength: 200,
    submit: async (title) => {
      updated = (await api.post('document.update', { id: doc.id, title })).document;
    },
  });
  if (updated) {
    emit('doc-updated', updated);
    emit('docs-changed');
  }
  return updated;
}

export async function moveDocument(doc) {
  const folder = await chooseFolder({ current: doc.folder_id });
  if (folder === undefined || folder === doc.folder_id) return null;
  const updated = await updateDocument(doc.id, { folder_id: folder }, { countsChanged: true });
  if (updated) emit('docs-changed');
  return updated;
}

export async function editTags(doc) {
  const tags = await editTagsDialog(doc.tags || []);
  if (!tags) return null;
  const updated = await updateDocument(doc.id, { tags }, { countsChanged: true });
  if (updated) emit('docs-changed');
  return updated;
}

export async function toggleFavorite(doc) {
  const updated = await updateDocument(doc.id, { favorite: !doc.favorite }, { countsChanged: true });
  if (updated) emit('docs-changed');
  return updated;
}

export async function duplicateDocument(doc) {
  try {
    const res = await api.post('document.duplicate', { id: doc.id });
    emit('docs-changed');
    refresh();
    toast(`Made a copy: “${res.document.title}”.`, { type: 'success' });
    return res.document;
  } catch (err) {
    errorToast(err);
    return null;
  }
}

export async function restoreDocument(doc) {
  try {
    const res = await api.post('document.restore', { id: doc.id });
    emit('doc-restored', res.document);
    emit('docs-changed');
    refresh();
    return res.document;
  } catch (err) {
    errorToast(err);
    return null;
  }
}

/** Move to the trash (recoverable). `beforeTrash` can save pending changes first. */
export async function trashDocument(doc, { beforeTrash = null } = {}) {
  try {
    await beforeTrash?.();
    await api.post('document.trash', { id: doc.id });
    emit('doc-trashed', doc);
    emit('docs-changed');
    refresh();
    toast(`Moved “${doc.title}” to the trash.`, {
      action: { label: 'Undo', onClick: () => restoreDocument(doc) },
      timeout: 8000,
    });
    return true;
  } catch (err) {
    errorToast(err);
    return false;
  }
}

export async function purgeDocument(doc) {
  const ok = await confirmDialog({
    title: 'Delete for good?',
    message: `“${doc.title}” and its saved versions will be deleted permanently. This can’t be undone.`,
    confirmLabel: 'Delete for good',
    danger: true,
  });
  if (!ok) return false;
  try {
    await api.post('document.purge', { id: doc.id });
    emit('doc-purged', doc);
    emit('docs-changed');
    refresh();
    return true;
  } catch (err) {
    errorToast(err);
    return false;
  }
}

export async function emptyTrash(count) {
  const ok = await confirmDialog({
    title: 'Empty the trash?',
    message: `${count === 1 ? 'The document' : `All ${count} documents`} in the trash will be deleted permanently, with their saved versions. This can’t be undone.`,
    confirmLabel: 'Empty the trash',
    danger: true,
  });
  if (!ok) return false;
  try {
    const res = await api.post('trash.empty', {});
    emit('docs-changed');
    refresh();
    toast(`Deleted ${res.deleted} document${res.deleted === 1 ? '' : 's'} for good.`);
    return true;
  } catch (err) {
    errorToast(err);
    return false;
  }
}

async function contentOf(doc, content) {
  return content ?? (await api.get('document', { id: doc.id })).content;
}

/** Download the document as stored: UTF-8 with its own line endings. */
export async function downloadDocument(doc, content = null, eol = null) {
  try {
    const text = await contentOf(doc, content);
    const { bytes } = encodeText(text, 'utf-8', eol || doc.eol);
    downloadBytes(bytes, downloadNameFor(doc), `${mimeFor(doc.type)};charset=utf-8`);
  } catch (err) {
    errorToast(err);
  }
}

/** Download with a choice of encoding and line endings. */
export async function exportDocument(doc, content = null, eol = null) {
  try {
    const text = await contentOf(doc, content);
    await exportDialog({ title: doc.title, type: doc.type, content: text, eol: eol || doc.eol });
  } catch (err) {
    errorToast(err);
  }
}

// ------------------------------------------------------------------ Folders and tags

export async function createFolder(parentId = null) {
  let folder = null;
  await promptDialog({
    title: parentId ? 'New subfolder' : 'New folder',
    label: 'Folder name',
    confirmLabel: 'Create',
    maxLength: 100,
    submit: async (name) => {
      folder = (await api.post('folder.create', { name, parent_id: parentId })).folder;
    },
  });
  if (folder) await refresh();
  return folder;
}

export async function renameFolder(folder) {
  let done = false;
  await promptDialog({
    title: 'Rename folder',
    label: 'Folder name',
    value: folder.name,
    confirmLabel: 'Rename',
    maxLength: 100,
    submit: async (name) => {
      await api.post('folder.update', { id: folder.id, name });
      done = true;
    },
  });
  if (done) {
    await refresh();
    emit('docs-changed');
  }
  return done;
}

export async function moveFolder(folder) {
  const parent = await chooseFolder({ title: `Move “${folder.name}”`, current: folder.parent_id, exclude: folder.id });
  if (parent === undefined || parent === folder.parent_id) return false;
  try {
    await api.post('folder.update', { id: folder.id, parent_id: parent });
    await refresh();
    return true;
  } catch (err) {
    errorToast(err);
    return false;
  }
}

export async function deleteFolder(folder, parentName) {
  const ok = await confirmDialog({
    title: `Delete the folder “${folder.name}”?`,
    message: `Its documents and subfolders move to ${parentName}. No documents are deleted.`,
    confirmLabel: 'Delete folder',
    danger: true,
  });
  if (!ok) return false;
  try {
    await api.post('folder.delete', { id: folder.id });
    await refresh();
    emit('docs-changed');
    emit('folder-deleted', folder);
    return true;
  } catch (err) {
    errorToast(err);
    return false;
  }
}

export async function renameTag(tag) {
  let done = false;
  await promptDialog({
    title: 'Rename tag',
    label: 'Tag',
    value: tag.name,
    confirmLabel: 'Rename',
    maxLength: 50,
    hint: 'If another tag already has this name, the two are merged.',
    submit: async (name) => {
      await api.post('tag.rename', { id: tag.id, name: name.replace(/^#+/, '') });
      done = true;
    },
  });
  if (done) {
    await refresh();
    emit('docs-changed');
  }
  return done;
}

export async function deleteTag(tag) {
  const ok = await confirmDialog({
    title: `Delete the tag #${tag.name}?`,
    message: `The tag is removed from ${tag.count === 1 ? 'one document' : `${tag.count} documents`}. The documents stay.`,
    confirmLabel: 'Delete tag',
    danger: true,
  });
  if (!ok) return false;
  try {
    await api.post('tag.delete', { id: tag.id });
    await refresh();
    emit('docs-changed');
    emit('tag-deleted', tag);
    return true;
  } catch (err) {
    errorToast(err);
    return false;
  }
}
