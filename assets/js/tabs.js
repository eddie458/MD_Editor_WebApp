// The tab bar: the library (or start screen) first, then one tab per open document.
// Which tab shows is decided by the URL (routes.js); clicking a tab changes the URL.
import { DocumentPane } from './doc.js';
import { on, signedIn, store } from './state.js';
import { errorToast, h, openDialog } from './ui.js';
import { icon } from './icons.js';
import { docHash, fileHash, navigate } from './routes.js';
import { badgeFor } from './languages.js';
import { isFullscreen, toggleFullscreen } from './fullscreen.js';

const tabs = []; // { key, kind: 'doc' | 'local', id, title, type, pane, loading }
let activeKey = 'home';
let bar = null;
let panesEl = null;
let home = null;
let loadingEl = null;
let lastHomeHash = '#/';

export function initTabs({ tabbar, panes, homeView }) {
  bar = tabbar;
  panesEl = panes;
  home = homeView;
  bar.setAttribute('role', 'tablist');
  loadingEl = h('div', { class: 'loading-screen pane-loading', hidden: true },
    h('span', { class: 'spinner', 'aria-hidden': 'true' }), 'Opening…');
  panesEl.append(loadingEl);

  on('doc-updated', (meta) => {
    const tab = find(`doc:${meta.id}`);
    if (tab && tab.title !== meta.title) {
      tab.title = meta.title;
      render();
      persist();
    }
  });
  on('doc-trashed', (doc) => forceClose(`doc:${doc.id}`));
  on('doc-purged', (doc) => forceClose(`doc:${doc.id}`));
  on('doc-restored', (doc) => {
    const tab = find(`doc:${doc.id}`);
    if (tab?.pane?.trashed) reload(tab.key);
  });
  on('reload-doc', (key) => reload(key));
  on('close-tab', (key) => closeTab(key));
  on('replace-tab', ({ key, id }) => replaceTab(key, id));
  on('replace-local', ({ key, file }) => replaceLocal(key, file));
  render();
}

function find(key) {
  return tabs.find((t) => t.key === key) || null;
}

export function has(key) {
  return !!find(key);
}

export function activePane() {
  return find(activeKey)?.pane || null;
}

export function allPanes() {
  return tabs.map((t) => t.pane).filter(Boolean);
}

export function homeHashValue() {
  return lastHomeHash;
}

export function setHomeHash(hash) {
  lastHomeHash = hash;
}

export function hashFor(key) {
  if (key === 'home') return lastHomeHash;
  const tab = find(key);
  if (!tab) return lastHomeHash;
  return tab.kind === 'doc' ? docHash(tab.id) : fileHash(tab.key);
}

/** Show a tab (called by the router). */
export function activate(key) {
  const tab = key === 'home' ? null : find(key);
  if (!tab) key = 'home';
  activeKey = key;
  // Full-screen reading is for a document; the library shows with everything around it.
  if (key === 'home' && isFullscreen()) toggleFullscreen(false);
  home.el.hidden = key !== 'home';
  for (const t of tabs) {
    if (t.pane) t.pane.el.hidden = t.key !== key;
  }
  loadingEl.hidden = !(tab && !tab.pane);
  if (tab?.pane) tab.pane.onShow();
  if (!tab) home.onShow?.();
  document.title = tab ? `${tab.title} — MD Editor` : 'MD Editor';
  render();
  persist();
  if (tab && !tab.pane && tab.kind === 'doc') ensureLoaded(tab);
}

/** Open a library document in a tab (or show its tab) and wait until it is ready. */
export async function openDoc(id) {
  const key = `doc:${id}`;
  let tab = find(key);
  if (!tab) {
    tab = { key, kind: 'doc', id, title: 'Opening…', type: 'markdown', pane: null, loading: null };
    tabs.push(tab);
  }
  activate(key);
  await ensureLoaded(tab);
  return tab.pane;
}

