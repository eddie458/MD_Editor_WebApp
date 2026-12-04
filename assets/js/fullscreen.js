// Full-screen reading: the open document alone, without the top bar, the library and the
// tabs. Where the browser allows it the whole screen is used too; elsewhere (an iPhone, for
// example) the page still hides everything around the document.
import { emit } from './state.js';

const root = document.documentElement;

export function isFullscreen() {
  return root.dataset.fullscreen === 'on';
}

function set(on) {
  if (on === isFullscreen()) return;
  if (on) root.dataset.fullscreen = 'on';
  else delete root.dataset.fullscreen;
  emit('fullscreen', on);
}

export async function toggleFullscreen(on = !isFullscreen()) {
  set(on);
  try {
    if (on && root.requestFullscreen && !document.fullscreenElement) {
      // The whole page goes full screen (not just the document), so menus and dialogs still show.
      await root.requestFullscreen({ navigationUI: 'hide' });
    } else if (!on && document.fullscreenElement) {
      await document.exitFullscreen();
    }
  } catch {
    // Not allowed here: the page alone hides what is around the document.
  }
}

// Leaving the browser's full screen (Esc, or the browser's own button) ends full-screen reading.
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement) set(false);
});

// Without the browser's full screen, Esc still ends it when nothing else used the key.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented || !isFullscreen() || document.fullscreenElement) return;
  if (document.querySelector('dialog[open], .menu, .popover')) return;
  set(false);
});
