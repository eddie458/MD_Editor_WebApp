// Small DOM helpers shared by the whole app: elements, toasts, menus, popovers and dialogs.
import { icon } from './icons.js';

export const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const modName = isMac ? '⌘' : 'Ctrl';

/** The platform's command key: Cmd on a Mac, Ctrl elsewhere. */
export function modKey(e) {
  return isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

/**
 * Create an element. Props: class, text, dataset, style (object), on<Event> handlers,
 * and any other attribute (true adds an empty attribute; null/false skip it).
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === 'class') el.className = value;
      else if (key === 'text') el.textContent = value;
      else if (key === 'dataset') Object.assign(el.dataset, value);
      else if (key === 'style' && typeof value === 'object') {
        // Custom properties (--name) need setProperty.
        for (const [name, v] of Object.entries(value)) {
          if (name.startsWith('--')) el.style.setProperty(name, v);
          else el.style[name] = v;
        }
      }
      else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
      else if (key === 'value' && 'value' in el) el.value = value;
      else if (key === 'checked' && 'checked' in el) el.checked = !!value;
      else el.setAttribute(key, value === true ? '' : String(value));
    }
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : String(child));
  }
  return el;
}

export function debounce(fn, ms) {
  let timer = null;
  let pending = null;
  const run = () => {
    const args = pending;
    pending = null;
    clearTimeout(timer);
    fn(...args);
  };
  const wrapped = (...args) => {
    pending = args;
    clearTimeout(timer);
    timer = setTimeout(run, ms);
  };
  wrapped.cancel = () => {
    pending = null;
    clearTimeout(timer);
  };
  /** Run now if a call is waiting. */
  wrapped.flush = () => {
    if (pending) run();
  };
  return wrapped;
}

export function isEditable(el) {
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function formatNumber(n) {
  return new Intl.NumberFormat().format(n);
}

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

/** "just now", "5 minutes ago", "yesterday", then a short date. */
export function formatRelative(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  const seconds = (date.getTime() - Date.now()) / 1000;
  const abs = Math.abs(seconds);
  if (abs < 45) return 'just now';
  if (abs < 3600) return rtf.format(Math.round(seconds / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(seconds / 3600), 'hour');
  if (abs < 86400 * 6) return rtf.format(Math.round(seconds / 86400), 'day');
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: sameYear ? undefined : 'numeric' });
}

export function formatDateTime(iso) {
  return iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
}

