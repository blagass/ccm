// Emailing leads to field reps: Admins keep the reps list; branch managers send their branch's leads.
process.env.DB_PATH = ':memory:';
process.env.ADMIN_PASSWORD = 'owner-pass-123';
delete process.env.SMTP_HOST;
delete process.env.RESEND_API_KEY;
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
const owner = client(), nyles = client(), val = client(), rep = client();
const token = l => l.split('/#/accept/')[1];
const ids = {};
const reps = {};

// Capture what would go to Resend instead of sending it.
const realFetch = global.fetch;
const sent = [];
function fakeResend(status = 200, body = { id: 'em_1' }) {
  process.env.RESEND_API_KEY = 're_test';
  global.fetch = async (url, opts) => {
    if (String(url).startsWith('https://api.resend.com/')) { sent.push(JSON.parse(opts.body)); return { ok: status < 300, status, json: async () => body }; }
    return realFetch(url, opts);
  };
}
function noEmail() { delete process.env.RESEND_API_KEY; global.fetch = realFetch; }

test.before(async () => {
  server = app.listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`; process.env.BASE_URL = base;
  await owner('POST', '/api/login', { password: 'owner-pass-123' });
  await owner('PUT', '/api/settings', { owner_name: 'Brandon Lagasse', branches: ['Springfield', 'Bend', 'Medford', 'Boise'], branch_merges: { Portland: 'Springfield' } });
  for (const [email, role, branch, name, who] of [['nyles@x.com', 'manager', 'Springfield', 'Nyles Park', nyles], ['val@x.com', 'operator', null, 'Valerie Reeves', val], ['r@x.com', 'rep', null, 'Rita Rep', rep]]) {
    const inv = await owner('POST', '/api/users/invite', { email, role, branch });
    await who('POST', `/api/invites/${token(inv.body.link)}/accept`, { name, password: 'a-good-password-1' });
  }
  await owner('POST', '/api/pipeline/scan', { week: '2026-11-16', opportunities: [
    { business: 'Pine Cafe', branch: 'Springfield', priority: 'Hot', whats_happening: 'Opening <b>March</b>', how_to_reach: 'Ann, 555-0100' },
    { business: 'River Grill', branch: 'Portland', priority: 'Warm' },
    { business: 'Bend Bistro', branch: 'Bend', priority: 'Warm' },
    { business: 'Waiting Diner', branch: 'Springfield', priority: 'Warm' },
  ] });
  const q = (await owner('GET', '/api/review')).body.leads;
  for (const o of q) ids[o.business] = o.id;
  await owner('POST', '/api/review/approve', { items: q.filter(o => o.business !== 'Waiting Diner').map(o => ({ id: o.id })) });
});
test.after(() => { noEmail(); server.close(); });

test('only Admins manage the reps list, and it checks the details', async () => {
  assert.equal((await nyles('POST', '/api/field-reps', { name: 'Keil', email: 'keil@x.com', branch: 'Springfield' })).status, 403);
  assert.equal((await val('GET', '/api/field-reps')).status, 403, 'Operators cannot see or edit it');
  assert.equal((await owner('POST', '/api/field-reps', { name: 'Keil', email: 'not-an-email', branch: 'Springfield' })).status, 400);
  assert.equal((await owner('POST', '/api/field-reps', { name: '', email: 'k@x.com', branch: 'Springfield' })).status, 400);
  for (const [name, email, branch] of [['Keil Smith', 'Keil@X.com', 'Springfield'], ['Bea Bend', 'bea@x.com', 'Bend']]) {
    const r = await owner('POST', '/api/field-reps', { name, email, branch });
    assert.equal(r.status, 201); reps[name] = r.body;
  }
  assert.equal(reps['Keil Smith'].email, 'keil@x.com');
  const up = await owner('PATCH', `/api/field-reps/${reps['Bea Bend'].id}`, { name: 'Bea Benson' });
  assert.equal(up.body.name, 'Bea Benson');
  assert.ok((await owner('GET', '/api/pipeline/meta')).body.reps.includes('Keil Smith'), 'reps show in the Assigned rep suggestions');
});

test("a branch manager only sees their own branch's reps; Operators see everyone; reps can't send", async () => {
  assert.deepEqual((await nyles('GET', '/api/rep-choices')).body.reps.map(r => r.name), ['Keil Smith']);
  assert.equal((await val('GET', '/api/rep-choices')).body.reps.length, 2);
  assert.equal((await rep('GET', '/api/rep-choices')).status, 403);
  assert.equal((await rep('POST', '/api/rep-emails', { lead_ids: [ids['Pine Cafe']], rep_id: reps['Keil Smith'].id })).status, 403);
});

test("a manager can't send another branch's leads, leads in review, or to another branch's rep", async () => {
  assert.equal((await nyles('POST', '/api/rep-emails', { lead_ids: [ids['Bend Bistro']], rep_id: reps['Keil Smith'].id })).status, 404);
  assert.equal((await nyles('POST', '/api/rep-emails', { lead_ids: [ids['Waiting Diner']], rep_id: reps['Keil Smith'].id })).status, 404);
  assert.equal((await nyles('POST', '/api/rep-emails', { lead_ids: [ids['Pine Cafe']], rep_id: reps['Bea Bend'].id })).status, 403);
  assert.equal((await nyles('POST', '/api/rep-emails', { lead_ids: [], rep_id: reps['Keil Smith'].id })).status, 400);
  assert.equal((await nyles('POST', '/api/rep-emails', { lead_ids: [ids['Pine Cafe']] })).status, 400, 'needs a rep');
  assert.equal((await nyles('POST', '/api/rep-emails', { lead_ids: Array.from({ length: 26 }, (_, i) => i + 1), rep_id: reps['Keil Smith'].id })).status, 400, '25 at most');
});

test('preview shows the email without sending or assigning anything', async () => {
  fakeResend();
  const p = await nyles('POST', '/api/rep-emails/preview', { lead_ids: [ids['Pine Cafe']], rep_id: reps['Keil Smith'].id, note: 'Call before Friday' });
  assert.equal(p.status, 200);
  assert.equal(p.body.to, 'Keil Smith <keil@x.com>');
  assert.equal(p.body.subject, 'Hot lead: Pine Cafe (from Nyles Park)');
  assert.match(p.body.html, /Hi Keil,/);
  assert.match(p.body.html, /Call before Friday/);
  assert.match(p.body.html, /Opening &lt;b&gt;March&lt;\/b&gt;/, 'lead text is escaped');
  assert.match(p.body.html, /Ann, 555-0100/);
  assert.equal(sent.length, 0);
  assert.equal((await nyles('GET', `/api/opportunities/${ids['Pine Cafe']}?peek=1`)).body.assigned_rep, 'Nyles Park', 'still with the branch owner');
});

test('sending one lead assigns it, emails the rep (replies go to the manager) and logs it', async () => {
  fakeResend(); sent.length = 0;
  const r = await nyles('POST', '/api/rep-emails', { lead_ids: [ids['Pine Cafe']], rep_id: reps['Keil Smith'].id, note: 'Call before Friday' });
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'sent');
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ['keil@x.com']);
  assert.equal(sent[0].reply_to, 'nyles@x.com');
  const o = (await nyles('GET', `/api/opportunities/${ids['Pine Cafe']}?peek=1`)).body;
  assert.equal(o.assigned_rep, 'Keil Smith');
  assert.ok(o.activity.some(a => a.summary === 'Emailed to Keil Smith' && a.user_name === 'Nyles Park'));
  assert.ok(o.activity.some(a => a.summary === 'Assigned to Keil Smith'));
});

test('several leads go in one email (Portland counts as Springfield)', async () => {
  fakeResend(); sent.length = 0;
  const r = await nyles('POST', '/api/rep-emails', { lead_ids: [ids['Pine Cafe'], ids['River Grill']], rep_id: reps['Keil Smith'].id });
  assert.equal(r.body.status, 'sent');
  assert.equal(r.body.count, 2);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].subject, '2 leads for you from Nyles Park');
  assert.match(sent[0].html, /Pine Cafe[\s\S]*River Grill/);
  const o = (await nyles('GET', `/api/opportunities/${ids['River Grill']}?peek=1`)).body;
  assert.equal(o.assigned_rep, 'Keil Smith');
  assert.ok(o.activity.some(a => a.summary === 'Emailed to Keil Smith (with 1 other lead)'));
});

test('if the email fails, the lead is still assigned and the failure is shown and logged', async () => {
  fakeResend(422, { message: 'The x.com domain is not verified' }); sent.length = 0;
  const r = await val('POST', '/api/rep-emails', { lead_ids: [ids['Bend Bistro']], rep_id: reps['Bea Bend'].id });
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'failed');
  assert.equal(r.body.error, 'The x.com domain is not verified');
  const o = (await val('GET', `/api/opportunities/${ids['Bend Bistro']}?peek=1`)).body;
  assert.equal(o.assigned_rep, 'Bea Benson');
  assert.ok(o.activity.some(a => /^Email to Bea Benson failed/.test(a.summary)));
});

test('without email set up, the lead is assigned and the sender is told no email went out', async () => {
  noEmail();
  const r = await nyles('POST', '/api/rep-emails', { lead_ids: [ids['Pine Cafe']], rep_id: reps['Keil Smith'].id });
  assert.equal(r.body.status, 'not_sent');
});

test('"Already a Customer" status: old spelling still accepted, saved with the new name', async () => {
  const r = await nyles('PATCH', `/api/opportunities/${ids['River Grill']}`, { status: 'Already a customer' });
  assert.equal(r.body.status, 'Already a Customer');
  assert.ok((await owner('GET', '/api/pipeline/meta')).body.statuses.includes('Already a Customer'));
});

test('removing a rep keeps their leads assigned', async () => {
  await owner('DELETE', `/api/field-reps/${reps['Keil Smith'].id}`);
  assert.equal((await nyles('GET', '/api/rep-choices')).body.reps.length, 0);
  assert.equal((await nyles('GET', `/api/opportunities/${ids['Pine Cafe']}?peek=1`)).body.assigned_rep, 'Keil Smith');
});