function ensureLoaded(tab) {
  if (tab.pane) return Promise.resolve(tab.pane);
  if (!tab.loading) {
    tab.loading = (async () => {
      try {
        const pane = await DocumentPane.load(tab.id);
        if (!tabs.includes(tab)) {
          pane.destroy();
          return null;
        }
        tab.pane = pane;
        tab.title = pane.title;
        tab.type = pane.type;
        pane.onUpdate(() => {
          tab.title = pane.title;
          if (activeKey === tab.key) document.title = `${tab.title} — MD Editor`;
          render();
        });
        pane.el.hidden = activeKey !== tab.key;
        panesEl.append(pane.el);
        await pane.mount();
        if (activeKey === tab.key) activate(tab.key);
        else render();
        persist();
        return pane;
      } catch (err) {
        const wasActive = activeKey === tab.key;
        removeTab(tab.key);
        if (err.status !== 401) errorToast(err, 'The document could not be opened.');
        if (wasActive) navigate(lastHomeHash, { replace: true });
        else render();
        persist();
        return null;
      } finally {
        tab.loading = null;
      }
    })();
  }
  return tab.loading;
}

/** Show a file from the computer in a new tab. */
export function openLocal(file) {
  const pane = DocumentPane.fromFile(file);
  const tab = { key: pane.key, kind: 'local', id: null, title: pane.title, type: pane.type, pane, loading: null };
  tabs.push(tab);
  pane.onUpdate(() => render());
  panesEl.append(pane.el);
  pane.mount().catch((err) => errorToast(err, 'The file could not be shown.'));
  navigate(fileHash(pane.key));
  return pane;
}

function removeTab(key) {
  const tab = find(key);
  if (!tab) return;
  tabs.splice(tabs.indexOf(tab), 1);
  tab.pane?.destroy();
  if (activeKey === key) activeKey = 'home';
}

function goNextAfter(index) {
  const next = tabs[index] || tabs[index - 1];
  navigate(next ? hashFor(next.key) : lastHomeHash, { replace: true });
}

/** Close a tab, saving first. Resolves false if the user kept it open. */
export async function closeTab(key) {
  const tab = find(key);
  if (!tab) return true;
  const pane = tab.pane;
  if (pane?.hasUnsaved()) {
    const saved = await pane.save({ manual: true });
    if (!saved) {
      const choice = await openDialog({
        title: 'Close without saving?',
        content: h('p', { text: `“${tab.title}” has changes that couldn’t be saved to the server. They stay in this browser, and you’ll be offered them when you open the document again.` }),
        buttons: [{ label: 'Keep it open', cancel: true }, { label: 'Close anyway', value: 'close', danger: true }],
      });
      if (choice !== 'close') return false;
    }
  }
  forceClose(key);
  return true;
}

function forceClose(key) {
  const tab = find(key);
  if (!tab) return;
  const wasActive = activeKey === key;
  const index = tabs.indexOf(tab);
  removeTab(key);
  if (wasActive) goNextAfter(index);
  else render();
  persist();
}

/** Put a library document where another tab was (a saved local file, for example). */
function replaceTab(key, id) {
  const tab = find(key);
  if (!tab) return;
  const index = tabs.indexOf(tab);
  tabs.splice(index, 1);
  tab.pane?.destroy();
  if (!find(`doc:${id}`)) {
    tabs.splice(index, 0, { key: `doc:${id}`, kind: 'doc', id, title: tab.title, type: tab.type, pane: null, loading: null });
  }
  if (activeKey === key) activeKey = 'home';
  navigate(docHash(id), { replace: true });
}

/** Show a file from the computer again in its own tab, read another way (encoding or type). */
function replaceLocal(key, file) {
  const tab = find(key);
  if (!tab || tab.kind !== 'local') return;
  const pane = DocumentPane.fromFile(file);
  tab.pane?.destroy();
  tabs.splice(tabs.indexOf(tab), 1, { key: pane.key, kind: 'local', id: null, title: pane.title, type: pane.type, pane, loading: null });
  pane.onUpdate(() => render());
  panesEl.append(pane.el);
  pane.mount().catch((err) => errorToast(err, 'The file could not be shown.'));
  if (activeKey === key) activeKey = 'home';
  navigate(fileHash(pane.key), { replace: true });
}

