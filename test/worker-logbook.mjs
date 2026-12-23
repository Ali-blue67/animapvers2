// Tests the /api/log route of the Worker with a fake "Google Apps Script" behind it.
import worker from '../worker/index.js';

const origin = 'https://t.test';
const sent = [];
let sheetReply = { ok: true };
globalThis.fetch = async (url, init) => {
  sent.push({ url, init, body: JSON.parse(init.body) });
  return new Response(JSON.stringify(sheetReply), { status: 200 });
};
const env = { DB: {}, ASSETS: {}, MODELS: {}, LOGBOOK_URL: 'https://script.test/exec', LOGBOOK_TOKEN: 'secret-token' };

let n = 0;
async function post(body, { ip, headers = {}, e = env } = {}) {
  const res = await worker.fetch(new Request(origin + '/api/log', {
    method: 'POST',
    headers: { Origin: origin, 'X-Requested-With': 'animap', 'Content-Type': 'application/json', 'CF-Connecting-IP': ip || `9.9.9.${++n % 250}`, ...headers },
    body: JSON.stringify(body),
  }), e);
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
let fails = 0;
const t = (name, ok) => { console.log(ok ? 'PASS' : 'FAIL', name); if (!ok) fails++; };
const now = Date.now();
const good = () => ({ id: 'abc-' + (++n), from: 'Gate 2.5 (Entrance)', to: 'CTH 113', startMs: now - 40000, endMs: now - 1000, accuracy: 'Yes', sentAt: now });

let r = await post(good());
t('good record accepted', r.status === 200 && r.body.ok === true);
t('forwarded to the script URL with the secret token', sent.at(-1).url === 'https://script.test/exec' && sent.at(-1).body.token === 'secret-token');
t('forwarded record carries all fields', ['from', 'to', 'startMs', 'endMs', 'accuracy', 'id'].every((k) => sent.at(-1).body[k] !== undefined));
t('token never comes from the visitor', (await post({ ...good(), token: 'hacker' }), sent.at(-1).body.token === 'secret-token'));

const count = sent.length;
t('accuracy must be Yes/No', (await post({ ...good(), accuracy: 'Maybe' })).status === 400);
t('end before start rejected', (await post({ ...good(), startMs: now, endMs: now - 5000 })).status === 400);
t('task over 2 hours rejected', (await post({ ...good(), startMs: now - 3 * 3600e3, endMs: now - 10 })).status === 400);
t('time in the future rejected', (await post({ ...good(), startMs: now + 3600e3, endMs: now + 3600e3 + 10, sentAt: now })).status === 400);
t('missing destination rejected', (await post({ ...good(), to: '' })).status === 400);
t('missing id rejected', (await post({ ...good(), id: '' })).status === 400);
t('rejected records never reach the sheet', sent.length === count);

// clock skew: a device that is 5 minutes slow gets both times shifted, the duration stays the same
const slow = { ...good(), startMs: now - 300000 - 40000, endMs: now - 300000 - 1000, sentAt: now - 300000 };
await post(slow);
const fwd = sent.at(-1).body;
t('slow device clock corrected', Math.abs(fwd.endMs - (now - 1000)) < 2000);
t('duration unchanged by the correction', fwd.endMs - fwd.startMs === 39000);

t('text is cleaned (no tags)', (await post({ ...good(), from: '<b>Gate</b>' }), sent.at(-1).body.from === 'bGate/b'));
t('wrong origin blocked', (await post(good(), { headers: { Origin: 'https://evil.test' } })).status === 403);
t('missing header blocked', (await post(good(), { headers: { 'X-Requested-With': '' } })).status === 403);
t('not configured -> 503 (website will retry later)', (await post(good(), { e: { ...env, LOGBOOK_URL: undefined } })).status === 503);
sheetReply = { ok: false, error: 'bad token' };
t('script refusal -> 502 (website will retry later)', (await post(good())).status === 502);
sheetReply = { ok: true };
let spam = 0;
for (let i = 0; i < 40; i++) if ((await post(good(), { ip: '5.5.5.5' })).status === 429) spam++;
t('spam from one address slowed down', spam > 0);

console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
