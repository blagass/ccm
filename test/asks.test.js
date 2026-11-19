// Review questions: Operators ask a teammate (Operator or Admin) about a lead in review.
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
const owner = client(), sam = client(), jordan = client(), val = client(), john = client();
const token = l => l.split('/#/accept/')[1];
const ids = {};
const today = new Date().toISOString().slice(0, 10);
const lead = (r, name) => r.leads.find(o => o.business === name);

test.before(async () => {
  server = app.listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`; process.env.BASE_URL = base;
  await owner('POST', '/api/login', { password: 'owner-pass-123' });
  await owner('PUT', '/api/settings', { owner_name: 'Brandon Lagasse', branches: ['Springfield', 'Bend', 'Medford', 'Boise'], branch_owners: { Boise: 'John Carter', Bend: 'Scott', Medford: 'Kevin' } });
  for (const [email, role, branch, name, who] of [['sam@x.com', 'operator', null, 'Sam Ops', sam], ['jordan@x.com', 'operator', null, 'Jordan', jordan], ['val@x.com', 'admin', null, 'Valerie Reeves', val], ['john@x.com', 'manager', 'Boise', 'John Carter', john]]) {
    const inv = await owner('POST', '/api/users/invite', { email, role, branch });
    await who('POST', `/api/invites/${token(inv.body.link)}/accept`, { name, password: 'a-good-password-1' });
  }
  await owner('POST', '/api/pipeline/scan', { week: '2026-11-16', opportunities: [
    { business: 'Tricky Taproom', branch: 'Bend / Medford', priority: 'Hot' },
    { business: 'Plain Diner', branch: 'Boise', priority: 'Warm' },
  ] });
  for (const o of (await sam('GET', '/api/review')).body.leads) ids[o.business] = o.id;
});
test.after(() => server.close());

test('the Ask list has the other Operators and Admins (and the owner), never the asker or managers', async () => {
  const team = (await sam('GET', '/api/review')).body.team.map(p => p.name).sort();
  assert.deepEqual(team, ['Brandon Lagasse', 'Jordan', 'Valerie Reeves']);
});

test('an Operator asks a teammate; it shows up for them first, and the lead stays in review', async () => {
  assert.equal((await sam('POST', `/api/opportunities/${ids['Tricky Taproom']}/ask`, { to_name: 'Sam Ops', question: 'x' })).status, 400, 'not yourself');
  assert.equal((await sam('POST', `/api/opportunities/${ids['Tricky Taproom']}/ask`, { to_name: 'John Carter', question: 'x' })).status, 400, 'managers are not on the list');
  assert.equal((await sam('POST', `/api/opportunities/${ids['Tricky Taproom']}/ask`, { to_name: 'Jordan', question: '' })).status, 400);
  assert.equal((await john('POST', `/api/opportunities/${ids['Tricky Taproom']}/ask`, { to_name: 'Jordan', question: 'x' })).status, 403);
  const r = await sam('POST', `/api/opportunities/${ids['Tricky Taproom']}/ask`, { to_name: 'jordan', question: 'Bend or Medford?' });
  assert.equal(r.status, 201);
  assert.equal(r.body.to_name, 'Jordan');

  const q = (await jordan('GET', '/api/review')).body;
  assert.equal(q.asks.waiting.length, 1);
  assert.equal(lead(q, 'Tricky Taproom').ask.question, 'Bend or Medford?');
  assert.equal(lead(q, 'Tricky Taproom').ask.from_name, 'Sam Ops');
  assert.equal((await val('GET', '/api/review')).body.asks.waiting.length, 0, 'only the person asked');

  const w = (await jordan('GET', `/api/welcome?today=${today}&hour=9`)).body;
  assert.equal(w.wins[0].text, 'Sam asked you about Tricky Taproom: “Bend or Medford?”');
  assert.equal(w.wins[0].href, '#/review?ask=me');
});

test('the answer goes back to the asker, and everything is in the lead history', async () => {
  const a = lead((await jordan('GET', '/api/review')).body, 'Tricky Taproom').ask;
  assert.equal((await john('POST', `/api/asks/${a.id}/reply`, { reply: 'x' })).status, 403);
  assert.equal((await jordan('POST', `/api/asks/${a.id}/reply`, { reply: '' })).status, 400);
  assert.equal((await jordan('POST', `/api/asks/${a.id}/reply`, { reply: 'Medford, Kevin knows them' })).status, 200);

  assert.equal((await jordan('GET', '/api/review')).body.asks.waiting.length, 0);
  const mine = (await sam('GET', '/api/review')).body.asks.answered;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].reply, 'Medford, Kevin knows them');
  const w = (await sam('GET', `/api/welcome?today=${today}&hour=9`)).body;
  assert.equal(w.wins[0].text, 'Jordan answered your question on Tricky Taproom: “Medford, Kevin knows them”. Ready to approve.');
  const hist = (await sam('GET', `/api/opportunities/${ids['Tricky Taproom']}`)).body.activity.map(x => x.summary);
  assert.ok(hist.includes('Asked Jordan: Bend or Medford?'));
  assert.ok(hist.includes('Jordan answered: Medford, Kevin knows them'));
});

test('approving or closing the lead clears the question', async () => {
  await sam('POST', '/api/review/approve', { items: [{ id: ids['Tricky Taproom'], branch: 'Medford' }] });
  assert.equal((await sam('GET', '/api/review')).body.asks.answered.length, 0);
  await sam('POST', `/api/opportunities/${ids['Plain Diner']}/ask`, { to_name: 'Valerie Reeves', question: 'Customer already?' });
  assert.equal((await val('GET', '/api/review')).body.asks.waiting.length, 1);
  await val('PATCH', `/api/opportunities/${ids['Plain Diner']}`, { status: 'Already a customer' });
  assert.equal((await val('GET', '/api/review')).body.asks.waiting.length, 0);
  assert.equal((await sam('POST', `/api/opportunities/${ids['Plain Diner']}/ask`, { to_name: 'Jordan', question: 'x' })).status, 400, 'no questions on leads that left review');
});
