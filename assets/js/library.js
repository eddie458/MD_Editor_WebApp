// The library: the sidebar (views, folders, tags) and the list of documents.
import { api } from './api.js';
import { folderById, folderChildren, folderPath, on, signedIn, state, store, tagById } from './state.js';
import {
  debounce, formatBytes, formatNumber, formatRelative, h, markedText, modName, openMenu,
} from './ui.js';
import { icon } from './icons.js';
import { docHash, navigate } from './routes.js';
import * as actions from './actions.js';
import { languageOf } from './languages.js';

const DOC_DRAG_TYPE = 'application/x-mde-document';
const DOC_ICONS = { markdown: 'markdown', text: 'text', code: 'fileCode' };

const VIEW_TITLES = {
  all: 'All documents',
  favorites: 'Favorites',
  recent: 'Recently opened',
  unfiled: 'Unfiled',
  trash: 'Trash',
};

function iconButton(name, label, onClick, className = '') {
  return h('button', { type: 'button', class: `icon-btn icon-btn-small ${className}`, title: label, 'aria-label': label, onClick }, icon(name, 15));
}

/** Accept documents dragged from the list (onto a folder, or "Unfiled"). */
function makeDropTarget(el, folderId) {
  el.addEventListener('dragover', (e) => {
    if (!e.dataTransfer.types.includes(DOC_DRAG_TYPE)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    el.classList.add('drop-target');
  });
  el.addEventListener('dragleave', () => el.classList.remove('drop-target'));
  el.addEventListener('drop', async (e) => {
    if (!e.dataTransfer.types.includes(DOC_DRAG_TYPE)) return;
    e.preventDefault();
    el.classList.remove('drop-target');
    const id = Number(e.dataTransfer.getData(DOC_DRAG_TYPE));
    if (!id) return;
    await actions.updateDocument(id, { folder_id: folderId }, { countsChanged: true });
  });
}

// ------------------------------------------------------------------ Sidebar

export class Sidebar {
  constructor(el) {
    this.el = el;
    this.route = { view: 'all' };
    this.open = new Set(store.get('folders.open', []));
    on('library', () => this.render());
  }

  setRoute(route) {
    this.route = route;
    // Show the open folder inside its parents.
    if (route.view === 'folder') {
      for (const f of folderPath(route.id).slice(0, -1)) this.open.add(f.id);
    }
    this.render();
  }

  isActive(view, id = null) {
    const r = this.route;
    return r.view === view && (id === null || r.id === id);
  }

  item({ label, iconName, count = null, href, active, depth = 0, caret = null, more = null, dropFolder }) {
    const row = h('div', { class: `side-item${active ? ' active' : ''}`, style: { paddingLeft: `${6 + depth * 14}px` } });
    if (caret) row.append(caret);
    row.append(h('a', { class: 'side-link', href, 'aria-current': active ? 'page' : null, onClick: () => this.afterNavigate() },
      icon(iconName),
      h('span', { class: 'side-item-label', text: label }),
      count !== null ? h('span', { class: 'side-count', text: formatNumber(count) }) : null));
    if (more) row.append(more);
    if (dropFolder !== undefined) makeDropTarget(row, dropFolder);
    return row;
  }

  /** On small screens the sidebar covers the page: hide it after choosing something. */
  afterNavigate() {
    if (window.matchMedia('(max-width: 860px)').matches) {
      document.documentElement.dataset.sidebar = 'hidden';
    }
  }

  folderItems(parentId, depth) {
    const rows = [];
    for (const folder of folderChildren(parentId)) {
      const children = folderChildren(folder.id);
      const isOpen = this.open.has(folder.id);
      const caret = h('button', {
        type: 'button',
        class: `side-caret${isOpen ? ' open' : ''}${children.length ? '' : ' empty'}`,
        'aria-label': isOpen ? `Collapse ${folder.name}` : `Expand ${folder.name}`,
        'aria-expanded': children.length ? String(isOpen) : null,
        tabindex: children.length ? null : '-1',
        onClick: () => {
          if (isOpen) this.open.delete(folder.id);
          else this.open.add(folder.id);
          store.set('folders.open', [...this.open]);
          this.render();
        },
      }, icon('chevronRight', 14));
      const more = iconButton('more', `More for ${folder.name}`, (e) => this.folderMenu(e.currentTarget, folder), 'side-more');
      rows.push(this.item({
        label: folder.name,
        iconName: 'folder',
        count: folder.count,
        href: `#/folder/${folder.id}`,
        active: this.isActive('folder', folder.id),
        depth,
        caret,
        more,
        dropFolder: folder.id,
      }));
      if (isOpen && children.length) rows.push(...this.folderItems(folder.id, depth + 1));
    }
    return rows;
  }

  folderMenu(anchor, folder) {
    const parent = folder.parent_id ? folderById(folder.parent_id) : null;
    openMenu(anchor, [
      { label: 'New subfolder…', icon: 'folderPlus', onClick: async () => {
        const created = await actions.createFolder(folder.id);
        if (created) {
          this.open.add(folder.id);
          store.set('folders.open', [...this.open]);
          this.render();
        }
      } },
      { label: 'Rename…', icon: 'pencil', onClick: () => actions.renameFolder(folder) },
      { label: 'Move to…', icon: 'move', onClick: () => actions.moveFolder(folder) },
      'sep',
      { label: 'Delete folder…', icon: 'trash', danger: true, onClick: async () => {
        const deleted = await actions.deleteFolder(folder, parent ? `“${parent.name}”` : 'the top level');
        if (deleted && this.isActive('folder', folder.id)) navigate(parent ? `#/folder/${parent.id}` : '#/', { replace: true });
      } },
    ]);
  }

  tagMenu(anchor, tag) {
    openMenu(anchor, [
      { label: 'Rename…', icon: 'pencil', onClick: () => actions.renameTag(tag) },
      { label: 'Delete tag…', icon: 'trash', danger: true, onClick: async () => {
        const deleted = await actions.deleteTag(tag);
        if (deleted && this.isActive('tag', tag.id)) navigate('#/', { replace: true });
      } },
    ]);
  }

  render() {
    if (!signedIn()) {
      this.el.replaceChildren();
      return;
    }
    const { counts, tags, folders } = state.library;
    const views = h('nav', { class: 'side-section', 'aria-label': 'Library views' },
      h('div', { class: 'side-heading' }, h('span', { text: 'Library' })),
      this.item({ label: 'All documents', iconName: 'inbox', count: counts.all, href: '#/', active: this.isActive('all') }),
      this.item({ label: 'Favorites', iconName: 'star', count: counts.favorites, href: '#/favorites', active: this.isActive('favorites') }),
      this.item({ label: 'Recent', iconName: 'clock', href: '#/recent', active: this.isActive('recent') }),
      this.item({ label: 'Unfiled', iconName: 'files', count: counts.unfiled, href: '#/unfiled', active: this.isActive('unfiled'), dropFolder: null }),
      this.item({ label: 'Trash', iconName: 'trash', count: counts.trash, href: '#/trash', active: this.isActive('trash') }));

    const folderSection = h('nav', { class: 'side-section', 'aria-label': 'Folders' },
      h('div', { class: 'side-heading' },
        h('span', { text: 'Folders' }),
        iconButton('plus', 'New folder', () => actions.createFolder(null))),
      folders.length ? this.folderItems(null, 0) : h('p', { class: 'side-empty', text: 'No folders yet.' }));

    const tagSection = h('nav', { class: 'side-section', 'aria-label': 'Tags' },
      h('div', { class: 'side-heading' }, h('span', { text: 'Tags' })),
      tags.length
        ? tags.map((tag) => this.item({
          label: tag.name,
          iconName: 'hash',
          count: tag.count,
          href: `#/tag/${tag.id}`,
          active: this.isActive('tag', tag.id),
          more: iconButton('more', `More for #${tag.name}`, (e) => this.tagMenu(e.currentTarget, tag), 'side-more'),
        }))
        : h('p', { class: 'side-empty', text: 'Add tags to documents from their ⋯ menu.' }));

    this.el.replaceChildren(views, folderSection, tagSection);
  }
}

// ------------------------------------------------------------------ The document list

export class HomeView {
  /** callbacks: onNew(type, folderId), onOpenFiles(), onSignIn() */
  constructor(el, callbacks) {
    this.el = el;
    this.callbacks = callbacks;
    this.route = { view: 'all' };
    this.docs = [];
    this.token = 0;
    this.stale = true;
    this.reloadSoon = debounce(() => {
      if (!this.el.hidden && signedIn()) this.load();
      else this.stale = true;
    }, 250);
    on('docs-changed', () => this.reloadSoon());
    on('doc-saved', () => this.reloadSoon());
    on('doc-updated', () => this.reloadSoon());
    on('library', () => {
      if (!this.el.hidden && signedIn()) this.render();
    });
  }

  get sort() {
    return store.get('list.sort', 'updated');
  }

  get typeFilter() {
    return store.get('list.type', '');
  }

  /** Show a library route (or the welcome screen before sign-in). */
  show(route) {
    const changed = JSON.stringify(route) !== JSON.stringify(this.route);
    this.route = route;
    if (!signedIn()) {
      this.renderWelcome();
      return;
    }
    if (changed || this.stale) this.load();
  }

  onShow() {
    if (signedIn() && this.stale) this.load();
  }

  async load() {
    const token = ++this.token;
    this.stale = false;
    const r = this.route;
    const type = this.typeFilter;
    if (!this.docs.length || this.loadedRoute !== JSON.stringify(r)) this.renderLoading();
    try {
      let docs;
      if (r.view === 'search') {
        docs = r.q.trim() ? (await api.get('search', { q: r.q, type })).results : [];
      } else {
        const params = { type };
        const sort = this.sort;
        if (r.view === 'folder' || r.view === 'unfiled') Object.assign(params, { view: 'folder', folder: r.view === 'folder' ? r.id : 0 });
        else if (r.view === 'tag') Object.assign(params, { view: 'tag', tag: r.id });
        else params.view = r.view;
        if (!['recent', 'trash'].includes(r.view)) params.sort = sort;
        docs = (await api.get('documents', params)).documents;
      }
      if (token !== this.token) return;
      this.docs = docs;
      this.loadedRoute = JSON.stringify(r);
      this.render();
    } catch (err) {
      if (token !== this.token) return;
      this.stale = true;
      if (err.status === 401) return;
      this.el.replaceChildren(h('div', { class: 'home-inner' },
        h('div', { class: 'empty-state' },
          icon('alert', 40),
          h('h2', { text: 'The library could not be loaded' }),
          h('p', { text: err.message }),
          h('button', { type: 'button', class: 'btn', text: 'Try again', onClick: () => this.load() }))));
    }
  }

  renderLoading() {
    this.el.replaceChildren(h('div', { class: 'loading-screen' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), 'Loading…'));
  }

  title() {
    const r = this.route;
    if (r.view === 'folder') return folderById(r.id)?.name || 'Folder';
    if (r.view === 'tag') return tagById(r.id) ? `#${tagById(r.id).name}` : 'Tag';
    if (r.view === 'search') return r.q.trim() ? `Search: “${r.q.trim()}”` : 'Search';
    return VIEW_TITLES[r.view] || VIEW_TITLES.all;
  }

  renderHeader() {
    const r = this.route;
    const n = this.docs.length;
    const countText = r.view === 'search' && !r.q.trim() ? '' : `${formatNumber(n)} document${n === 1 ? '' : 's'}`;
    const controls = h('div', { class: 'home-controls' });

    controls.append(h('select', {
      'aria-label': 'Show',
      onChange: (e) => {
        store.set('list.type', e.target.value);
        this.load();
      },
    },
    h('option', { value: '', selected: this.typeFilter === '', text: 'All types' }),
    h('option', { value: 'markdown', selected: this.typeFilter === 'markdown', text: 'Markdown' }),
    h('option', { value: 'text', selected: this.typeFilter === 'text', text: 'Text' }),
    h('option', { value: 'code', selected: this.typeFilter === 'code', text: 'Code' })));

    if (!['recent', 'trash', 'search'].includes(r.view)) {
      controls.append(h('select', {
        'aria-label': 'Sort by',
        onChange: (e) => {
          store.set('list.sort', e.target.value);
          this.load();
        },
      },
      [['updated', 'Last edited'], ['name', 'Name'], ['created', 'Date created'], ['size', 'Size']]
        .map(([value, label]) => h('option', { value, selected: this.sort === value, text: label }))));
    }
    if (r.view === 'folder' && folderById(r.id)) {
      controls.append(h('button', {
        type: 'button',
        class: 'btn',
        onClick: (e) => this.newMenu(e.currentTarget, r.id),
      }, icon('plus', 15), 'New here'));
    }
    if (r.view === 'trash' && n) {
      controls.append(h('button', {
        type: 'button',
        class: 'btn btn-danger',
        onClick: () => actions.emptyTrash(n),
      }, icon('trash', 15), 'Empty trash'));
    }

    const header = h('div', { class: 'home-header' },
      h('div', { class: 'home-title' }, h('h1', { text: this.title() }), h('span', { class: 'count', text: countText })),
      controls);

    let crumbs = null;
    if (r.view === 'folder') {
      const path = folderPath(r.id);
      crumbs = h('nav', { class: 'breadcrumbs', 'aria-label': 'Folder path' },
        h('a', { href: '#/', text: 'Library' }),
        path.slice(0, -1).flatMap((f) => [h('span', { 'aria-hidden': 'true', text: '›' }), h('a', { href: `#/folder/${f.id}`, text: f.name })]),
        h('span', { 'aria-hidden': 'true', text: '›' }),
        h('span', { text: path[path.length - 1]?.name || '' }));
    }
    return [header, crumbs];
  }

  newMenu(anchor, folderId) {
    openMenu(anchor, [
      { label: 'Markdown document', icon: 'markdown', onClick: () => this.callbacks.onNew('markdown', folderId) },
      { label: 'Text document', icon: 'text', onClick: () => this.callbacks.onNew('text', folderId) },
      { label: 'Code file…', icon: 'fileCode', onClick: () => this.callbacks.onNew('code', folderId) },
      'sep',
      { label: 'Subfolder…', icon: 'folderPlus', onClick: () => actions.createFolder(folderId) },
    ]);
  }

  render() {
    const r = this.route;
    const inner = h('div', { class: 'home-inner' }, this.renderHeader());
    const subfolders = r.view === 'folder' ? folderChildren(r.id) : [];
    if (!this.docs.length && !subfolders.length) {
      inner.append(this.emptyState());
    } else {
      const list = h('ul', { class: 'doc-list' });
      for (const folder of subfolders) list.append(this.folderRow(folder));
      for (const doc of this.docs) list.append(this.docRow(doc));
      inner.append(list);
    }
    if (r.view !== 'trash') {
      inner.append(h('p', { class: 'drop-hint', text: `Drop Markdown, text or code files anywhere to open them · ${modName}+O opens files from your computer` }));
    }
    this.el.replaceChildren(inner);
  }

  folderRow(folder) {
    const open = () => navigate(`#/folder/${folder.id}`);
    const row = h('li', {
      class: 'doc-row folder-row',
      tabindex: '0',
      onClick: open,
      onKeydown: (e) => {
        if (e.key === 'Enter') open();
      },
    },
    h('span', { class: 'doc-icon folder' }, icon('folder', 18)),
    h('div', { class: 'doc-main' },
      h('span', { class: 'doc-title', text: folder.name }),
      h('div', { class: 'doc-meta' }, h('span', { text: `${formatNumber(folder.count)} document${folder.count === 1 ? '' : 's'}` }))),
    h('div', { class: 'doc-actions' }));
    makeDropTarget(row, folder.id);
    return row;
  }

  docRow(doc) {
    const r = this.route;
    const trash = r.view === 'trash';
    const open = () => navigate(docHash(doc.id));
    const title = h('span', { class: 'doc-title' });
    title.append(doc.title_marked ? markedText(doc.title_marked) : doc.title);

    const meta = h('div', { class: 'doc-meta' });
    meta.append(h('span', { text: trash ? `Deleted ${formatRelative(doc.trashed_at)}` : `Edited ${formatRelative(doc.updated_at)}` }));
    if (doc.locked) meta.append(h('span', { class: 'doc-locked-mark', title: 'Locked' }, icon('lock', 12), 'Locked'));
    if (doc.type === 'code') meta.append(h('span', { class: 'doc-language', text: languageOf(doc) || 'Plain text' }));
    meta.append(h('span', { text: doc.type === 'markdown' ? `${formatNumber(doc.words)} words` : formatBytes(doc.size) }));
    if (doc.folder_id && r.view !== 'folder') {
      const folder = folderById(doc.folder_id);
      if (folder) meta.append(h('span', { class: 'doc-folder-name' }, icon('folder', 12), folder.name));
    }
    for (const tag of doc.tags || []) meta.append(h('span', { class: 'tag-chip', text: `#${tag}` }));

    const summaryText = doc.snippet ?? doc.summary;
    const summary = summaryText ? h('div', { class: 'doc-summary' }, doc.snippet ? markedText(doc.snippet) : summaryText) : null;

    const actionsBox = h('div', { class: 'doc-actions' });
    if (!trash) {
      actionsBox.append(h('button', {
        type: 'button',
        class: `icon-btn${doc.favorite ? ' on' : ''}`,
        title: doc.favorite ? 'Remove from favorites' : 'Add to favorites',
        'aria-label': doc.favorite ? 'Remove from favorites' : 'Add to favorites',
        'aria-pressed': String(!!doc.favorite),
        onClick: (e) => {
          e.stopPropagation();
          actions.toggleFavorite(doc);
        },
      }, icon(doc.favorite ? 'starFilled' : 'star', 17)));
    }
    actionsBox.append(h('button', {
      type: 'button',
      class: 'icon-btn',
      title: 'More',
      'aria-label': `More for ${doc.title}`,
      'aria-haspopup': 'menu',
      onClick: (e) => {
        e.stopPropagation();
        this.docMenu(e.currentTarget, doc);
      },
    }, icon('more', 17)));

    const row = h('li', {
      class: 'doc-row',
      tabindex: '0',
      draggable: trash ? null : 'true',
      dataset: { id: String(doc.id) },
      onClick: open,
      onKeydown: (e) => {
        if (e.target !== row) return;
        if (e.key === 'Enter') open();
        else if (e.key === 'Delete' && !trash) actions.trashDocument(doc);
        else if (e.key === 'ArrowDown') row.nextElementSibling?.focus();
        else if (e.key === 'ArrowUp') row.previousElementSibling?.focus();
        else return;
        e.preventDefault();
      },
      onContextmenu: (e) => {
        e.preventDefault();
        this.docMenu({ x: e.clientX, y: e.clientY }, doc);
      },
    },
    h('span', { class: `doc-icon ${doc.type}` }, icon(DOC_ICONS[doc.type] || 'text', 18)),
    h('div', { class: 'doc-main' }, title, meta, summary),
    actionsBox);
    if (!trash) {
      row.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData(DOC_DRAG_TYPE, String(doc.id));
        e.dataTransfer.effectAllowed = 'move';
        row.classList.add('dragging');
      });
      row.addEventListener('dragend', () => row.classList.remove('dragging'));
    }
    return row;
  }

  docMenu(anchor, doc) {
    if (this.route.view === 'trash') {
      openMenu(anchor, [
        { label: 'Open (read only)', icon: 'eye', onClick: () => navigate(docHash(doc.id)) },
        { label: 'Restore', icon: 'restore', onClick: () => actions.restoreDocument(doc) },
        'sep',
        { label: 'Delete for good…', icon: 'trash', danger: true, onClick: () => actions.purgeDocument(doc) },
      ]);
      return;
    }
    openMenu(anchor, [
      { label: 'Open', icon: 'eye', onClick: () => navigate(docHash(doc.id)) },
      { label: 'Rename…', icon: 'pencil', onClick: () => actions.renameDocument(doc) },
      { label: 'Move to folder…', icon: 'move', onClick: () => actions.moveDocument(doc) },
      { label: 'Tags…', icon: 'tag', onClick: () => actions.editTags(doc) },
      { label: 'Make a copy', icon: 'copy', onClick: () => actions.duplicateDocument(doc) },
      'sep',
      { label: doc.type === 'code' ? `Download ${doc.title}` : `Download (.${doc.ext})`, icon: 'download', onClick: () => actions.downloadDocument(doc) },
      { label: 'Download as…', icon: 'download', hint: 'encoding, line endings', onClick: () => actions.exportDocument(doc) },
      'sep',
      { label: 'Move to trash', icon: 'trash', danger: true, onClick: () => actions.trashDocument(doc) },
    ]);
  }

  emptyState() {
    const r = this.route;
    const box = (iconName, title, text, ...buttons) => h('div', { class: 'empty-state' },
      icon(iconName, 40), h('h2', { text: title }), h('p', { text }),
      buttons.length ? h('div', { class: 'empty-actions' }, buttons) : null);
    const newButtons = (folderId = null) => [
      h('button', { type: 'button', class: 'btn btn-primary', onClick: () => this.callbacks.onNew('markdown', folderId) }, icon('markdown', 15), 'New Markdown document'),
      h('button', { type: 'button', class: 'btn', onClick: () => this.callbacks.onNew('text', folderId) }, icon('text', 15), 'New text document'),
      h('button', { type: 'button', class: 'btn', onClick: () => this.callbacks.onNew('code', folderId) }, icon('fileCode', 15), 'New code file'),
    ];
    switch (r.view) {
      case 'favorites':
        return box('star', 'No favorites yet', 'Star a document to find it here quickly.');
      case 'recent':
        return box('clock', 'Nothing opened yet', 'Documents you open show up here.');
      case 'unfiled':
        return box('files', 'Every document is in a folder', 'Documents that aren’t in any folder show up here.');
      case 'trash':
        return box('trash', 'The trash is empty', 'Deleted documents stay here until you empty the trash.');
      case 'tag':
        return box('hash', 'No documents with this tag', 'Add tags to documents from their ⋯ menu.');
      case 'folder':
        return box('folder', 'This folder is empty', 'Create a document here, or drag documents from the list onto a folder in the sidebar.', ...newButtons(r.id));
      case 'search':
        return r.q.trim()
          ? box('search', 'Nothing found', `No documents match “${r.q.trim()}”. Search looks at titles, text and tags.`)
          : box('search', 'Search your library', 'Type in the search box to find words in titles, text and tags.');
      default:
        return box('library', 'Your library is empty', 'Create a document, or open Markdown, text and code files from your computer and save them to the library.',
          ...newButtons(),
          h('button', { type: 'button', class: 'btn', onClick: () => this.callbacks.onOpenFiles() }, icon('upload', 15), 'Open files'));
    }
  }

  renderWelcome() {
    this.el.replaceChildren(h('div', { class: 'welcome' },
      h('div', { class: 'dropzone' },
        icon('markdown', 44),
        h('h1', { text: 'Open a Markdown, text or code file' }),
        h('p', { text: 'Drop .md, .txt or code files anywhere on this page, or choose them from your computer. They open right here in your browser — nothing is uploaded, and code is never run.' }),
        h('div', { class: 'empty-actions' },
          h('button', { type: 'button', class: 'btn btn-primary btn-large', onClick: () => this.callbacks.onOpenFiles() }, icon('upload', 16), 'Choose files'),
          h('button', { type: 'button', class: 'btn btn-large', onClick: () => this.callbacks.onSignIn() }, icon('lock', 16), 'Sign in')),
        h('p', { class: 'dropzone-note muted', text: 'Sign in to keep documents in your library, edit them and search them.' }))));
  }
}
