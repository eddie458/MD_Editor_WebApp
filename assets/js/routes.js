// Hash routes, so the app works from any folder on any server without rewrite rules.
//   #/                 all documents        #/folder/12   a folder
//   #/favorites #/recent #/unfiled #/trash  #/tag/5       a tag
//   #/search?q=words   search results       #/doc/34      an open document
//   #/doc/34?L=10-20   lines 10 to 20 of a text or code document, highlighted
//   #/file/3           a file opened from the computer (only while the page is open)

let handler = null;

export function setRouteHandler(fn) {
  handler = fn;
  window.addEventListener('hashchange', () => handler?.(parseHash(location.hash)));
}

export function currentRoute() {
  return parseHash(location.hash);
}

export function parseHash(hash) {
  const raw = String(hash || '').replace(/^#\/?/, '');
  const [path, query = ''] = raw.split('?');
  const parts = path.split('/').filter(Boolean);
  const id = Number(parts[1]) || 0;
  switch (parts[0]) {
    case 'doc': {
      const lines = /^(\d+)(?:-(\d+))?$/.exec(new URLSearchParams(query).get('L') || '');
      const from = lines ? Number(lines[1]) : 0;
      return { kind: 'doc', id, lines: lines ? { from, to: Math.max(from, Number(lines[2] || from)) } : null };
    }
    case 'file':
      return { kind: 'file', key: `local:${id}` };
    case 'favorites':
    case 'recent':
    case 'unfiled':
    case 'trash':
      return { kind: 'home', view: parts[0] };
    case 'folder':
      return { kind: 'home', view: 'folder', id };
    case 'tag':
      return { kind: 'home', view: 'tag', id };
    case 'search':
      return { kind: 'home', view: 'search', q: new URLSearchParams(query).get('q') || '' };
    default:
      return { kind: 'home', view: 'all' };
  }
}

export function homeHash(route) {
  switch (route.view) {
    case 'folder':
    case 'tag':
      return `#/${route.view}/${route.id}`;
    case 'search':
      return `#/search?q=${encodeURIComponent(route.q || '')}`;
    case 'all':
    case undefined:
      return '#/';
    default:
      return `#/${route.view}`;
  }
}

export function docHash(id, lines = null) {
  if (!lines) return `#/doc/${id}`;
  return `#/doc/${id}?L=${lines.from}${lines.to > lines.from ? `-${lines.to}` : ''}`;
}

export function fileHash(key) {
  return `#/file/${String(key).replace('local:', '')}`;
}

/** Go to a route. `replace` swaps the current history entry instead of adding one. */
export function navigate(hash, { replace = false } = {}) {
  const same = location.hash === hash || (hash === '#/' && (location.hash === '' || location.hash === '#'));
  if (same || replace) {
    if (!same) history.replaceState(history.state, '', hash);
    handler?.(parseHash(hash));
    return;
  }
  location.hash = hash;
}
