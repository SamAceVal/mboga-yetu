// One API client for the website and the Android app.
// On the website the API is on the same host. The Android build sets VITE_API_URL to the server's address.
const BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

let token = localStorage.getItem('mboga_token');

export function setToken(t) {
  token = t;
  if (t) localStorage.setItem('mboga_token', t);
  else localStorage.removeItem('mboga_token');
}
export const hasToken = () => !!token;

export async function api(path, { method = 'GET', body, raw } = {}) {
  const res = await fetch(BASE + '/api' + path, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': typeof body === 'string' ? 'text/csv' : 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  if (raw) {
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
    return res;
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) setToken(null);
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

export const post = (path, body = {}) => api(path, { method: 'POST', body });

export async function downloadCsv(path, filename) {
  const res = await api(path, { raw: true });
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

export const ksh = (n) => 'KSh ' + Math.round(Number(n) || 0).toLocaleString('en-KE');
export const pct = (n) => (n == null ? '–' : `${(n * 100).toFixed(0)}%`);
