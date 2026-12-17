// Deleted leads go to a trash for 30 days, where an Admin can restore them, history and all.
// The lead row (with its id), its activity history and open review questions are kept as a
// snapshot; tasks keep their row and are re-linked on restore.
const { db } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS trash (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  opportunity_id INTEGER NOT NULL,
  business TEXT,
  branch TEXT,
  data TEXT NOT NULL,
  deleted_by TEXT,
  deleted_at TEXT DEFAULT (datetime('now'))
);`);

const KEEP_DAYS = 30;
const err = (msg, status = 400) => Object.assign(new Error(msg), { status });
const cols = table => db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
const hasTable = t => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);

function tx(fn) {
  db.exec('BEGIN');
  try { const out = fn(); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
function insertRow(table, row) {
  const keys = Object.keys(row).filter(k => cols(table).includes(k));
  db.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map(k => row[k]));
}

function moveToTrash(id, actor) {
  const opp = db.prepare('SELECT * FROM opportunities WHERE id = ?').get(Number(id));
  if (!opp) return null;
  return tx(() => {
    const snap = {
      opportunity: opp,
      activities: db.prepare('SELECT * FROM opp_activities WHERE opportunity_id = ? ORDER BY id').all(opp.id),
      asks: hasTable('review_asks') ? db.prepare('SELECT * FROM review_asks WHERE opportunity_id = ?').all(opp.id) : [],
      task_ids: hasTable('tasks') ? db.prepare('SELECT id FROM tasks WHERE opportunity_id = ?').all(opp.id).map(r => r.id) : [],
    };
    const t = db.prepare('INSERT INTO trash (opportunity_id, business, branch, data, deleted_by) VALUES (?, ?, ?, ?, ?)')
      .run(opp.id, opp.business, opp.branch, JSON.stringify(snap), actor || '');
    db.prepare('DELETE FROM opportunities WHERE id = ?').run(opp.id);
    return { trash_id: Number(t.lastInsertRowid), business: opp.business };
  });
}

function list() {
  return db.prepare(`SELECT id, opportunity_id, business, branch, deleted_by, deleted_at,
      date(deleted_at, '+${KEEP_DAYS} days') AS purge_on FROM trash ORDER BY id DESC`).all();
}

function restore(trashId, actor) {
  const t = db.prepare('SELECT * FROM trash WHERE id = ?').get(Number(trashId));
  if (!t) throw err('That item is no longer in the trash', 404);
  const snap = JSON.parse(t.data);
  const o = snap.opportunity;
  const clash = db.prepare('SELECT id, business FROM opportunities WHERE business_key = ? OR id = ?').get(o.business_key, o.id);
  if (clash) throw err(`"${clash.business}" is already in the pipeline (the weekly scan may have added it again), so this copy can't be restored.`, 409);
  return tx(() => {
    insertRow('opportunities', o);
    for (const a of snap.activities || []) insertRow('opp_activities', a);
    if (hasTable('review_asks')) for (const a of snap.asks || []) insertRow('review_asks', a);
    if (hasTable('tasks') && snap.task_ids?.length) {
      const st = db.prepare('UPDATE tasks SET opportunity_id = ? WHERE id = ? AND opportunity_id IS NULL');
      for (const tid of snap.task_ids) st.run(o.id, tid);
    }
    db.prepare("INSERT INTO opp_activities (opportunity_id, type, summary, user_name) VALUES (?, 'restore', ?, ?)")
      .run(o.id, `Restored from the trash (deleted by ${t.deleted_by || 'someone'} on ${String(t.deleted_at).slice(0, 10)})`, actor || null);
    db.prepare('DELETE FROM trash WHERE id = ?').run(t.id);
    return { id: o.id, business: o.business };
  });
}

function purge() {
  return db.prepare(`DELETE FROM trash WHERE deleted_at < datetime('now', '-${KEEP_DAYS} days')`).run().changes;
}

module.exports = { KEEP_DAYS, moveToTrash, list, restore, purge };
