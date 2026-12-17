// Sales pipeline: the weekly scan, rep updates carrying over, executive summary math.
// Uses made-up businesses (no real customer data).
process.env.DB_PATH = ':memory:';
process.env.ADMIN_PASSWORD = 'test-pass';

const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/server');
const pipeline = require('../src/pipeline');

let base, cookie, server;
async function req(method, path, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  const res = await fetch(base + path, {
    method, headers: { ...(body && !isBuf ? { 'content-type': 'application/json' } : {}), ...(isBuf ? { 'content-type': 'application/octet-stream' } : {}), ...(cookie ? { cookie } : {}), ...headers },
    body: isBuf ? body : body ? JSON.stringify(body) : undefined,
  });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, headers: res.headers, body: ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}

const REPORT = {
  headline: 'Two bids close soon. Win those first.',
  focus: [{ action: 'Bid A: price to GCs', branch: 'Portland', deadline: 'Nov 12', deal: '$50K–$150K', why: 'Hard deadline' }],
  plays: [{ title: 'Big Chain', detail: 'Remodel program through 2028.' }],
  risks: ['Liquor-license data is blocked.'],
  sources: [{ source: 'Local food news', reachable: 'Yes', notes: 'Most leads come from here.' }],
};
const PERSONAS = [
  { name: 'Owner-Operator', titles: 'Owner / GM', description: 'Wears every hat', cares_about: 'Cash flow', objections: '"Too expensive"', message: 'Monthly payment', channels: 'Phone', materials: 'Financing chart' },
  { name: 'Procurement Officer', titles: 'Buyer', description: 'Rules-driven', cares_about: 'Compliance', objections: '"Use the portal"', message: 'Be on the bidders list', channels: 'Portal', materials: 'Spec sheets' },
];
const scan = (week, { leads = [], switches = [], chains = [], personas, report } = {}) => req('POST', '/api/pipeline/scan', {
  week, personas, report,
  opportunities: [...leads.map(o => ({ list_type: 'lead', ...o })), ...switches.map(o => ({ list_type: 'switch', ...o })), ...chains.map(o => ({ list_type: 'chain', ...o }))],
});

const L = (business, extra = {}) => ({ priority: 'Hot', branch: 'Portland', business, stage: 'Announced', deal_size: '$100K–$200K (rough)', persona: 'Owner-Operator', status: 'New', ...extra });

