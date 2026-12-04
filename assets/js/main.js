// MD Editor in the browser: starts the app and connects the top bar, files, keys and routes.
import { api, onSignedOut, setCsrf } from './api.js';
import { applySession, emit, on, refreshLibrary, signedIn, state } from './state.js';
import { debounce, errorToast, h, isEditable, modKey, openMenu, promptDialog, toast } from './ui.js';
import { icon, setIcon } from './icons.js';
import { initTheme } from './theme.js';
import { fileNameFor, readLocalFile, stripExt, toLf, typeForName } from './files.js';
import { isImageFile } from './images.js';
import { HomeView, Sidebar } from './library.js';
import * as tabs from './tabs.js';
import { currentRoute, docHash, homeHash, navigate, setRouteHandler } from './routes.js';
import { openAccountMenu, signInDialog, signOut } from './auth.js';
import { openSettings } from './settings.js';
import { pruneDrafts } from './drafts.js';
import { createFolder } from './actions.js';

const $ = (id) => document.getElementById(id);
/** Tablets and phones: the library opens over the page instead of beside it. */
const narrowQuery = window.matchMedia('(max-width: 860px)');
const app = $('app');
let home = null;
let sidebar = null;
let pendingRoute = null;
let focusDocId = null;

boot();

async function boot() {
  initTheme($('theme-button'));
  setIcon($('sidebar-toggle'), 'sidebar');
  setIcon($('settings-button'), 'sliders');
  // Icons for the New and Open buttons; on a phone only the icons show.
  $('new-button').prepend(icon('plus', 16));
  $('open-button').prepend(icon('upload', 16));
  if (narrowQuery.matches) document.documentElement.dataset.sidebar = 'hidden';

  let session;
  try {
    session = await api.get('session');
  } catch (err) {
    showStartupError(err);
    return;
  }
  applySession(session);
  setCsrf(session.csrf);

  const panes = $('panes');
  panes.replaceChildren();
  const homeEl = h('section', { class: 'pane home' });
  panes.append(homeEl);
  home = new HomeView(homeEl, {
    onNew: (type, folderId) => createDocument(type, folderId),
    onOpenFiles: () => $('file-input').click(),
    onSignIn: () => signIn(),
  });
  sidebar = new Sidebar($('sidebar'));
  tabs.initTabs({ tabbar: $('tabbar'), panes, homeView: home });

  wireTopbar();
  wireSearch();
  wireFiles();
  wireKeyboard();
  wireWindow();
  onSignedOut(() => sessionEnded());
  on('open-doc', (id) => navigate(docHash(id)));
  on('sign-in', () => (signedIn() ? sessionEnded() : signIn()));

  setRouteHandler(applyRoute);
  await enterAuthState();
  if (signedIn()) {
    const lastActive = tabs.restoreTabs();
    const route = currentRoute();
    if (lastActive && route.kind === 'home' && route.view === 'all' && !location.hash.replace(/^#\/?/, '')) {
      navigate(tabs.hashFor(lastActive), { replace: true });
      return;
    }
  }
  applyRoute(currentRoute());
}

function localStorageValue(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function showStartupError(err) {
  $('panes').replaceChildren(h('div', { class: 'empty-state' },
    icon('alert', 40),
    h('h2', { text: 'MD Editor could not start' }),
    h('p', { text: err.message }),
    h('button', { type: 'button', class: 'btn btn-primary', text: 'Try again', onClick: () => location.reload() })));
}

/** Show the signed-in or visitor version of the page. */
async function enterAuthState() {
  const authed = signedIn();
  app.dataset.auth = String(authed);
  $('account-button').textContent = authed ? state.session.user.username : '';
  if (authed) {
    try {
      await refreshLibrary();
    } catch (err) {
      if (err.status !== 401) errorToast(err, 'The library could not be loaded.');
    }
    pruneDrafts();
  }
  sidebar.render();
  tabs.render();
}

// ------------------------------------------------------------------ Routes

async function applyRoute(route) {
  if (route.kind === 'doc') {
    if (!signedIn()) {
      pendingRoute = docHash(route.id);
      navigate('#/', { replace: true });
      signIn({ message: 'Sign in to open documents from your library.' });
      return;
    }
    syncSearch(null);
    const pane = await tabs.openDoc(route.id);
    if (pane && route.lines) pane.showLines(route.lines);
    if (pane && focusDocId === route.id) {
      focusDocId = null;
      pane.focus();
    }
    return;
  }
  if (route.kind === 'file') {
    if (tabs.has(route.key)) tabs.activate(route.key);
    else navigate(tabs.homeHashValue(), { replace: true });
    return;
  }
  if (!signedIn() && route.view !== 'all') {
    navigate('#/', { replace: true });
    return;
  }
  tabs.setHomeHash(homeHash(route));
  tabs.activate('home');
  home.show(route);
  sidebar.setRoute(route);
  syncSearch(route);
}

function syncSearch(route) {
  const input = $('search-input');
  if (document.activeElement === input) return;
  input.value = route?.view === 'search' ? route.q : '';
}

// ------------------------------------------------------------------ Signing in and out

async function signIn(options = {}) {
  const ok = await signInDialog(options);
  if (ok) await afterSignIn();
  return ok;
}

let sessionPrompt = null;

/** The server said the session ended: sign in again without losing open work. */
function sessionEnded() {
  sessionPrompt ??= signInDialog({
    message: 'Your session has ended. Sign in again to keep working. Open documents and unsaved changes are kept.',
  }).then(async (ok) => {
    sessionPrompt = null;
    if (ok) await afterSignIn();
    else toast('You are signed out, so changes can’t be saved.', { type: 'warning', action: { label: 'Sign in', onClick: sessionEnded }, timeout: 0 });
  });
  return sessionPrompt;
}

async function afterSignIn() {
  const wasVisitor = app.dataset.auth !== 'true';
  await enterAuthState();
  emit('settings', state.settings);
  for (const pane of tabs.allPanes()) {
    pane.renderToolbar();
    pane.renderSaveState();
    pane.retrySave();
  }
  if (wasVisitor) {
    const lastActive = tabs.restoreTabs();
    const target = pendingRoute || (lastActive ? tabs.hashFor(lastActive) : null);
    pendingRoute = null;
    if (target) navigate(target, { replace: true });
    else applyRoute(currentRoute());
  } else {
    emit('docs-changed');
  }
}

async function saveAll() {
  const results = await Promise.all(tabs.allPanes().map((pane) => (pane.hasUnsaved() ? pane.save({ manual: true }) : true)));
  return results.every(Boolean);
}

// ------------------------------------------------------------------ Top bar

function wireTopbar() {
  $('sidebar-toggle').addEventListener('click', () => {
    const root = document.documentElement;
    const hidden = root.dataset.sidebar === 'hidden';
    if (hidden) delete root.dataset.sidebar;
    else root.dataset.sidebar = 'hidden';
    if (narrowQuery.matches) return; // On a phone it's a drawer: don't remember it as open.
    try {
      localStorage.setItem('mde.sidebar', hidden ? 'shown' : 'hidden');
    } catch {
      // Ignore.
    }
  });
  // The drawer closes after picking something in it, or a tap anywhere else.
  const closeDrawer = () => {
    if (narrowQuery.matches) document.documentElement.dataset.sidebar = 'hidden';
  };
  document.addEventListener('pointerdown', (e) => {
    if (!narrowQuery.matches || document.documentElement.dataset.sidebar === 'hidden') return;
    if (e.target.closest?.('#sidebar, #sidebar-toggle, .menu, .popover, dialog')) return;
    closeDrawer();
  }, true);
  $('sidebar').addEventListener('click', (e) => {
    if (e.target.closest('a[href]')) closeDrawer();
  });
  narrowQuery.addEventListener('change', () => {
    if (narrowQuery.matches) closeDrawer();
    else if (localStorageValue('mde.sidebar') !== 'hidden') delete document.documentElement.dataset.sidebar;
  });
  $('new-button').addEventListener('click', (e) => {
    openMenu(e.currentTarget, [
      { label: 'Markdown document', icon: 'markdown', onClick: () => createDocument('markdown') },
      { label: 'Text document', icon: 'text', onClick: () => createDocument('text') },
      { label: 'Code file…', icon: 'fileCode', onClick: () => createDocument('code') },
      'sep',
      { label: 'Folder…', icon: 'folderPlus', onClick: () => createFolder(currentFolderId()) },
      'sep',
      { label: 'Import a folder…', icon: 'folderInput', onClick: () => import('./importer.js').then((m) => m.importFolder()) },
      { label: 'Import a .zip file…', icon: 'archive', onClick: () => import('./importer.js').then((m) => m.importZip()) },
    ], { align: 'end' });
  });
  $('open-button').addEventListener('click', () => $('file-input').click());
  $('settings-button').addEventListener('click', () => openSettings());
  $('signin-button').addEventListener('click', () => signIn());
  $('account-button').addEventListener('click', (e) => openAccountMenu(e.currentTarget, {
    onSettings: () => openSettings(),
    saveAll,
  }));
}

function currentFolderId() {
  const route = currentRoute();
  return route.kind === 'home' && route.view === 'folder' ? route.id : null;
}

/** Ask for a code file's name ("main.py"). A Markdown or .txt name makes that kind of document. */
async function askCodeName() {
  const name = await promptDialog({
    title: 'New code file',
    label: 'File name',
    placeholder: 'main.py',
    confirmLabel: 'Create',
    hint: 'The extension picks the highlighting, and you can change the language later. Code is only shown and edited here; it never runs.',
    maxLength: 200,
    validate: (text) => {
      if (!text) return 'Type a file name, such as main.py.';
      if (/[\\/]/.test(text)) return 'A file name can’t contain / or \\.';
      return null;
    },
  });
  if (!name) return null;
  const type = typeForName(name);
  return type === 'code' ? { type, title: name } : { type, title: stripExt(name) || name };
}

async function createDocument(type, folderId = undefined) {
  const folder = folderId === undefined ? currentFolderId() : folderId;
  let title = null;
  if (type === 'code') {
    const picked = await askCodeName();
    if (!picked) return;
    ({ type, title } = picked);
  }
  try {
    const body = { type, content: '', folder_id: folder };
    if (title) body.title = title;
    const res = await api.post('document.create', body);
    emit('docs-changed');
    refreshLibrary().catch(() => {});
    focusDocId = res.document.id;
    navigate(docHash(res.document.id));
  } catch (err) {
    errorToast(err, 'The document could not be created.');
  }
}

function wireSearch() {
  const input = $('search-input');
  const run = () => {
    const q = input.value;
    const route = currentRoute();
    const inSearch = route.kind === 'home' && route.view === 'search';
    if (q.trim()) navigate(`#/search?q=${encodeURIComponent(q)}`, { replace: inSearch });
    else if (inSearch) navigate('#/', { replace: true });
  };
  const runSoon = debounce(run, 250);
  input.addEventListener('input', runSoon);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      runSoon.cancel();
      run();
    } else if (e.key === 'Escape') {
      input.value = '';
      runSoon.cancel();
      run();
      input.blur();
    }
  });
}