async function reload(key) {
  const tab = find(key);
  if (!tab || tab.kind !== 'doc') return;
  tab.pane?.destroy();
  tab.pane = null;
  if (activeKey === key) loadingEl.hidden = false;
  await ensureLoaded(tab);
}

// ------------------------------------------------------------------ Rendering

function tabEl(tab) {
  const isHome = tab.kind === 'home';
  const active = tab.key === activeKey;
  const dirty = !!tab.pane?.hasUnsaved();
  const el = h('div', {
    class: `tab${isHome ? ' tab-home' : ''}${dirty ? ' tab-dirty' : ''}`,
    role: 'tab',
    tabindex: active ? '0' : '-1',
    'aria-selected': String(active),
    title: isHome ? null : `${tab.title}${dirty ? ' (not saved yet)' : ''}`,
    dataset: { key: tab.key },
  },
  isHome ? icon('library', 15) : h('span', { class: 'tab-badge', text: badgeFor(tab) }),
  h('span', { class: 'tab-label', text: tab.title }),
  isHome ? null : h('button', {
    type: 'button',
    class: 'tab-close',
    tabindex: '-1',
    title: 'Close',
    'aria-label': `Close ${tab.title}`,
    onClick: (e) => {
      e.stopPropagation();
      closeTab(tab.key);
    },
  }, icon('x', 14)));

  el.addEventListener('click', () => navigate(hashFor(tab.key)));
  el.addEventListener('mousedown', (e) => {
    if (e.button === 1) e.preventDefault();
  });
  el.addEventListener('auxclick', (e) => {
    if (e.button === 1 && !isHome) closeTab(tab.key);
  });
  el.addEventListener('keydown', (e) => {
    const all = [...bar.querySelectorAll('.tab')];
    const i = all.indexOf(el);
    let target = null;
    if (e.key === 'ArrowRight') target = all[(i + 1) % all.length];
    else if (e.key === 'ArrowLeft') target = all[(i - 1 + all.length) % all.length];
    else if (e.key === 'Home') target = all[0];
    else if (e.key === 'End') target = all[all.length - 1];
    else if (e.key === 'Delete' && !isHome) {
      e.preventDefault();
      closeTab(tab.key);
      return;
    }
    if (target) {
      e.preventDefault();
      target.click();
      requestAnimationFrame(() => bar.querySelector('[aria-selected="true"]')?.focus());
    }
  });
  return el;
}

export function render() {
  if (!bar) return;
  const homeTab = { key: 'home', kind: 'home', title: signedIn() ? 'Library' : 'Start' };
  bar.replaceChildren(tabEl(homeTab), ...tabs.map(tabEl));
  bar.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function persist() {
  if (!signedIn()) return;
  store.set('tabs', {
    open: tabs.filter((t) => t.kind === 'doc').map((t) => ({ id: t.id, title: t.title, type: t.type })),
    active: activeKey.startsWith('doc:') ? activeKey : null,
  });
}

/** Put back the tabs that were open last time (they load when shown). Returns the last active key. */
export function restoreTabs() {
  const saved = store.get('tabs');
  if (!saved || !Array.isArray(saved.open)) return null;
  for (const t of saved.open.slice(0, 30)) {
    const id = Number(t.id);
    if (id > 0 && !find(`doc:${id}`)) {
      tabs.push({ key: `doc:${id}`, kind: 'doc', id, title: String(t.title || 'Document'), type: ['text', 'code'].includes(t.type) ? t.type : 'markdown', pane: null, loading: null });
    }
  }
  render();
  return typeof saved.active === 'string' && find(saved.active) ? saved.active : null;
}