/** Text with search-match markers (U+E000 … U+E001) as a fragment with <mark> elements. */
export function markedText(text) {
  const frag = document.createDocumentFragment();
  const parts = String(text).split(/|/);
  // Even parts are plain text, odd parts were between the markers.
  parts.forEach((part, i) => {
    if (!part) return;
    frag.append(i % 2 ? h('mark', { text: part }) : document.createTextNode(part));
  });
  return frag;
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = h('textarea', { style: { position: 'fixed', opacity: '0' } });
    area.value = text;
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

// ------------------------------------------------------------------ Toasts

/**
 * Where a toast goes: the page's toast area, or one inside the dialog on top while a dialog
 * is open, because an open dialog covers the rest of the page and makes it unclickable.
 */
function toastArea() {
  const open = [...document.querySelectorAll('dialog[open]')].filter((d) => d.matches(':modal'));
  const top = open[open.length - 1];
  if (!top) return document.getElementById('toasts');
  let area = [...top.children].find((el) => el.classList.contains('toasts'));
  if (!area) {
    area = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    top.append(area);
  }
  return area;
}

export function toast(message, { type = 'info', action = null, timeout = 5000 } = {}) {
  const root = toastArea();
  const el = h('div', { class: `toast ${type}`, role: type === 'error' ? 'alert' : null },
    h('span', { class: 'toast-text', text: message }));
  let timer = null;
  const close = () => {
    clearTimeout(timer);
    el.remove();
  };
  if (action) {
    el.append(h('button', {
      type: 'button',
      class: 'btn btn-small',
      text: action.label,
      onClick: () => {
        close();
        action.onClick();
      },
    }));
  }
  el.append(h('button', { type: 'button', class: 'icon-btn icon-btn-small', 'aria-label': 'Dismiss', onClick: close }, icon('x', 14)));
  root.append(el);
  while (root.children.length > 4) root.firstElementChild.remove();
  if (timeout) {
    // The countdown pauses while the pointer or keyboard focus is on the toast.
    const start = () => { clearTimeout(timer); timer = setTimeout(close, timeout); };
    const pause = () => clearTimeout(timer);
    el.addEventListener('pointerenter', pause);
    el.addEventListener('pointerleave', start);
    el.addEventListener('focusin', pause);
    el.addEventListener('focusout', start);
    start();
  }
  return { close, el };
}

export function errorToast(err, prefix = '') {
  const message = err?.message || String(err);
  return toast(prefix ? `${prefix} ${message}` : message, { type: 'error', timeout: 8000 });
}

// ------------------------------------------------------------------ Floating layers

let openLayer = null;

/** Close the open menu or popover, if any. */
export function closeLayers() {
  openLayer?.close();
}

function placeLayer(layer, anchor, align) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const rect = anchor instanceof Element
    ? anchor.getBoundingClientRect()
    : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y };
  const width = layer.offsetWidth;
  const height = layer.offsetHeight;
  let left = align === 'end' ? rect.right - width : rect.left;
  left = Math.max(8, Math.min(left, vw - width - 8));
  let top = rect.bottom + 4;
  if (top + height > vh - 8 && rect.top - height - 4 > 8) top = rect.top - height - 4;
  top = Math.max(8, Math.min(top, vh - height - 8));
  layer.style.left = `${Math.round(left)}px`;
  layer.style.top = `${Math.round(top)}px`;
}

function showLayer(layer, anchor, { align = 'start', onClose, focus = true } = {}) {
  closeLayers();
  document.body.append(layer);
  placeLayer(layer, anchor, align);
  const anchorEl = anchor instanceof Element ? anchor : null;
  anchorEl?.setAttribute('aria-expanded', 'true');

  const onPointer = (e) => {
    if (!layer.contains(e.target) && !(anchorEl && anchorEl.contains(e.target))) close();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
      anchorEl?.focus();
    }
  };
  const onViewport = (e) => {
    if (e.type === 'scroll' && layer.contains(e.target)) return;
    close();
  };
  // The click that opened the layer is still being dispatched; listen from the next tick.
  setTimeout(() => {
    if (!layer.isConnected) return;
    document.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('resize', onViewport);
    window.addEventListener('scroll', onViewport, true);
  });
  document.addEventListener('keydown', onKey, true);

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener('pointerdown', onPointer, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onViewport);
    window.removeEventListener('scroll', onViewport, true);
    anchorEl?.setAttribute('aria-expanded', 'false');
    layer.remove();
    if (openLayer === handle) openLayer = null;
    onClose?.();
  }
  const handle = { close, el: layer };
  openLayer = handle;
  if (focus) {
    const first = layer.querySelector('[role^="menuitem"]:not(:disabled), button:not(:disabled), input, select');
    (first || layer).focus({ preventScroll: true });
  }
  return handle;
}

/**
 * A dropdown menu. Items: { label, icon, hint, onClick, danger, disabled, checked } or 'sep'
 * or { heading } or { note } (small print). An item with `submenu: [...]` opens that list in
 * place, with a Back row (→ and ← keys work too). `anchor` is an element or a {x, y} point.
 */
