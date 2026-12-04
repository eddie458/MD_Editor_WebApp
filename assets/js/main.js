// MD Editor in the browser: starts the app and connects the top bar, files, keys and routes.
import { api, onSignedOut, setCsrf } from './api.js';
import { applySession, emit, on, refreshLibrary, signedIn, state } from './state.js';
import { debounce, errorToast, h, isEditable, modKey, openMenu, toast } from './ui.js';
import { icon, setIcon } from './icons.js';
import { initTheme } from './theme.js';
import { readLocalFile } from './files.js';
import { isImageFile } from './images.js';
import { HomeView, Sidebar } from './library.js';
import * as tabs from './tabs.js';
import { currentRoute, docHash, homeHash, navigate, setRouteHandler } from './routes.js';
import { openAccountMenu, signInDialog, signOut } from './auth.js';
import { openSettings } from './settings.js';
import { pruneDrafts } from './drafts.js';
import { createFolder } from './actions.js';

const $ = (id) => document.getElementById(id);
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
  if (!localStorageValue('mde.sidebar') && window.matchMedia('(max-width: 860px)').matches) {
    document.documentElement.dataset.sidebar = 'hidden';
  }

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
    try {
      localStorage.setItem('mde.sidebar', hidden ? 'shown' : 'hidden');
    } catch {
      // Ignore.
    }
  });
  $('new-button').addEventListener('click', (e) => {
    openMenu(e.currentTarget, [
      { label: 'Markdown document', icon: 'markdown', onClick: () => createDocument('markdown') },
      { label: 'Text document', icon: 'text', onClick: () => createDocument('text') },
      'sep',
      { label: 'Folder…', icon: 'folderPlus', onClick: () => createFolder(currentFolderId()) },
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

async function createDocument(type, folderId = undefined) {
  const folder = folderId === undefined ? currentFolderId() : folderId;
  try {
    const res = await api.post('document.create', { type, content: '', folder_id: folder });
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
    if (files.length && files.every(isImageFile)) {
      toast(signedIn() ? 'To add images, open a Markdown document in Edit or Source view and drop them there.' : 'Only Markdown (.md) and text (.txt) files can be opened.', { type: 'warning' });
      return;
    }
    openFiles(files);
  }, true);
  // Never let the browser navigate away to a dropped file.
  window.addEventListener('drop', (e) => {
    if (hasFiles(e) && !e.defaultPrevented) e.preventDefault();
  });
  window.addEventListener('dragend', hide);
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
