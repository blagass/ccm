// "What's new" in the welcome popup: each role sees its own updates, newest first.
const test = require('node:test');
const assert = require('node:assert/strict');
const { UPDATES, forUser } = require('../src/updates');

test('every update is well formed', () => {
  for (const u of UPDATES) {
    assert.match(u.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(u.title && u.icon && u.roles.length, u.title);
    for (const r of u.roles) assert.ok(['admin', 'operator', 'manager', 'rep'].includes(r), `${u.title}: ${r}`);
    for (const r of u.roles) assert.ok(typeof u.text === 'string' || u.text[r] || u.text.default, `${u.title} has text for ${r}`);
  }
});

test('managers get the manager wording and link; reps never see manager-only updates', () => {
  const m = forUser({ role: 'manager' }, '2026-12-16');
  assert.equal(m.recent[0].title, 'Email leads to your reps');
  assert.match(m.recent[0].text, /Assign & email/);
  assert.equal(m.recent[0].href, '#/branch');
  assert.equal(m.recent[0].new, true);
  const r = forUser({ role: 'rep' }, '2026-12-16');
  assert.deepEqual([...r.recent, ...r.more].map(u => u.title), ['“Already a Customer”']);
});

test('the popup shows at most 3 recent updates; older ones sit behind "See all"', () => {
  const a = forUser({ role: 'admin' }, '2026-12-16');
  assert.equal(a.recent.length, 3);
  assert.equal(a.recent[0].href, '#/users');
  assert.ok(a.more.length >= 1);
  const later = forUser({ role: 'admin' }, '2027-03-01');
  assert.equal(later.recent.length, 0, 'nothing recent after 30 days');
  assert.equal(later.more[0].new, false);
  assert.equal(forUser({ role: 'admin' }, '2026-11-01').recent.length, 0, 'no updates from the future');
});
