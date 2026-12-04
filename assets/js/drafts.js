// Unsaved changes are also kept in this browser until the server has them, so a lost
// connection or a closed tab never loses work.
import { store } from './state.js';

const PREFIX = 'draft.';
const MAX_AGE_DAYS = 30;

export function saveDraft(id, data) {
  return store.set(`${PREFIX}${id}`, { ...data, at: new Date().toISOString() });
}

export function loadDraft(id) {
  const draft = store.get(`${PREFIX}${id}`);
  return draft && typeof draft.content === 'string' ? draft : null;
}

export function clearDraft(id) {
  store.remove(`${PREFIX}${id}`);
}

/** Forget drafts older than a month, and all drafts when `everything` is set (signing out). */
export function pruneDrafts(everything = false) {
  try {
    const limit = Date.now() - MAX_AGE_DAYS * 86400 * 1000;
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(`mde.${PREFIX}`)) continue;
      const draft = store.get(key.slice(4));
      if (everything || !draft || new Date(draft.at).getTime() < limit) localStorage.removeItem(key);
    }
  } catch {
    // Storage not available.
  }
}