export function openMenu(anchor, items, options = {}) {
  const menu = h('div', { class: 'menu', role: 'menu', tabindex: '-1' });
  const stack = [];
  let handle = null;

  const render = (list, title = null) => {
    menu.replaceChildren();
    if (title !== null) {
      const back = h('button', { type: 'button', class: 'menu-item menu-back', role: 'menuitem', tabindex: '-1' },
        icon('chevronLeft'), h('span', { class: 'menu-item-label', text: title }));
      back.addEventListener('click', goBack);
      menu.append(back, h('div', { class: 'menu-sep', role: 'separator' }));
    }
    for (const item of list) {
      if (!item) continue;
      if (item === 'sep') {
        if (menu.lastElementChild && !menu.lastElementChild.classList.contains('menu-sep')) {
          menu.append(h('div', { class: 'menu-sep', role: 'separator' }));
        }
        continue;
      }
      if (item.heading) {
        menu.append(h('div', { class: 'menu-heading', text: item.heading }));
        continue;
      }
      if (item.note) {
        menu.append(h('p', { class: 'menu-note', text: item.note }));
        continue;
      }
      const radio = item.checked !== undefined;
      const button = h('button', {
        type: 'button',
        class: `menu-item${item.danger ? ' danger' : ''}${item.submenu ? ' has-submenu' : ''}`,
        role: radio ? 'menuitemradio' : 'menuitem',
        'aria-checked': radio ? String(!!item.checked) : null,
        'aria-haspopup': item.submenu ? 'menu' : null,
        disabled: !!item.disabled,
        tabindex: '-1',
      },
      radio ? h('span', { class: 'menu-check', text: item.checked ? '✓' : '' }) : (item.icon ? icon(item.icon) : null),
      h('span', { class: 'menu-item-label', text: item.label }),
      item.hint ? h('span', { class: 'menu-item-hint', text: item.hint }) : null,
      item.submenu ? icon('chevronRight') : null);
      button.addEventListener('click', () => {
        if (item.submenu) {
          openSub(list, title, item);
          return;
        }
        handle.close();
        item.onClick?.();
      });
      button._item = item;
      menu.append(button);
    }
    if (menu.lastElementChild?.classList.contains('menu-sep')) menu.lastElementChild.remove();
  };

  const focusFirst = () => {
    const first = menu.querySelector('.menu-item:not(:disabled):not(.menu-back)') || menu.querySelector('.menu-item:not(:disabled)');
    first?.focus({ preventScroll: true });
  };
  const reposition = () => {
    if (!menu.isConnected) return;
    menu.style.left = '';
    menu.style.top = '';
    placeLayer(menu, anchor, options.align || 'start');
  };
  function openSub(list, title, item) {
    stack.push({ list, title });
    render(item.submenu, item.label);
    reposition();
    focusFirst();
  }
  function goBack() {
    const previous = stack.pop();
    if (!previous) return;
    render(previous.list, previous.title);
    reposition();
    focusFirst();
  }

  render(items);
  menu.addEventListener('keydown', (e) => {
    const buttons = [...menu.querySelectorAll('.menu-item:not(:disabled)')];
    const index = buttons.indexOf(document.activeElement);
    let next = null;
    if (e.key === 'ArrowDown') next = buttons[(index + 1) % buttons.length];
    else if (e.key === 'ArrowUp') next = buttons[(index - 1 + buttons.length) % buttons.length];
    else if (e.key === 'Home') next = buttons[0];
    else if (e.key === 'End') next = buttons[buttons.length - 1];
    else if (e.key === 'ArrowRight' && document.activeElement?._item?.submenu) {
      e.preventDefault();
      document.activeElement.click();
    } else if ((e.key === 'ArrowLeft' || e.key === 'Backspace') && stack.length) {
      e.preventDefault();
      goBack();
    } else if (e.key === 'Tab') handle.close();
    if (next) {
      e.preventDefault();
      next.focus();
    }
  });
  handle = showLayer(menu, anchor, options);
  return handle;
}

export function openPopover(anchor, content, options = {}) {
  const pop = h('div', { class: `popover ${options.className || ''}`, role: 'dialog', tabindex: '-1', 'aria-label': options.label || null }, content);
  return showLayer(pop, anchor, options);
}

// ------------------------------------------------------------------ Dialogs

let dialogCount = 0;

