import { DatabaseSync } from 'node:sqlite';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import worker from '../worker/index.js';

const db = new DatabaseSync(':memory:');
const stmt = (sql) => ({
  _b: [],
  bind(...a) { this._b = a; return this; },
  async run() { db.prepare(sql).run(...this._b); return {}; },
  async first() { return db.prepare(sql).get(...this._b) || null; },
  async all() { return { results: db.prepare(sql).all(...this._b) }; },
});
const env = {
  DB: { prepare: (sql) => stmt(sql) },
  ASSETS: { fetch: async () => new Response('x') },
  MODELS: {}, DEV: '1', SESSION_SECRET: 'test-secret',
};
const salt = randomBytes(16);
env.ADMIN_PASSWORD_HASH = `pbkdf2$100000$${salt.toString('base64url')}$${pbkdf2Sync('#Override1', salt, 100000, 32, 'sha256').toString('base64url')}`;
db.exec(`CREATE TABLE login_attempts (ip TEXT PRIMARY KEY, count INTEGER NOT NULL, first_at INTEGER NOT NULL);
CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, ip TEXT, action TEXT NOT NULL, target TEXT);`);
// NOTE: no settings table yet: the Worker must repair the old database itself.

const origin = 'https://t.test';
let cookie = '';
async function call(method, path, body, ip = '1.1.1.1') {
  const res = await worker.fetch(new Request(origin + path, {
    method,
    headers: { Origin: origin, 'X-Requested-With': 'animap', 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), env);
  const sc = res.headers.get('Set-Cookie'); if (sc) cookie = sc.split(';')[0];
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
let fails = 0;
const t = (name, ok) => { console.log(ok ? 'PASS' : 'FAIL', name); if (!ok) fails++; };

t('login with wrong password 401', (await call('POST', '/api/login', { password: 'nope' })).status === 401);
t('login with override works', (await call('POST', '/api/login', { password: '#Override1' })).status === 200);
t('kiosk: override opens it before one is set', (await call('POST', '/api/kiosk/verify', { password: '#Override1' }, '2.2.2.2')).status === 200);
t('kiosk: wrong password rejected', (await call('POST', '/api/kiosk/verify', { password: 'bad' }, '2.2.2.2')).status === 401);
t('change kiosk pw needs correct current', (await call('PUT', '/api/settings/kiosk-password', { current: 'wrong', next: 'tvpass123', confirm: 'tvpass123' })).status === 401);
t('change kiosk pw mismatch rejected', (await call('PUT', '/api/settings/kiosk-password', { current: '#Override1', next: 'tvpass123', confirm: 'other' })).status === 400);
t('change kiosk pw too short rejected', (await call('PUT', '/api/settings/kiosk-password', { current: '#Override1', next: 'abc', confirm: 'abc' })).status === 400);
t('change kiosk pw ok', (await call('PUT', '/api/settings/kiosk-password', { current: '#Override1', next: 'tvpass123', confirm: 'tvpass123' })).status === 200);
t('kiosk: new password works', (await call('POST', '/api/kiosk/verify', { password: 'tvpass123' }, '3.3.3.3')).status === 200);
t('kiosk: override still works as backup', (await call('POST', '/api/kiosk/verify', { password: '#Override1' }, '3.3.3.3')).status === 200);
t('change admin pw ok', (await call('PUT', '/api/settings/admin-password', { current: '#Override1', next: 'newadmin99', confirm: 'newadmin99' })).status === 200);
cookie = '';
t('login with NEW admin password', (await call('POST', '/api/login', { password: 'newadmin99' }, '4.4.4.4')).status === 200);
cookie = '';
t('login with override still works', (await call('POST', '/api/login', { password: '#Override1' }, '5.5.5.5')).status === 200);
cookie = '';
t('password change needs sign-in', (await call('PUT', '/api/settings/admin-password', { current: 'x', next: 'newadmin98', confirm: 'newadmin98' }, '6.6.6.6')).status === 401);
t('kiosk verify rate limit', await (async () => { let last; for (let i = 0; i < 6; i++) last = await call('POST', '/api/kiosk/verify', { password: 'bad' }, '9.9.9.9'); return last.status === 429; })());
t('route speed needs sign-in', (await call('PUT', '/api/settings/route-speed', { speed: 1.5 }, '7.7.7.7')).status === 401);
await call('POST', '/api/login', { password: '#Override1' }, '7.7.7.7');
t('route speed: too fast rejected', (await call('PUT', '/api/settings/route-speed', { speed: 9 }, '7.7.7.7')).status === 400);
t('route speed: too slow rejected', (await call('PUT', '/api/settings/route-speed', { speed: 0.01 }, '7.7.7.7')).status === 400);
t('route speed: not a number rejected', (await call('PUT', '/api/settings/route-speed', { speed: 'fast' }, '7.7.7.7')).status === 400);
const ok1 = await call('PUT', '/api/settings/route-speed', { speed: 1.75 }, '7.7.7.7');
t('route speed: 1.75 saved', ok1.status === 200 && ok1.body.speed === 1.75);
t('route speed: stored in settings', db.prepare("SELECT value FROM settings WHERE key='route_speed'").get().value === '1.75');
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
