// Talks to the Cloudflare Worker (/api/...). If the Worker isn't reachable
// (for example when opening the files locally) the site still works for
// guests using the built-in data; only the admin features are unavailable.
import { applyOverrides } from './campus-data.js';

const API = '/api';

export const state = {
  admin: false,
  online: false,
  legends: [], // [{ id, label, color }] added by the admin
  overrides: {}, // { roomId: { name?, description?, unavailable? } }
  routeSpeed: 1, // red-line animation speed: 1 = original, <1 slower, >1 faster
  models: {}, // { levelId: { version, size } } for admin-uploaded models
};

const emit = () => window.dispatchEvent(new CustomEvent('animap:data'));

async function request(path, { method = 'GET', body, raw } = {}) {
  const headers = {};
  if (method !== 'GET') headers['X-Requested-With'] = 'animap';
  if (body !== undefined && !raw) headers['Content-Type'] = 'application/json';
  const res = await fetch(API + path, {
    method,
    headers,
    credentials: 'same-origin',
    body: raw ? raw : body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    // The 2-hour admin session ran out: say so and show the page as a guest again.
    if (res.status === 401 && data.error === 'Sign in required' && state.admin) {
      state.admin = false;
      emit();
      window.alert('Your admin session has ended. Please sign in again.');
    }
    throw err;
  }
  return data;
}

export async function loadConfig() {
  try {
    const cfg = await request('/config');
    state.overrides = cfg.overrides || {};
    state.legends = cfg.legends || [];
    state.models = cfg.models || {};
    state.routeSpeed = Number(cfg.routeSpeed) > 0 ? Number(cfg.routeSpeed) : 1;
    state.online = true;
  } catch {
    state.online = false;
  }
  applyOverrides(state.overrides, state.legends);
  emit();
}

export async function loadSession() {
  try {
    state.admin = (await request('/me')).admin === true;
  } catch {
    state.admin = false;
  }
  emit();
}

export async function bootstrap() {
  await Promise.all([loadConfig(), loadSession()]);
}

export async function login(password) {
  await request('/login', { method: 'POST', body: { password } });
  state.admin = true;
  emit();
}

export async function logout() {
  await request('/logout', { method: 'POST' }); // if this fails the cookie is still there, so do not pretend
  state.admin = false;
  emit();
}

// Full-screen (kiosk) password: checked by the Worker, never stored in the page.
export async function verifyKioskPassword(password) {
  await request('/kiosk/verify', { method: 'POST', body: { password } });
}

export async function saveRouteSpeed(speed) {
  const res = await request('/settings/route-speed', { method: 'PUT', body: { speed } });
  state.routeSpeed = res.speed; // no re-render: the admin panel stays open while sliding
}

export async function changeKioskPassword(current, next, confirm) {
  await request('/settings/kiosk-password', { method: 'PUT', body: { current, next, confirm } });
}

export async function changeAdminPassword(current, next, confirm) {
  await request('/settings/admin-password', { method: 'PUT', body: { current, next, confirm } });
}

export async function saveRoom(roomId, { name, description, unavailable, legend }) {
  await request(`/rooms/${roomId}`, { method: 'PUT', body: { name, description, unavailable, legend: legend || '' } });
  await loadConfig();
}

export async function addLegend(label, color) {
  const res = await request('/legends', { method: 'POST', body: { label, color } });
  await loadConfig();
  return res.id;
}

export async function removeLegend(id) {
  await request(`/legends/${id}`, { method: 'DELETE' });
  await loadConfig();
}

export async function resetRoom(roomId) {
  await request(`/rooms/${roomId}`, { method: 'DELETE' });
  await loadConfig();
}

export async function uploadModel(levelId, file) {
  await request(`/models/${levelId}`, { method: 'PUT', raw: file });
  await loadConfig();
}

export async function deleteModel(levelId) {
  await request(`/models/${levelId}`, { method: 'DELETE' });
  await loadConfig();
}

// The admin-uploaded model if there is one, otherwise the .glb shipped in /models.
export function modelUrlFor(levelId) {
  const m = state.models[levelId];
  return m ? `${API}/models/${levelId}?v=${m.version}` : `models/${levelId}.glb`;
}