// ------------------------------------------------------------------ Opening files from the computer

async function openFiles(fileList) {
  const files = [...fileList];
  for (const file of files.slice(0, 20)) {
    try {
      tabs.openLocal(await readLocalFile(file, state.limits.document));
    } catch (err) {
      toast(err.message, { type: 'error', timeout: 8000 });
    }
  }
  if (files.length > 20) toast('Only the first 20 files were opened.', { type: 'warning' });
}

function wireFiles() {
  const input = $('file-input');
  input.addEventListener('change', () => {
    const files = [...input.files];
    input.value = '';
    openFiles(files);
  });

  const overlay = $('drop-overlay');
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  const overImageTarget = (e) => !!e.target?.closest?.('.doc-content.takes-images');
  const onlyImages = (e) => {
    const items = [...(e.dataTransfer?.items || [])];
    return items.length > 0 && items.every((item) => item.kind === 'file' && item.type.startsWith('image/'));
  };
  const hide = () => {
    depth = 0;
    overlay.hidden = true;
  };

  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    depth++;
    overlay.hidden = onlyImages(e) && overImageTarget(e);
  });
  window.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    const editorTakesIt = onlyImages(e) && overImageTarget(e);
    overlay.hidden = editorTakesIt;
    if (!editorTakesIt) e.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0 || !e.relatedTarget) hide();
  });
  // Capture phase: decide before the editors see the drop.
  window.addEventListener('drop', (e) => {
    hide();
    if (!hasFiles(e)) return;
    const files = [...e.dataTransfer.files];
    if (files.length && files.every(isImageFile) && overImageTarget(e)) return; // The editor adds the images.
    e.preventDefault();
    e.stopPropagation();
    // Folders and .zip files (and many files at once) are imported, or opened with their
    // pictures. The entries can only be read during the drop event itself.
    const entries = [...(e.dataTransfer.items || [])]
      .filter((item) => item.kind === 'file')
      .map((item) => item.webkitGetAsEntry?.())
      .filter(Boolean);
    if (entries.some((entry) => entry.isDirectory) || files.some((f) => /\.zip$/i.test(f.name)) || files.length > 20) {
      import('./importer.js').then((m) => m.importDropped(entries, files)).catch((err) => errorToast(err));
      return;
    }
    if (files.length && files.every(isImageFile)) {
      toast(signedIn() ? 'To add images, open a Markdown document in Edit or Source view and drop them there.' : 'Pictures can’t be opened as documents. Drop Markdown, text or code files.', { type: 'warning' });
      return;
    }
    openFiles(files);
  }, true);
  // Never let the browser navigate away to a dropped file.
  window.addEventListener('drop', (e) => {
    if (hasFiles(e) && !e.defaultPrevented) e.preventDefault();
  });
  window.addEventListener('dragend', hide);

  // Paste onto the page (not into an editor or a field) to open what is on the clipboard: text
  // or a web page's formatted text as a new Markdown document, files as files from the computer.
  document.addEventListener('paste', (e) => {
    if (e.defaultPrevented || isEditable(e.target) || isEditable(document.activeElement)) return;
    if (document.querySelector('dialog[open], .menu, .popover')) return;
    const data = e.clipboardData;
    if (!data) return;
    const files = [...data.files];
    if (files.length) {
      e.preventDefault();
      if (files.every(isImageFile)) {
        toast('Pictures can’t be opened as documents. Paste text, or Markdown, text or code files.', { type: 'warning' });
      } else {
        openFiles(files);
      }
      return;
    }
    const plain = data.getData('text/plain');
    const html = data.getData('text/html');
    if (!plain.trim() && !html.trim()) return;
    e.preventDefault();
    openPasted(plain, html).catch((err) => errorToast(err, 'The pasted text could not be opened.'));
  });
}

