export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
// The app and the organiser/Office consoles are separate sign-ins (separate cookies). Console pages say so on every call.
const AREA = /^\/(organiser|offices|security|manager)(\/|$)/.test(location.pathname) ? 'console' : 'app';
// Which Tap In app this page is (Events, Office or Residence): notifications are kept apart per app, though it is the same account.
const brand = () => document.documentElement.getAttribute('data-brand');
const PRODUCT = () => (brand() === 'residence' ? 'residence' : brand() === 'office' ? 'business' : 'app');
export async function api(method, path, body, headers = {}) {
  let res;
  try {
    res = await fetch('/api' + path, {
      method,
      credentials: 'same-origin',
      headers: { 'X-Tap-In-Area': AREA, 'X-Tap-In-Product': PRODUCT(), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
  } catch {
    throw new ApiError(0, 'network', 'Cannot reach Tap In. Check your connection.');
  }
  let data = null;
  try {
    data = await res.json();
  } catch {}
  if (!res.ok) {
    const e = (data && data.error) || {};
    throw new ApiError(res.status, e.code || 'error', e.message || 'Something went wrong.');
  }
  return data;
}
export const get = (p, h) => api('GET', p, undefined, h);
export const post = (p, b = {}, h) => api('POST', p, b, h);
export const patch = (p, b) => api('PATCH', p, b);
export const put = (p, b) => api('PUT', p, b);
export const del = (p) => api('DELETE', p);
