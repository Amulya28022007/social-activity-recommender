// API requests stay same-origin so Vite can proxy /api during development and
// deployments can route /api to the backend without a stale localhost URL.
const API = '';

export async function api(path, options = {}) {
  const url = `${API}/api${path}`;
  const method = (options.method || 'GET').toUpperCase();
  const token = sessionStorage.getItem('nearbyToken');
  const publicActivitiesRead = method === 'GET' && path === '/activities';
  const headers = {
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(token && !publicActivitiesRead ? { Authorization: `Bearer ${token}` } : {}),
    ...options.headers,
  };
  let response;
  try {
    response = await fetch(url, { ...options, method, headers });
  } catch (error) {
    console.error('[Nearby API] Request failed before receiving an HTTP response.', { method, url, message: error.message });
    throw new Error(`${method} ${url} could not connect: ${error.message}`, { cause: error });
  }

  const rawBody = await response.text();
  let body;
  try { body = rawBody ? JSON.parse(rawBody) : {}; }
  catch { body = { responseText: rawBody.slice(0, 1000) }; }
  if (!response.ok) {
    const errorList = Array.isArray(body.errors) ? body.errors.join(' ') : typeof body.errors === 'string' ? body.errors : '';
    const details = body.error || errorList || body.responseText || response.statusText;
    console.error('[Nearby API] HTTP request failed.', { method, url, status: response.status, statusText: response.statusText, responseBody: body });
    throw new Error(`${method} ${url} failed with HTTP ${response.status}${details ? `: ${details}` : ''}`);
  }
  return body;
}

export function saveSession({ token, user }) {
  sessionStorage.setItem('nearbyToken', token);
  sessionStorage.setItem('nearbyUser', JSON.stringify(user));
}

export function clearSession() {
  sessionStorage.removeItem('nearbyToken');
  sessionStorage.removeItem('nearbyUser');
}
