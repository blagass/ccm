// Switching off the owner login (blank email + ADMIN_PASSWORD) without locking anyone out.
process.env.DB_PATH = ':memory:';
process.env.ADMIN_PASSWORD = 'owner-pass-123';
delete process.env.SMTP_HOST;
const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/server');

let base, server;
function client() {
  let cookie = null;
  return async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => null) };
  };
}
const owner = client(), bran = client(), ryan = client();
const token = l => l.split('/#/accept/')[1];
const id = {};

test.before(async () => {
  server = app.listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`; process.env.BASE_URL = base;
  await owner('POST', '/api/login', { password: 'owner-pass-123' });
  await owner('PUT', '/api/settings', { owner_name: 'Brandon Lagasse' });
});
test.after(() => server.close());

test("can't switch it off until there is a real Admin account", async () => {
  assert.equal((await client()('GET', '/api/me')).body.owner_login, true, 'login page shows the owner hint');
  const r = await owner('PUT', '/api/settings', { owner_login: false });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /own Admin account/);
});

test('once switched off, the owner login and its sessions stop working; Admin accounts keep working', async () => {
  for (const [email, name, who] of [['b@x.com', 'Brandon', bran], ['r@x.com', 'Ryan', ryan]]) {
    const inv = await owner('POST', '/api/users/invite', { email, role: 'admin' });
    await who('POST', `/api/invites/${token(inv.body.link)}/accept`, { name, password: 'a-good-password-1' });
    id[name] = (await who('GET', '/api/me')).body.user.id;
  }
  assert.equal((await owner('PUT', '/api/settings', { owner_login: false })).status, 200);
  assert.equal((await owner('GET', '/api/me')).body.authenticated, false, 'owner session ended');
  assert.equal((await owner('GET', '/api/users')).status, 401);
  assert.equal((await client()('POST', '/api/login', { password: 'owner-pass-123' })).status, 401, 'blank-email login refused');
  assert.equal((await client()('GET', '/api/me')).body.owner_login, false, 'hint hidden on the login page');
  assert.equal((await bran('GET', '/api/users')).status, 200);
  assert.ok(!(await bran('GET', '/api/review')).body.team.some(p => p.name === 'Brandon Lagasse'), 'owner name no longer offered in Ask');
});

test('the last Admin who can sign in cannot be removed, disabled or demoted', async () => {
  assert.equal((await bran('PATCH', `/api/users/${id.Ryan}`, { disabled: true })).status, 200, 'fine while Brandon is still an Admin');
  assert.equal((await ryan('POST', '/api/login', { email: 'r@x.com', password: 'a-good-password-1' })).status, 401);
  await bran('PATCH', `/api/users/${id.Ryan}`, { disabled: false });
  await ryan('POST', '/api/login', { email: 'r@x.com', password: 'a-good-password-1' });
  assert.equal((await ryan('PATCH', `/api/users/${id.Brandon}`, { role: 'operator' })).status, 200);
  assert.equal((await ryan('PATCH', `/api/users/${id.Brandon}`, { role: 'admin' })).status, 200);
  // Leave Ryan as the only Admin, then try to take him away.
  await ryan('PATCH', `/api/users/${id.Brandon}`, { role: 'operator' });
  assert.equal((await bran('DELETE', `/api/users/${id.Ryan}`)).status, 403, 'Brandon is no longer an Admin');
  assert.equal((await ryan('PATCH', `/api/users/${id.Ryan}`, { role: 'operator' })).status, 400);
});

test('switching it back on restores the owner login', async () => {
  assert.equal((await ryan('PUT', '/api/settings', { owner_login: true })).status, 200);
  assert.equal((await owner('POST', '/api/login', { password: 'owner-pass-123' })).status, 200);
  assert.equal((await owner('GET', '/api/users')).status, 200);
});