let pastedCount = 0;

/** Pasted text as a new Markdown document from the computer (nothing is uploaded until saved). */
async function openPasted(plain, html) {
  let markdown = plain;
  if (html) {
    const { htmlToMarkdown, richHtml } = await import('./paste.js');
    const rich = richHtml(html);
    if (rich) markdown = (await htmlToMarkdown(rich)) || plain;
  }
  const content = toLf(markdown);
  if (!content.trim()) return;
  const size = new Blob([content]).size;
  if (size > state.limits.document) {
    toast('The pasted text is too long to open as a document.', { type: 'error' });
    return;
  }
  const title = pastedTitle(content) || `Pasted text${++pastedCount > 1 ? ` ${pastedCount}` : ''}`;
  tabs.openLocal({
    name: fileNameFor(title, 'md'),
    title,
    type: 'markdown',
    ext: 'md',
    language: null,
    content,
    eol: 'lf',
    mixedEol: false,
    encoding: 'utf-8',
    size,
    pasted: true,
  });
}

/** A title from the first heading, or else the first line, of pasted Markdown. */
function pastedTitle(text) {
  const heading = /^#{1,6}[ \t]+(.+?)[ \t#]*$/m.exec(text);
  const line = heading ? heading[1] : (text.split('\n').find((l) => l.trim()) || '');
  const clean = line
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~#>|]+/g, '')
    .replace(/^\s*(?:[-+]|\d+[.)])\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > 60 ? `${clean.slice(0, 59).trimEnd()}…` : clean;
}

