// "Forgot password?" on the sign-in page: emails a 1-hour reset link, never reveals who has an account.
process.env.DB_PATH = ':memory:';
process.env.ADMIN_PASSWORD = 'owner-pass-123';
delete process.env.SMTP_HOST;
const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/server');

let base, server;
function client(ip) {
  let cookie = null;
  return async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...(ip ? { 'x-forwarded-for': ip } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => null) };
  };
}
const owner = client(), sam = client();
const token = l => l.split('/#/accept/')[1];
let samId;

// Capture emails that would go to Resend.
const realFetch = global.fetch;
const sent = [];
process.env.RESEND_API_KEY = 're_test';
global.fetch = async (url, opts) => {
  if (String(url).startsWith('https://api.resend.com/')) { sent.push(JSON.parse(opts.body)); return { ok: true, status: 200, json: async () => ({ id: 'em' }) }; }
  return realFetch(url, opts);
};
const settle = () => new Promise(r => setTimeout(r, 50));
const linkIn = mail => mail.html.match(/href="([^"]+)"/)[1];

test.before(async () => {
  server = app.listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`; process.env.BASE_URL = base;
  await owner('POST', '/api/login', { password: 'owner-pass-123' });
  const inv = await owner('POST', '/api/users/invite', { email: 'sam@x.com', role: 'rep' });
  await sam('POST', `/api/invites/${token(inv.body.link)}/accept`, { name: 'Sam', password: 'old-password-123' });
  samId = (await sam('GET', '/api/me')).body.user.id;
  sent.length = 0;
});
test.after(() => { delete process.env.RESEND_API_KEY; global.fetch = realFetch; server.close(); });

test('same answer for real and unknown emails; only the real one gets an email', async () => {
  const a = await client('10.0.0.1')('POST', '/api/forgot', { email: 'nobody@x.com' });
  const b = await client('10.0.0.1')('POST', '/api/forgot', { email: 'not an email' });
  const c = await client('10.0.0.1')('POST', '/api/forgot', { email: ' SAM@x.com ' });
  for (const r of [a, b, c]) { assert.equal(r.status, 200); assert.deepEqual(r.body, { ok: true }); }
  await settle();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ['sam@x.com']);
  assert.equal(sent[0].subject, 'Reset your My Curtis password');
  assert.match(sent[0].html, /expires in 1 hour/);
});

test('the link sets a new password once; the old password stops working', async () => {
  const t = token(linkIn(sent[0]));
  const info = await client()('GET', `/api/invites/${t}`);
  assert.equal(info.body.kind, 'reset');
  assert.equal((await client()('POST', `/api/invites/${t}/accept`, { password: 'brand-new-password-1' })).status, 200);
  assert.equal((await client()('POST', `/api/invites/${t}/accept`, { password: 'another-password-12' })).status, 410, 'one use');
  assert.equal((await client()('POST', '/api/login', { email: 'sam@x.com', password: 'old-password-123' })).status, 401);
  assert.equal((await client()('POST', '/api/login', { email: 'sam@x.com', password: 'brand-new-password-1' })).status, 200);
});

test('a newer request replaces the older link', async () => {
  sent.length = 0;
  await client('10.0.0.2')('POST', '/api/forgot', { email: 'sam@x.com' }); await settle();
  await client('10.0.0.2')('POST', '/api/forgot', { email: 'sam@x.com' }); await settle();
  assert.equal(sent.length, 2);
  const [first, second] = sent.map(m => token(linkIn(m)));
  const old = await client()('GET', `/api/invites/${first}`);
  assert.equal(old.status, 410);
  assert.match(old.body.error, /Forgot password/);
  assert.equal((await client()('GET', `/api/invites/${second}`)).status, 200);
});

test('at most 3 emails an hour per account, and 5 requests per 15 minutes per address', async () => {
  sent.length = 0;
  await client('10.0.0.3')('POST', '/api/forgot', { email: 'sam@x.com' }); await settle();
  assert.equal(sent.length, 0, 'already had 3 this hour');
  const c = client('10.0.0.4');
  for (let i = 0; i < 5; i++) assert.equal((await c('POST', '/api/forgot', { email: `x${i}@x.com` })).status, 200);
  assert.equal((await c('POST', '/api/forgot', { email: 'x@x.com' })).status, 429);
});

test('disabled accounts get nothing', async () => {
  await owner('PATCH', `/api/users/${samId}`, { disabled: true });
  require('../src/db').db.prepare("DELETE FROM invites WHERE user_id = ?").run(samId);
  sent.length = 0;
  await client('10.0.0.5')('POST', '/api/forgot', { email: 'sam@x.com' }); await settle();
  assert.equal(sent.length, 0);
});
