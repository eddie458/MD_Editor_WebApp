// Signing in and out, the account menu and changing the password.
import { api, setCsrf } from './api.js';
import { applySession, state, store } from './state.js';
import { confirmDialog, h, openDialog, openMenu, toast } from './ui.js';
import { pruneDrafts } from './drafts.js';

let open = null;

/** Show the sign-in dialog. Resolves true once signed in. */
export function signInDialog({ message = '' } = {}) {
  if (open) return open;
  const lastUser = state.session?.user?.username || store.get('last-user', '');
  const username = h('input', { id: 'signin-username', type: 'text', value: lastUser, required: true, autocomplete: 'username', spellcheck: 'false', autocapitalize: 'off' });
  const password = h('input', { id: 'signin-password', type: 'password', required: true, autocomplete: 'current-password' });
  const remember = h('input', { id: 'signin-remember', type: 'checkbox', checked: store.get('remember', false) });
  const content = h('div', {},
    message ? h('p', { class: 'dialog-message', text: message }) : null,
    h('div', { class: 'field' }, h('label', { for: 'signin-username', text: 'Username' }), username),
    h('div', { class: 'field' }, h('label', { for: 'signin-password', text: 'Password' }), password),
    h('label', { class: 'checkbox', for: 'signin-remember' }, remember, 'Keep me signed in on this device for 30 days'));

  open = openDialog({
    title: 'Sign in',
    content,
    buttons: [{ label: 'Cancel', cancel: true }, { label: 'Sign in', value: 'ok', primary: true }],
    onOpen: () => (lastUser ? password : username).focus(),
    onSubmit: async (_, { setError }) => {
      try {
        const token = await api.get('csrf');
        setCsrf(token.csrf);
        const session = await api.post('login', {
          username: username.value.trim(),
          password: password.value,
          remember: remember.checked,
        });
        setCsrf(session.csrf);
        applySession(session);
        store.set('last-user', session.user.username);
        store.set('remember', remember.checked);
        return true;
      } catch (err) {
        setError(err.message);
        password.value = '';
        password.focus();
        return false;
      }
    },
  }).then((result) => {
    open = null;
    return !!result;
  });
  return open;
}

/** Sign out after saving everything that can be saved. */
export async function signOut(saveAll) {
  const saved = await saveAll();
  if (!saved && !(await confirmDialog({
    title: 'Sign out without saving?',
    message: 'Some changes could not be saved to the server. They stay in this browser and are offered again the next time you open those documents.',
    confirmLabel: 'Sign out anyway',
    danger: true,
  }))) return;
  try {
    await api.post('logout', {});
  } catch {
    // The session may already have ended.
  }
  if (saved) pruneDrafts(true);
  location.replace(location.pathname + location.search);
}

export function changePasswordDialog() {
  const field = (id, label, autocomplete) => {
    const input = h('input', { id, type: 'password', required: true, autocomplete });
    return { input, el: h('div', { class: 'field' }, h('label', { for: id, text: label }), input) };
  };
  const current = field('pw-current', 'Current password', 'current-password');
  const next = field('pw-new', 'New password', 'new-password');
  const again = field('pw-again', 'New password again', 'new-password');
  next.input.minLength = 10;
  return openDialog({
    title: 'Change password',
    content: h('div', {}, current.el, next.el, again.el,
      h('p', { class: 'hint', text: 'At least 10 characters. Other devices signed in to this account are signed out.' })),
    buttons: [{ label: 'Cancel', cancel: true }, { label: 'Change password', value: 'ok', primary: true }],
    onOpen: () => current.input.focus(),
    onSubmit: async (_, { setError }) => {
      if (next.input.value !== again.input.value) {
        setError('The two new passwords are not the same.');
        again.input.focus();
        return false;
      }
      await api.post('password', { current: current.input.value, new: next.input.value });
      toast('Password changed.', { type: 'success' });
      return true;
    },
  });
}

export function openAccountMenu(anchor, { onSettings, saveAll }) {
  openMenu(anchor, [
    { heading: `Signed in as ${state.session?.user?.username || ''}` },
    { label: 'Settings', icon: 'sliders', onClick: onSettings },
    { label: 'Change password…', icon: 'key', onClick: () => changePasswordDialog() },
    { label: 'Export everything as .zip…', icon: 'archive', onClick: () => import('./exporter.js').then((m) => m.exportLibrary()) },
    'sep',
    { label: 'Sign out', icon: 'logOut', onClick: () => signOut(saveAll) },
  ], { align: 'end' });
}
