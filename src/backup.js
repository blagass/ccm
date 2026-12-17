// Daily database backups: one copy per day in a "backups" folder next to the database,
// the last 14 kept. Admins can make one now and download any of them (Settings) to keep
// a copy off the server. Also empties trash older than 30 days.
const fs = require('fs');
const path = require('path');
const { db, DB_PATH } = require('./db');
const trash = require('./trash');

const KEEP = 14;
const DIR = process.env.BACKUP_DIR || (DB_PATH === ':memory:' ? null : path.join(path.dirname(DB_PATH), 'backups'));
const NAME_RE = /^mycurtis-(\d{4}-\d{2}-\d{2})\.db$/;
const today = () => new Date().toISOString().slice(0, 10);

function list() {
  if (!DIR || !fs.existsSync(DIR)) return [];
  return fs.readdirSync(DIR).filter(f => NAME_RE.test(f)).sort().reverse().map(name => {
    const st = fs.statSync(path.join(DIR, name));
    return { name, date: name.match(NAME_RE)[1], size: st.size, created_at: st.mtime.toISOString() };
  });
}

// A consistent copy of the live database (SQLite VACUUM INTO), written to a temp file then
// renamed so a half-written file never looks like a backup. Today's copy is replaced.
function create() {
  if (!DIR) throw Object.assign(new Error('Backups are not available for this database'), { status: 400 });
  fs.mkdirSync(DIR, { recursive: true });
  const name = `mycurtis-${today()}.db`, final = path.join(DIR, name), tmp = final + '.tmp';
  if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  db.prepare('VACUUM INTO ?').run(tmp);
  fs.renameSync(tmp, final);
  for (const old of list().slice(KEEP)) fs.unlinkSync(path.join(DIR, old.name));
  return list().find(b => b.name === name);
}

function file(name) {
  if (!DIR || !NAME_RE.test(String(name))) return null;
  const p = path.join(DIR, name);
  return fs.existsSync(p) ? p : null;
}

function daily() {
  try { trash.purge(); } catch (e) { console.error('Trash clean-up failed:', e.message); }
  if (!DIR) return;
  try { if (!list().some(b => b.date === today())) { create(); console.log(`Backup saved (${today()})`); } }
  catch (e) { console.error('Backup failed:', e.message); }
}
// First check a minute after start, then hourly (a new day's backup is made on the first check that day).
function start() {
  setTimeout(daily, 60e3).unref();
  setInterval(daily, 3600e3).unref();
}

module.exports = { KEEP, DIR, list, create, file, daily, start };