/**
 * A modal dialog. Buttons: { label, value, primary, danger, cancel } or 'spacer'.
 * onSubmit(value, { form, setError }) may return false to keep the dialog open, or a
 * value to resolve with. Resolves with null when cancelled.
 */
export function openDialog({ title, content, buttons = [], wide = false, onSubmit = null, onOpen = null, dismissable = true }) {
  return new Promise((resolve) => {
    const id = `dialog-title-${++dialogCount}`;
    const dlg = h('dialog', { class: `dialog${wide ? ' wide' : ''}`, 'aria-labelledby': id });
    const errorBox = h('p', { class: 'form-error', role: 'alert', hidden: true });
    const form = h('form', { class: 'dialog-form', method: 'dialog', novalidate: true });
    const head = h('div', { class: 'dialog-head' },
      h('h2', { id, text: title }),
      dismissable ? h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close', onClick: () => finish(null) }, icon('x')) : null);
    const body = h('div', { class: 'dialog-body' }, errorBox, content);
    const foot = h('div', { class: 'dialog-foot' });
    buttons.forEach((b, index) => {
      if (b === 'spacer') {
        foot.append(h('span', { class: 'spacer', style: { order: String(index) } }));
        return;
      }
      const cls = `btn${b.primary ? ' btn-primary' : ''}${b.danger ? ' btn-danger' : ''}`;
      const button = h('button', {
        type: b.cancel ? 'button' : 'submit',
        class: cls,
        value: b.value ?? '',
        text: b.label,
        style: { order: String(index) },
        onClick: b.cancel ? () => finish(null) : null,
      });
      // Enter submits with the first submit button in the form, so the main button goes
      // first in the page; `order` keeps the buttons in the order given.
      if (b.primary || b.danger) foot.prepend(button);
      else foot.append(button);
    });
    form.append(head, body, foot);
    dlg.append(form);

    const setError = (message) => {
      errorBox.textContent = message || '';
      errorBox.hidden = !message;
    };
    const setBusy = (busy) => {
      for (const el of form.querySelectorAll('button, input, select, textarea')) {
        if (busy) {
          el.dataset.wasDisabled = el.disabled ? '1' : '';
          el.disabled = true;
        } else {
          el.disabled = el.dataset.wasDisabled === '1';
        }
      }
    };

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const value = e.submitter?.value ?? buttons.find((b) => b && b.primary)?.value ?? '';
      if (!onSubmit) {
        finish(value);
        return;
      }
      // Let the browser check required fields and lengths first.
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }
      setError('');
      setBusy(true);
      let result;
      try {
        result = await onSubmit(value, { form, setError });
      } catch (err) {
        setError(err?.message || String(err));
        result = false;
      }
      setBusy(false);
      if (result === false) return;
      finish(result === undefined || result === true ? value : result);
    });
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      if (dismissable) finish(null);
    });

    let done = false;
    function finish(value) {
      if (done) return;
      done = true;
      dlg.close();
      dlg.remove();
      resolve(value);
    }

    closeLayers();
    document.body.append(dlg);
    dlg.showModal();
    onOpen?.(dlg, { setError });
  });
}

/**
 * A dialog that shows how far a long task is (importing, exporting), with a Stop button when
 * `onStop` is given. Esc doesn't close it halfway. Returns { set(done, total, label, detail), close }.
 */
export function progressDialog({ title, onStop = null }) {
  const id = `dialog-title-${++dialogCount}`;
  const label = h('p', { class: 'progress-label', text: 'Getting ready…' });
  const bar = h('progress', { class: 'progress-bar', max: '1', value: '0' });
  const detail = h('p', { class: 'progress-detail muted' });
  const stop = onStop ? h('button', {
    type: 'button',
    class: 'btn',
    text: 'Stop',
    onClick: () => {
      stop.disabled = true;
      stop.textContent = 'Stopping…';
      onStop();
    },
  }) : null;
  const dlg = h('dialog', { class: 'dialog progress-dialog', 'aria-labelledby': id },
    h('div', { class: 'dialog-form' },
      h('div', { class: 'dialog-head' }, h('h2', { id, text: title })),
      h('div', { class: 'dialog-body' }, label, bar, detail),
      stop ? h('div', { class: 'dialog-foot' }, stop) : h('div', { class: 'dialog-foot' })));
  dlg.addEventListener('cancel', (e) => e.preventDefault());
  closeLayers();
  document.body.append(dlg);
  dlg.showModal();
  return {
    set(done, total, text, more = '') {
      label.textContent = text;
      bar.max = Math.max(1, total);
      bar.value = Math.min(done, total);
      detail.textContent = more;
    },
    close() {
      dlg.close();
      dlg.remove();
    },
  };
}

