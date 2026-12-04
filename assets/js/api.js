// Talks to the PHP API at api/?a=<action>. Reads use GET; changes use POST with the
// session's CSRF token in the X-CSRF-Token header.

export class ApiError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

let csrfToken = null;
let signedOutHandler = null;

export function setCsrf(token) {
  csrfToken = token || null;
}

/** Called when the server says the session ended (HTTP 401 signed_out). */
export function onSignedOut(fn) {
  signedOutHandler = fn;
}

const BASE = new URL('api/', document.baseURI);

function urlFor(action, params) {
  const url = new URL(BASE);
  url.searchParams.set('a', action);
  for (const [key, value] of Object.entries(params || {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  }
  return url;
}

async function send(action, { method = 'GET', params = null, body = null, form = null, retry = true, keepalive = false } = {}) {
  const headers = { Accept: 'application/json' };
  let payload;
  if (method === 'POST') {
    if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
    if (form) {
      payload = form;
    } else {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body ?? {});
    }
  }

  let response;
  try {
    response = await fetch(urlFor(action, params), {
      method,
      headers,
      body: payload,
      credentials: 'same-origin',
      cache: 'no-store',
      keepalive: keepalive && !form,
    });
  } catch {
    throw new ApiError(0, 'offline', 'Can’t reach the server. Check your internet connection.');
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    // Not JSON: a web server error page, for example.
  }
  if (data && data.ok) return data;

  const error = data && data.error;
  if (!error) {
    if (response.status === 413) {
      throw new ApiError(413, 'too_large', 'That is bigger than the server accepts.');
    }
    throw new ApiError(response.status, 'bad_response', `The server sent an unexpected answer (HTTP ${response.status}).`);
  }
  const { code, message, ...extra } = error;

  if (code === 'bad_csrf' && retry && method === 'POST') {
    // The session expired or was replaced (for example after signing in elsewhere):
    // get a fresh token and try once more.
    try {
      const fresh = await send('csrf', { retry: false });
      setCsrf(fresh.csrf);
    } catch {
      // Fall through to the retry, which reports the real problem.
    }
    return send(action, { method, params, body, form, retry: false, keepalive });
  }
  if (response.status === 401 && code === 'signed_out') signedOutHandler?.();
  throw new ApiError(response.status, code, message, extra);
}

export const api = {
  get: (action, params) => send(action, { params }),
  post: (action, body, options = {}) => send(action, { method: 'POST', body, ...options }),
  upload: (action, form) => send(action, { method: 'POST', form }),
};
