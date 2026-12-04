// Shared app state and a tiny event bus.
import { api } from './api.js';

/** The same defaults as app/Settings.php, used before sign-in. */
export const DEFAULT_SETTINGS = {
  'markdown.font_family': 'system',
  'markdown.font_size': 17,
  'markdown.line_height': 1.7,
  'markdown.default_mode': 'visual',
  'text.font_family': 'jetbrains-mono',
  'text.font_size': 15,
  'text.line_height': 1.6,
  'text.wrap': true,
  'text.line_numbers': true,
  'code.font_family': 'jetbrains-mono',
  'code.font_size': 14,
  'code.line_height': 1.55,
  'code.wrap': false,
  'code.line_numbers': true,
  'code.tab_size': 4,
  'code.indent': 'spaces',
  'code.whitespace': false,
  'code.ligatures': false,
  'autosave.delay': 3,
};

export const state = {
  session: null,
  settings: { ...DEFAULT_SETTINGS },
  limits: { upload: 2 * 1024 * 1024, document: 10 * 1024 * 1024 },
  library: { folders: [], tags: [], counts: { all: 0, favorites: 0, unfiled: 0, trash: 0 } },
};

const bus = new EventTarget();

export function on(type, fn) {
  const listener = (e) => fn(e.detail);
  bus.addEventListener(type, listener);
  return () => bus.removeEventListener(type, listener);
}

export function emit(type, detail) {
  bus.dispatchEvent(new CustomEvent(type, { detail }));
}

export function signedIn() {
  return !!state.session?.authenticated;
}

export function applySession(session) {
  state.session = session;
  state.settings = { ...DEFAULT_SETTINGS, ...(session.settings || {}) };
  if (session.limits) state.limits = session.limits;
}

export async function refreshLibrary() {
  const data = await api.get('library');
  state.library = { folders: data.folders, tags: data.tags, counts: data.counts };
  emit('library', state.library);
  return state.library;
}

export function folderById(id) {
  return state.library.folders.find((f) => f.id === id) || null;
}

/** The folder and its parents, top first. */
export function folderPath(id) {
  const path = [];
  const seen = new Set();
  let folder = id ? folderById(id) : null;
  while (folder && !seen.has(folder.id)) {
    seen.add(folder.id);
    path.unshift(folder);
    folder = folder.parent_id ? folderById(folder.parent_id) : null;
  }
  return path;
}

export function folderChildren(parentId) {
  return state.library.folders.filter((f) => (f.parent_id ?? null) === (parentId ?? null));
}

/** Every folder in tree order, with its depth. */
export function folderTree() {
  const out = [];
  const walk = (parentId, depth) => {
    for (const folder of folderChildren(parentId)) {
      out.push({ folder, depth });
      walk(folder.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export function tagById(id) {
  return state.library.tags.find((t) => t.id === id) || null;
}

export function tagByName(name) {
  const lower = String(name).toLowerCase();
  return state.library.tags.find((t) => t.name.toLowerCase() === lower) || null;
}

/** Small wrapper around localStorage that never throws. */
export const store = {
  get(key, fallback = null) {
    try {
      const raw = localStorage.getItem(`mde.${key}`);
      return raw === null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`mde.${key}`, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(`mde.${key}`);
    } catch {
      // Ignore.
    }
  },
};
