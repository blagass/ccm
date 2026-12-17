// Data safety: Admin-only delete with a 30-day trash, daily backups, browser protections, sign-in limits.
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.DB_PATH = ':memory:';
process.env.ADMIN_PASSWORD = 'owner-pass-123';
process.env.BACKUP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-backups-'));
delete process.env.SMTP_HOST;
const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/server');
const { db } = require('../src/db');

let base, server;
function client(ip) {
  let cookie = null;
  return async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...(ip ? { 'x-forwarded-for': ip } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const type = res.headers.get('content-type') || '';
    return { status: res.status, headers: res.headers, body: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  };
}
const owner = client(), rep = client(), mgr = client(), ops = client();
const token = l => l.split('/#/accept/')[1];
const ids = {};

test.before(async () => {
  server = app.listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`; process.env.BASE_URL = base;
  await owner('POST', '/api/login', { password: 'owner-pass-123' });
  await owner('PUT', '/api/settings', { branches: ['Springfield', 'Bend', 'Medford', 'Boise'], review_new_leads: false });
  for (const [email, role, branch, name, who] of [['rep@x.com', 'rep', null, 'Rita', rep], ['m@x.com', 'manager', 'Bend', 'Mo', mgr], ['o@x.com', 'operator', null, 'Olu', ops]]) {
    const inv = await owner('POST', '/api/users/invite', { email, role, branch });
    await who('POST', `/api/invites/${token(inv.body.link)}/accept`, { name, password: 'a-good-password-1' });
  }
  await owner('POST', '/api/pipeline/scan', { week: '2026-12-14', opportunities: [
    { business: 'Bend Bistro', branch: 'Bend', priority: 'Hot' },
    { business: 'Old Mill Cafe', branch: 'Bend', priority: 'Warm' },
  ] });
  for (const o of (await owner('GET', '/api/opportunities')).body.rows || (await owner('GET', '/api/opportunities')).body) ids[o.business] = o.id;
});
test.after(() => { server.close(); fs.rmSync(process.env.BACKUP_DIR, { recursive: true, force: true }); });

test('only Admins can delete leads (and other records)', async () => {
  for (const who of [rep, mgr, ops]) assert.equal((await who('DELETE', `/api/opportunities/${ids['Bend Bistro']}`)).status, 403);
  assert.equal((await rep('DELETE', '/api/contacts/1')).status, 403);
  assert.equal((await rep('DELETE', '/api/personas/1')).status, 403);
  assert.equal((await rep('GET', '/api/trash')).status, 403);
  assert.ok((await rep('GET', `/api/opportunities/${ids['Bend Bistro']}?peek=1`)).body.business, 'still there');
});

test('a deleted lead goes to the trash and comes back with its history and tasks', async () => {
  await mgr('POST', `/api/opportunities/${ids['Bend Bistro']}/notes`, { text: 'Met the chef' });
  const task = (await mgr('POST', '/api/tasks', { title: 'Call back', due_date: '2026-12-20', opportunity_id: ids['Bend Bistro'] })).body;
  const d = await owner('DELETE', `/api/opportunities/${ids['Bend Bistro']}`);
  assert.equal(d.status, 200);
  assert.equal(d.body.keep_days, 30);
  assert.equal((await mgr('GET', `/api/opportunities/${ids['Bend Bistro']}`)).status, 404);
  const t = (await owner('GET', '/api/trash')).body.items;
  assert.equal(t.length, 1);
  assert.equal(t[0].business, 'Bend Bistro');
  assert.equal(t[0].deleted_by, 'Owner');
  const r = await owner('POST', `/api/trash/${t[0].id}/restore`);
  assert.equal(r.status, 200);
  assert.equal(r.body.id, ids['Bend Bistro'], 'same lead, same link');
  const o = (await mgr('GET', `/api/opportunities/${ids['Bend Bistro']}?peek=1`)).body;
  assert.ok(o.activity.some(a => a.summary === 'Met the chef'), 'notes are back');
  assert.ok(o.activity.some(a => /^Restored from the trash/.test(a.summary)));
  assert.equal(db.prepare('SELECT opportunity_id FROM tasks WHERE id = ?').get(task.id).opportunity_id, ids['Bend Bistro'], 'task re-linked');
  assert.equal((await owner('GET', '/api/trash')).body.items.length, 0);
});

test("restore is refused if the scan has added the business again; old trash is emptied after 30 days", async () => {
  await owner('DELETE', `/api/opportunities/${ids['Old Mill Cafe']}`);
  await owner('POST', '/api/pipeline/scan', { week: '2026-12-21', opportunities: [{ business: 'Old Mill Cafe', branch: 'Bend', priority: 'Warm' }] });
  const item = (await owner('GET', '/api/trash')).body.items[0];
  const r = await owner('POST', `/api/trash/${item.id}/restore`);
  assert.equal(r.status, 409);
  assert.match(r.body.error, /already in the pipeline/);
  db.prepare("UPDATE trash SET deleted_at = datetime('now', '-31 days')").run();
  require('../src/backup').daily();
  assert.equal((await owner('GET', '/api/trash')).body.items.length, 0);
});

test('backups: Admin-only, one per day, downloadable, and a real copy of the data', async () => {
  assert.equal((await ops('GET', '/api/backups')).status, 403);
  const made = await owner('POST', '/api/backups');
  assert.equal(made.status, 201);
  assert.match(made.body.name, /^mycurtis-\d{4}-\d{2}-\d{2}\.db$/);
  await owner('POST', '/api/backups');
  const list = (await owner('GET', '/api/backups')).body;
  assert.equal(list.backups.length, 1, 'same day replaces');
  assert.equal(list.keep, 14);
  const dl = await owner('GET', `/api/backups/${made.body.name}`);
  assert.equal(dl.status, 200);
  assert.equal(dl.body.subarray(0, 15).toString(), 'SQLite format 3');
  const { DatabaseSync } = require('node:sqlite');
  const copy = new DatabaseSync(path.join(process.env.BACKUP_DIR, made.body.name));
  assert.ok(copy.prepare("SELECT 1 FROM opportunities WHERE business = 'Bend Bistro'").get(), 'has the leads');
  copy.close();
  assert.equal((await owner('GET', '/api/backups/..%2Fpasswd')).status, 404);
  assert.equal((await owner('GET', '/api/backups/leadflow.db')).status, 404);
  assert.equal((await rep('GET', `/api/backups/${made.body.name}`)).status, 403);
});

test('old backups beyond 14 are removed', async () => {
  for (let i = 1; i <= 16; i++) fs.writeFileSync(path.join(process.env.BACKUP_DIR, `mycurtis-2026-01-${String(i).padStart(2, '0')}.db`), 'x');
  await owner('POST', '/api/backups');
  const list = (await owner('GET', '/api/backups')).body.backups;
  assert.equal(list.length, 14);
  assert.ok(!list.some(b => b.date === '2026-01-01'));
});

test('pages carry browser protections; hosted forms can still be embedded', async () => {
  const r = await client()('GET', '/');
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const f = await client()('GET', '/f/does-not-exist');
  assert.equal(f.headers.get('x-frame-options'), null);
});

test('wrong passwords lock the account for 15 minutes even from different addresses', async () => {
  for (let i = 0; i < 10; i++) assert.equal((await client(`10.1.0.${i}`)('POST', '/api/login', { email: 'rep@x.com', password: 'nope-nope-nope' })).status, 401);
  assert.equal((await client('10.1.0.99')('POST', '/api/login', { email: 'rep@x.com', password: 'a-good-password-1' })).status, 429);
  assert.equal((await client('10.1.0.99')('POST', '/api/login', { email: 'm@x.com', password: 'a-good-password-1' })).status, 200, 'other accounts are fine');
});