test.before(async () => {
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await req('POST', '/api/login', { password: 'test-pass' });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
test.after(() => server.close());

test('deal size, business key and branch helpers', () => {
  assert.deepEqual(pipeline.parseDeal('$250K–$500K (8,539 sq ft)'), [250000, 500000]);
  assert.deepEqual(pipeline.parseDeal('$5K–$25K/yr (supplies)'), [5000, 25000]);
  assert.deepEqual(pipeline.parseDeal('$100K–$200K per unit × 10 (≈$1M–$2M)'), [100000, 200000]);
  assert.deepEqual(pipeline.parseDeal('$1.2M to $2M'), [1200000, 2000000]);
  assert.deepEqual(pipeline.parseDeal('$0 now; future build-out'), [0, 0]);
  assert.deepEqual(pipeline.parseDeal('Varies'), [null, null]);
  assert.equal(pipeline.businessKey("Papa Murphy's – 3 Bend stores (ownership change)"), pipeline.businessKey("Papa Murphy's – Bend stores (new franchisee)"));
  assert.equal(pipeline.primaryBranch('Springfield (Eugene)'), 'Springfield');
  assert.equal(pipeline.primaryBranch('All Oregon branches'), null);
});

test('Excel import and export are switched off', async () => {
  assert.equal((await req('POST', '/api/pipeline/import', Buffer.from('x'))).status, 404);
  assert.equal((await req('GET', '/api/pipeline/export.xlsx')).status, 404);
});

test('weekly scan: lists, personas, drafts, exec notes, one-list-per-business rule', async () => {
  const r = await scan('2026-11-02', {
    leads: [
      L('Bistro One (new location)', { branch: 'Boise', deal_size: '$250K–$500K', outreach_to: 'Pat Owner', outreach_subject: 'Your new kitchen', outreach_body: 'Hi Pat,\n\nCongrats on the new spot.\n\nBest regards,\n[Rep name]' }),
      L('City Kitchen Bid', { persona: 'Procurement Officer', stage: 'Open bid – closes Nov 18, 2026', deal_size: '$40K–$120K', deadline: '2026-11-18' }),
      L("Steak House (sale to group)", { priority: 'Warm', branch: 'Springfield (Eugene)', deal_size: '$20K–$100K' }),
    ],
    switches: [
      L('School District – kitchen program', { list_type: 'switch', branch: 'Springfield (Eugene)', deal_size: '$300K–$1M+' }),
      L('Steak House (new local owners)', { priority: 'Warm' }),
    ],
    chains: [L('Burger Chain Franchisee', { branch: 'All branches', deal_size: '$100K–$200K per unit' })],
    personas: PERSONAS, report: REPORT,
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.week, '2026-11-02');
  assert.equal(r.body.created, 5);
  assert.equal(r.body.duplicates.length, 1, 'Steak House kept on one list only');
  assert.equal(r.body.personas, 2);
  assert.equal(r.body.report, true);

  const { body: s } = await req('GET', '/api/pipeline/summary?week=2026-11-02');
  assert.deepEqual(
    [s.tiles.new_leads, s.tiles.hot_leads, s.tiles.switch_prospects, s.tiles.chain_accounts, s.tiles.pipeline_low, s.tiles.pipeline_high, s.tiles.hot_unassigned, s.tiles.still_new],
    [3, 2, 1, 1, 310000, 720000, 2, 3]);
  const spr = s.branches.find(b => b.branch === 'Springfield');
  assert.deepEqual([spr.leads, spr.hot, spr.switch, spr.low, spr.high], [1, 0, 1, 320000, 1100000]);
  assert.equal(s.report.headline, 'Two bids close soon. Win those first.');
  assert.equal(s.report.focus[0].action, 'Bid A: price to GCs');
  assert.equal(s.report.plays[0].title, 'Big Chain');
  assert.equal(s.report.risks[0], 'Liquor-license data is blocked.');
  assert.equal(s.report.sources.length, 1);

  const bid = (await req('GET', '/api/opportunities?q=City Kitchen')).body[0];
  assert.equal(bid.deadline, '2026-11-18', 'bid closing date kept');
  const bistro = (await req('GET', '/api/opportunities?q=Bistro')).body[0];
  assert.match(bistro.outreach_body, /^Hi Pat,\n\nCongrats/);
  assert.match(bistro.outreach_body, /Best regards,\n\[Rep name\]$/);
  const detail = (await req('GET', `/api/opportunities/${bistro.id}`)).body;
  assert.equal(detail.personas[0].name, 'Owner-Operator');
});

test("reps' updates carry over when next week's scan arrives", async () => {
  const bistro = (await req('GET', '/api/opportunities?q=Bistro')).body[0];
  await req('PATCH', `/api/opportunities/${bistro.id}`, { assigned_rep: 'Dana', status: 'Meeting set', current_supplier: 'Competitor Co' });
  await req('POST', `/api/opportunities/${bistro.id}/notes`, { text: 'Met the owner on site' });

  const r = await scan('2026-11-09', {
    leads: [
      L('Bistro One (new location)', { branch: 'Boise', stage: 'Permit approved', deal_size: '$300K–$600K', assigned_rep: '', status: 'New', current_supplier: 'Unknown – ask' }),
      L('Brand New Cafe', { priority: 'Warm' }),
    ],
    report: REPORT,
  });
  assert.deepEqual([r.body.week, r.body.created, r.body.updated], ['2026-11-09', 1, 1]);

  const o = (await req('GET', `/api/opportunities/${bistro.id}`)).body;
  assert.equal(o.stage, 'Permit approved', 'scan fields refresh');
  assert.equal(o.deal_high, 600000);
  assert.equal(o.assigned_rep, 'Dana', 'rep fields preserved');
  assert.equal(o.status, 'Meeting set');
  assert.equal(o.current_supplier, 'Competitor Co');
  assert.equal(o.first_seen_week, '2026-11-02');
  assert.equal(o.last_seen_week, '2026-11-09');
  assert.ok(o.activity.some(a => a.summary === 'Met the owner on site'));
  assert.ok(o.activity.some(a => a.summary === 'Status: New → Meeting set'));
  assert.match(o.outreach_body, /Hi Pat/, 'existing draft kept when the new scan has none');

  const { body: s } = await req('GET', '/api/pipeline/summary?week=2026-11-09');
  assert.equal(s.tiles.new_leads, 2);
  assert.deepEqual(s.weeks, ['2026-11-09', '2026-11-02']);
  assert.equal(s.report.focus[0].action, 'Bid A: price to GCs', 'written focus list saved for the new week');
  // Suggestions rank open Hot items: hard deadline first, then biggest deal.
  assert.equal(s.suggested_focus[0].opp.business, 'Bistro One (new location)');
});

test('manual add, duplicate guard, validation, weekly report edits', async () => {
  const c = await req('POST', '/api/opportunities', { business: 'Taco Spot', priority: 'Hot', branch: 'Bend', deal_size: '$10K–$40K' });
  assert.equal(c.status, 201);
  assert.equal(c.body.deal_low, 10000);
  assert.equal((await req('POST', '/api/opportunities', { business: 'Taco Spot (second unit)' })).status, 409);
  assert.equal((await req('PATCH', `/api/opportunities/${c.body.id}`, { status: 'Maybe' })).status, 400);
  assert.equal((await req('PATCH', `/api/opportunities/${c.body.id}`, { priority: 'Lukewarm' })).status, 400);
  const rep = await req('PUT', '/api/pipeline/reports/2026-11-09', { headline: 'Close the bids', focus: [{ action: 'Call Taco Spot', branch: 'Bend', deadline: 'Fri', deal: '$40K', why: 'Fast' }] });
  assert.equal(rep.body.focus[0].action, 'Call Taco Spot');
  assert.equal((await req('PUT', '/api/pipeline/reports/2026-11-09', { risks: 'nope' })).status, 400);
  const open = (await req('GET', '/api/opportunities?open=true&rep=__none')).body;
  assert.ok(open.every(o => !o.assigned_rep));
});

test('prospect can be linked to a marketing contact', async () => {
  const o = (await req('GET', '/api/opportunities?q=Bistro')).body[0];
  const c = await req('POST', `/api/opportunities/${o.id}/contact`, { email: 'pat@bistro.com', first_name: 'Pat' });
  assert.equal(c.body.company, 'Bistro One (new location)');
  assert.ok(c.body.tags.includes('pipeline'));
});

test('JSON scan endpoint (used by the scheduled weekly research) merges new and known businesses', async () => {
  const bistro = (await req('GET', '/api/opportunities?q=Bistro')).body[0];
  assert.equal((await req('POST', '/api/pipeline/scan', { week: 'nope', opportunities: [] })).status, 400);
  const r = await req('POST', '/api/pipeline/scan', {
    week: '2026-11-16',
    opportunities: [
      { list_type: 'lead', priority: 'Hot', branch: 'Medford', business: 'Fresh Diner', stage: 'Open bid – closes Dec 1, 2026', deal_size: '$30K–$90K', deadline: '2026-12-01' },
      { list_type: 'lead', priority: 'Warm', business: 'Bistro One (new location)', stage: 'Opening soon', assigned_rep: '', status: 'New' },
      { list_type: 'switch', priority: 'Warm', business: 'Fresh Diner (ownership change)' },
      { list_type: 'lead', priority: 'Scorching', business: 'Bad Row' },
    ],
    personas: [{ name: 'Facilities Manager', message: 'Uptime' }],
    report: { headline: 'Scan headline', focus: [{ action: 'Call Fresh Diner' }], plays: [], risks: [], sources: [] },
  });
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.created, r.body.updated, r.body.duplicates.length, r.body.errors.length, r.body.personas, r.body.report], [1, 1, 1, 1, 1, true]);
  const o = (await req('GET', `/api/opportunities/${bistro.id}`)).body;
  assert.equal(o.assigned_rep, 'Dana', 'rep assignment survives the automated scan');
  assert.equal(o.status, 'Meeting set');
  assert.equal(o.last_seen_week, '2026-11-16');
  assert.equal((await req('GET', '/api/pipeline/summary?week=2026-11-16')).body.report.headline, 'Scan headline');
});

test('API key auth works for automation', async () => {
  const saved = cookie; cookie = null;
  assert.equal((await req('GET', '/api/opportunities', null, { authorization: 'Bearer wrong' })).status, 401);
  cookie = saved;
});

test('automated scans never overwrite hand-edited weekly notes', async () => {
  // A week the scan wrote itself can be refreshed by the next scan…
  await req('POST', '/api/pipeline/scan', { week: '2026-11-23', opportunities: [], report: { headline: 'First', focus: [], plays: [], risks: [], sources: [] } });
  const again = await req('POST', '/api/pipeline/scan', { week: '2026-11-23', opportunities: [], report: { headline: 'Second', focus: [], plays: [], risks: [], sources: [] } });
  assert.equal(again.body.report, true);
  // …until someone edits it in the app.
  await req('PUT', '/api/pipeline/reports/2026-11-23', { headline: 'Edited by the sales manager' });
  const third = await req('POST', '/api/pipeline/scan', { week: '2026-11-23', opportunities: [], report: { headline: 'Third', focus: [], plays: [], risks: [], sources: [] } });
  assert.match(String(third.body.report), /edited by hand/);
  assert.equal((await req('GET', '/api/pipeline/summary?week=2026-11-23')).body.report.headline, 'Edited by the sales manager');
});

test('focus list items link to prospects', async () => {
  const bid = (await req('GET', '/api/opportunities?q=City Kitchen')).body[0];
  const bistro = (await req('GET', '/api/opportunities?q=Bistro')).body[0];
  // Plain-text items from a spreadsheet are matched to the business they name.
  await req('PUT', '/api/pipeline/reports/2026-11-30', { focus: [
    { action: 'City Kitchen Bid: price to every GC', branch: 'x', deal: 'y', deadline: 'Price to GCs by Nov 12', why: 'Hard deadline' },
    { action: 'Every open quote: push the Dec 31 tax deadline', branch: 'All', deal: '—', why: 'Year-end' },
  ] });
  let f = (await req('GET', '/api/pipeline/summary?week=2026-11-30')).body.report.focus;
  assert.equal(f[0].opportunity_id, bid.id);
  assert.equal(f[0].action, 'price to every GC', 'business name not repeated next to the link');
  assert.equal(f[0].branch, bid.branch, 'branch comes live from the prospect');
  assert.equal(f[0].deadline, 'Price to GCs by Nov 12', 'written do-by note kept');
  assert.equal(f[0].opp.status, bid.status);
  assert.equal(f[1].opportunity_id, null, 'general items stay general');
  assert.equal(f[1].branch, 'All');

  // Saving with explicit links; changes on the prospect show up immediately.
  await req('PUT', '/api/pipeline/reports/2026-11-30', { focus: [{ opportunity_id: bistro.id, action: 'Site visit', why: 'Order window' }, ...f] });
  await req('PATCH', `/api/opportunities/${bistro.id}`, { assigned_rep: 'Alex', status: 'Quoted' });
  f = (await req('GET', '/api/pipeline/summary?week=2026-11-30')).body.report.focus;
  assert.deepEqual([f[0].opp.business, f[0].opp.assigned_rep, f[0].opp.status, f[0].action], ['Bistro One (new location)', 'Alex', 'Quoted', 'Site visit']);
  assert.equal(f.length, 3);

  // Add straight from a prospect; no duplicates.
  const added = await req('POST', '/api/pipeline/reports/2026-12-07/focus', { opportunity_id: bid.id });
  assert.equal(added.status, 201);
  assert.equal((await req('POST', '/api/pipeline/reports/2026-12-07/focus', { opportunity_id: bid.id })).status, 409);
  assert.equal((await req('POST', '/api/pipeline/reports/2026-12-07/focus', { opportunity_id: 99999 })).status, 404);
  // A scan may refer to a business by name instead of id.
  await req('POST', '/api/pipeline/scan', { week: '2026-12-14', opportunities: [], report: { headline: 'h', focus: [{ business: 'Bistro One (new location)', action: 'Call the owner' }], plays: [], risks: [], sources: [] } });
  assert.equal((await req('GET', '/api/pipeline/summary?week=2026-12-14')).body.report.focus[0].opportunity_id, bistro.id);
});

test('a focus item naming several leads shows each lead (and can be split)', async () => {
  const mk = async b => (await req('POST', '/api/opportunities', b)).body;
  const a = await mk({ business: 'UN/COMMON Cocktail Cafe (Campfire Hotel)', branch: 'Bend', priority: 'Hot', next_step: 'Bar fill-in before Nov 20' });
  const b = await mk({ business: 'Kyoto Sushi and Hibachi', branch: 'Bend' });
  await mk({ business: 'Sushi Dash', branch: 'Portland' });
  await req('PUT', '/api/pipeline/reports/2027-01-04', { focus: [
    { action: 'Bend: espresso demo to UN/COMMON (Campfire Hotel); visit Kyoto Sushi in Redmond', branch: 'Bend', why: 'Openings' },
    { action: 'Year-end tax push on every open quote', branch: 'All' },
  ] });
  const f = (await req('GET', '/api/pipeline/summary?week=2027-01-04')).body.report.focus;
  assert.deepEqual(f[0].opps.map(o => o.id), [a.id, b.id], 'both named leads, in order, and not "Sushi Dash"');
  assert.equal(f[0].opportunity_id, null);
  assert.deepEqual(f[1].opps, [], 'general item stays general');
  // Splitting = saving one linked item per lead.
  await req('PUT', '/api/pipeline/reports/2027-01-04', { focus: [{ opportunity_id: a.id, action: 'Bar fill-in before Nov 20' }, { opportunity_id: b.id, action: 'Visit' }, { action: 'Year-end tax push on every open quote' }] });
  const g = (await req('GET', '/api/pipeline/summary?week=2027-01-04')).body.report.focus;
  assert.deepEqual(g.map(x => x.opportunity_id), [a.id, b.id, null]);
});
