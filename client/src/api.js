const API_URL = import.meta.env.VITE_API_URL || (import.meta.env.PROD ? '/api' : 'http://localhost:4000/api');

export const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || (import.meta.env.PROD ? window.location.origin : 'http://localhost:4000');

export const DEMO_MODE_ENABLED = import.meta.env.DEV || import.meta.env.VITE_DEMO_MODE === 'true';

export function getToken() {
  return localStorage.getItem('civicgaps-token');
}

export async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (!(options.body instanceof FormData) && options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...options,
      headers,
      body: options.body instanceof FormData
        ? options.body
        : options.body === undefined
          ? undefined
          : JSON.stringify(options.body)
    });
  } catch {
    throw new Error('Can’t reach CivicGaps right now. Check that the server is running.');
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && token) {
      localStorage.removeItem('civicgaps-token');
      window.dispatchEvent(new Event('civicgaps-session-expired'));
    }
    throw new Error(payload.error?.message || 'The request could not be completed.');
  }
  return payload;
}

export const imageUrl = (src) => {
  if (!src) return '';
  if (API_URL.startsWith('/')) return src;
  return `${API_URL.replace(/\/api\/?$/, '')}${src}`;
};