// ------------------------------------------------------------------ Keys and window events

function wireKeyboard() {
  document.addEventListener('keydown', (e) => {
    const key = e.key.toLowerCase();
    if (modKey(e) && !e.altKey && !e.shiftKey && key === 's') {
      e.preventDefault();
      const pane = tabs.activePane();
      if (pane?.editable) {
        pane.save({ manual: true });
      } else if (pane?.kind === 'local' && signedIn()) {
        pane.saveToLibrary();
      }
      return;
    }
    if (modKey(e) && !e.altKey && !e.shiftKey && key === 'o') {
      e.preventDefault();
      $('file-input').click();
      return;
    }
    // Find and replace in the open document, also when the cursor isn't in the text. In the Read
    // view the browser's own find works as usual.
    if (modKey(e) && !e.altKey && !e.shiftKey && key === 'f' && !e.defaultPrevented) {
      const pane = tabs.activePane();
      const mode = pane?.editor?.mode;
      if (pane?.editor && mode !== 'read' && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        pane.openSearch();
      }
      return;
    }
    if (modKey(e) && !e.altKey && !e.shiftKey && key === 'p') {
      const pane = tabs.activePane();
      if (pane) {
        e.preventDefault();
        pane.print();
      }
      return;
    }
    if (e.key === '/' && !modKey(e) && !e.altKey && signedIn()
      && !isEditable(document.activeElement) && !document.querySelector('dialog[open]')) {
      e.preventDefault();
      $('search-input').focus();
    }
  });
}

function wireWindow() {
  window.addEventListener('beforeunload', (e) => {
    if (tabs.allPanes().some((pane) => pane.hasUnsaved())) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      for (const pane of tabs.allPanes()) {
        if (pane.changed && pane.saveState === 'dirty') pane.save();
      }
      return;
    }
    // Back on this tab: the library may have changed in another tab or on another device.
    if (signedIn()) {
      refreshLibrary().catch(() => {});
      emit('docs-changed');
    }
  });
  window.addEventListener('online', () => {
    for (const pane of tabs.allPanes()) pane.retrySave();
  });
}