/**
 * A full-window dialog for bigger tools (version history, compare). `toolbar` goes in the
 * header beside the title. Esc closes it, unless it only closed a menu. Returns
 * { el, body, setTitle, close }; `onClose` runs once when it closes.
 */
export function openScreen({ title, className = '', content = null, toolbar = null, onClose = null }) {
  const id = `screen-title-${++dialogCount}`;
  const heading = h('h2', { id, text: title });
  const body = h('div', { class: 'screen-body' }, content);
  const dlg = h('dialog', { class: `screen ${className}`.trim(), 'aria-labelledby': id },
    h('div', { class: 'screen-head' },
      heading,
      toolbar ? h('div', { class: 'screen-tools' }, toolbar) : null,
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close', title: 'Close (Esc)', onClick: () => close() }, icon('x'))),
    body);
  // Esc closes an open menu first; the dialog stays.
  let layerOpen = false;
  const onKey = (e) => {
    if (e.key === 'Escape') layerOpen = !!document.querySelector('.menu, .popover');
  };
  window.addEventListener('keydown', onKey, true);
  dlg.addEventListener('cancel', (e) => {
    e.preventDefault();
    if (layerOpen) {
      layerOpen = false;
      return;
    }
    close();
  });
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    window.removeEventListener('keydown', onKey, true);
    closeLayers();
    dlg.close();
    dlg.remove();
    onClose?.();
  }
  closeLayers();
  document.body.append(dlg);
  dlg.showModal();
  return { el: dlg, body, setTitle: (text) => { heading.textContent = text; }, close };
}

export async function confirmDialog({ title, message, confirmLabel = 'OK', cancelLabel = 'Cancel', danger = false }) {
  const content = typeof message === 'string' ? h('p', { text: message }) : message;
  const result = await openDialog({
    title,
    content,
    buttons: [
      { label: cancelLabel, cancel: true },
      { label: confirmLabel, value: 'ok', primary: !danger, danger },
    ],
  });
  return result === 'ok';
}

/** Ask for one line of text. Resolves with the text, or null when cancelled. */
export async function promptDialog({ title, label, value = '', placeholder = '', confirmLabel = 'Save', hint = '', maxLength = 200, validate = null, submit = null }) {
  const input = h('input', { type: 'text', value, placeholder, maxlength: String(maxLength), required: true, autocomplete: 'off', spellcheck: 'false' });
  const fieldId = `prompt-${++dialogCount}`;
  input.id = fieldId;
  const content = h('div', { class: 'field' },
    h('label', { for: fieldId, text: label }),
    input,
    hint ? h('p', { class: 'hint', text: hint }) : null);
  const result = await openDialog({
    title,
    content,
    buttons: [
      { label: 'Cancel', cancel: true },
      { label: confirmLabel, value: 'ok', primary: true },
    ],
    onOpen: () => {
      input.focus();
      input.select();
    },
    onSubmit: async (_, { setError }) => {
      const text = input.value.trim();
      const problem = validate ? validate(text) : (text ? null : 'This cannot be empty.');
      if (problem) {
        setError(problem);
        input.focus();
        return false;
      }
      if (submit) {
        try {
          await submit(text);
        } catch (err) {
          setError(err.message);
          return false;
        }
      }
      return { text };
    },
  });
  return result ? result.text : null;
}
