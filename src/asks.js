// Review questions: an Operator unsure where a lead goes can ask a teammate (another Operator or an Admin).
// The lead stays in To review; the question shows up for the person asked until it's answered,
// and the answer shows up for the asker. Everything clears once the lead is approved or closed.
const { db, getSettings } = require('./db');
const pipeline = require('./pipeline');

db.exec(`
CREATE TABLE IF NOT EXISTS review_asks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  opportunity_id INTEGER NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  to_name TEXT NOT NULL,
  from_name TEXT NOT NULL,
  question TEXT NOT NULL,
  reply TEXT,
  replied_by TEXT,
  replied_at TEXT,
  closed_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_asks_opp ON review_asks(opportunity_id);
`);

const err = (msg, status = 400) => Object.assign(new Error(msg), { status });
const same = (a, b) => String(a || '').trim() !== '' && String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const isOps = u => u && (u.role === 'admin' || u.role === 'operator');

// Who can be asked: active Operators and Admins, plus the owner login when it has a name.
function team() {
  const people = db.prepare("SELECT name, role FROM users WHERE disabled = 0 AND role IN ('admin', 'operator') ORDER BY name").all();
  const owner = getSettings().owner_login === false ? '' : (getSettings().owner_name || '').trim();   // the owner login is a person only while it's switched on
  if (owner && !people.some(p => same(p.name, owner))) people.push({ name: owner, role: 'admin' });
  return people;
}

// The question that's still open on a lead (only while the lead is in review and not closed).
const ACTIVE = `a.closed_at IS NULL AND o.review_status = 'pending' AND o.status NOT IN ${pipeline.CLOSED_SQL}`;
function activeFor(oppId) {
  return db.prepare(`SELECT a.* FROM review_asks a JOIN opportunities o ON o.id = a.opportunity_id WHERE a.opportunity_id = ? AND ${ACTIVE} ORDER BY a.id DESC LIMIT 1`).get(oppId) || null;
}

function ask(oppId, input, user) {
  const o = pipeline.get(Number(oppId));
  if (!o) throw err('Not found', 404);
  if (o.review_status !== 'pending' || pipeline.CLOSED.includes(o.status)) throw err('That lead is no longer waiting for review');
  const to = team().find(p => same(p.name, input.to_name));
  if (!to) throw err('Pick an Operator or Admin to ask');
  if (same(to.name, user.name)) throw err("You can't ask yourself");
  const question = String(input.question || '').trim().slice(0, 1000);
  if (!question) throw err('Write your question');
  db.prepare("UPDATE review_asks SET closed_at = datetime('now') WHERE opportunity_id = ? AND closed_at IS NULL").run(o.id);   // one open question per lead
  const info = db.prepare('INSERT INTO review_asks (opportunity_id, to_name, from_name, question) VALUES (?, ?, ?, ?)').run(o.id, to.name, user.name, question);
  pipeline.log(o.id, 'ask', `Asked ${to.name}: ${question}`, user.name);
  return db.prepare('SELECT * FROM review_asks WHERE id = ?').get(info.lastInsertRowid);
}

function reply(askId, text, user) {
  const a = db.prepare('SELECT * FROM review_asks WHERE id = ?').get(Number(askId));
  if (!a || a.closed_at) throw err('That question is no longer open', 404);
  if (!isOps(user)) throw err('Only Operators and Admins can answer', 403);
  const answer = String(text || '').trim().slice(0, 1000);
  if (!answer) throw err('Write your answer');
  db.prepare("UPDATE review_asks SET reply = ?, replied_by = ?, replied_at = datetime('now') WHERE id = ?").run(answer, user.name, a.id);
  pipeline.log(a.opportunity_id, 'ask', `${user.name} answered: ${answer}`, user.name);
  return db.prepare('SELECT * FROM review_asks WHERE id = ?').get(a.id);
}

// For the signed-in person: questions waiting on them, and answers back on questions they asked.
function forUser(user) {
  if (!user || !user.name) return { waiting: [], answered: [] };
  const rows = db.prepare(`SELECT a.*, o.business, o.priority FROM review_asks a JOIN opportunities o ON o.id = a.opportunity_id WHERE ${ACTIVE} ORDER BY a.id`).all();
  return {
    waiting: rows.filter(a => !a.reply && same(a.to_name, user.name)),
    answered: rows.filter(a => a.reply && same(a.from_name, user.name)),
  };
}

module.exports = { team, ask, reply, activeFor, forUser };
