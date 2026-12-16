// Email leads to field reps. Admins keep a list of reps (name, email, branch; no login needed).
// Branch managers pick one of their branch's reps and send one lead, or several in one email.
// The lead is assigned to that rep and its history records who emailed it to whom.
const { db } = require('./db');
const pipeline = require('./pipeline');
const mailer = require('./mailer');

db.exec(`
CREATE TABLE IF NOT EXISTS field_reps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  branch TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS rep_emails (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rep_id INTEGER,
  rep_name TEXT,
  to_email TEXT,
  from_name TEXT,
  lead_ids TEXT,
  note TEXT,
  subject TEXT,
  status TEXT,
  error TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);`);

const MAX_LEADS = 25;
const err = (msg, status = 400) => Object.assign(new Error(msg), { status });
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const esc = mailer.escapeHtml;

function list() { return db.prepare('SELECT * FROM field_reps ORDER BY branch, name').all(); }
function get(id) { return db.prepare('SELECT * FROM field_reps WHERE id = ?').get(Number(id)); }

function clean({ name, email, branch } = {}) {
  name = String(name || '').trim(); email = String(email || '').trim().toLowerCase(); branch = String(branch || '').trim();
  if (!name) throw err('Name is required');
  if (!EMAIL_RE.test(email)) throw err('A valid email is required');
  if (!branch) throw err('Branch is required');
  return { name, email, branch };
}
function create(data) {
  const r = clean(data);
  const id = db.prepare('INSERT INTO field_reps (name, email, branch) VALUES (?, ?, ?)').run(r.name, r.email, r.branch).lastInsertRowid;
  return get(id);
}
function update(id, data) {
  const cur = get(id); if (!cur) return null;
  const r = clean({ ...cur, ...data });
  db.prepare('UPDATE field_reps SET name = ?, email = ?, branch = ? WHERE id = ?').run(r.name, r.email, r.branch, cur.id);
  return get(cur.id);
}
function remove(id) { db.prepare('DELETE FROM field_reps WHERE id = ?').run(Number(id)); }

// ---------- The email ----------
const short = s => String(s || '').split(/\s[–(]/)[0];
const para = s => esc(s).replace(/\n/g, '<br>');
function leadBlock(o) {
  const base = mailer.BASE_URL();
  const rows = [
    ['Location', o.location], ['Stage', o.stage], ["What's happening", o.whats_happening],
    ['Est. deal size', o.deal_size], ['Decision timeline', o.decision_timeline], ['Deadline', o.deadline],
    ['How to reach (first try)', o.how_to_reach], ['Backup contacts', o.backup_contacts],
    ['Conversation starters', o.hooks], ['Likely objection → response', o.objection], ['Next step', o.next_step],
  ].filter(([, v]) => v);
  const color = { Hot: '#b91c1c', Warm: '#b45309', Watch: '#475569' }[o.priority] || '#475569';
  return `<div style="border:1px solid #dbe3ee;border-left:4px solid ${color};border-radius:8px;padding:14px 16px;margin:0 0 16px">
  <div style="font-size:17px;font-weight:700;color:#0b2545">${esc(o.business)}
    <span style="font-size:12px;font-weight:700;color:${color};margin-left:6px">${esc(String(o.priority || '').toUpperCase())}</span></div>
  <table style="border-collapse:collapse;margin-top:8px;font-size:14px;width:100%">${rows.map(([k, v]) =>
    `<tr><td style="padding:4px 12px 4px 0;color:#64748b;vertical-align:top;white-space:nowrap">${esc(k)}</td><td style="padding:4px 0;vertical-align:top">${para(v)}</td></tr>`).join('')}</table>
  <div style="margin-top:10px;font-size:13px"><a href="${base}/#/pipeline/${o.id}" style="color:#1d4ed8">Open in My Curtis</a></div></div>`;
}
function compose(rep, leads, note, fromName) {
  const n = leads.length;
  const subject = n === 1
    ? `${leads[0].priority === 'Hot' ? 'Hot lead' : 'New lead'}: ${short(leads[0].business)} (from ${fromName})`
    : `${n} leads for you from ${fromName}`;
  const first = String(rep.name).split(/\s+/)[0];
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#1e293b;max-width:640px">
  <p>Hi ${esc(first)},</p>
  <p>${esc(fromName)} assigned ${n === 1 ? 'this lead' : `these ${n} leads`} to you.</p>
  ${note ? `<div style="background:#f1f5f9;border-radius:8px;padding:12px 14px;margin:0 0 16px"><b>Note from ${esc(fromName)}:</b><br>${para(note)}</div>` : ''}
  ${leads.map(leadBlock).join('\n')}
  <p style="font-size:13px;color:#64748b">Reply to this email to reach ${esc(fromName)}.</p></div>`;
  return { subject, html };
}

// Check everything before sending; canSee(o) is the caller's branch access rule.
function prepare({ lead_ids, rep_id, note } = {}, user, canSee) {
  const ids = [...new Set((Array.isArray(lead_ids) ? lead_ids : [lead_ids]).map(Number).filter(Boolean))];
  if (!ids.length) throw err('Pick at least one lead');
  if (ids.length > MAX_LEADS) throw err(`You can send up to ${MAX_LEADS} leads in one email`);
  const rep = get(rep_id);
  if (!rep) throw err('Pick a rep');
  const leads = ids.map(id => pipeline.get(id));
  if (leads.some(o => !o || !canSee(o) || o.review_status === 'pending')) throw err('One or more of those leads is not available to you', 404);
  if (!canSee({ branch: rep.branch })) throw err(`${rep.name} isn't one of your branch's reps`, 403);
  return { ids, rep, leads, note: String(note || '').trim().slice(0, 2000), fromName: user.name };
}

function preview(body, user, canSee) {
  const p = prepare(body, user, canSee);
  return { to: `${p.rep.name} <${p.rep.email}>`, ...compose(p.rep, p.leads, p.note, p.fromName) };
}

async function send(body, user, canSee, onAssigned) {
  const p = prepare(body, user, canSee);
  // Assign first: the lead belongs to the rep even if the email fails (it can be resent).
  for (const o of p.leads) {
    if (o.assigned_rep !== p.rep.name) pipeline.update(o.id, { assigned_rep: p.rep.name }, { actor: user.name });
    onAssigned && onAssigned(o.id);
  }
  const leads = p.ids.map(id => pipeline.get(id));
  const { subject, html } = compose(p.rep, leads, p.note, p.fromName);
  const replyTo = user.email && EMAIL_RE.test(user.email) ? user.email : undefined;
  let status = mailer.isLive() ? 'sent' : 'not_sent', error = null;
  try { await mailer.deliver({ from: require('./db').getSettings().from_email, to: p.rep.email, subject, html, replyTo }); }
  catch (e) { status = 'failed'; error = e.message; }
  db.prepare('INSERT INTO rep_emails (rep_id, rep_name, to_email, from_name, lead_ids, note, subject, status, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(p.rep.id, p.rep.name, p.rep.email, user.name, JSON.stringify(p.ids), p.note, subject, status, error);
  const others = p.ids.length > 1 ? ` (with ${p.ids.length - 1} other lead${p.ids.length === 2 ? '' : 's'})` : '';
  for (const id of p.ids) {
    pipeline.log(id, 'email', status === 'failed' ? `Email to ${p.rep.name} failed: ${error}`
      : status === 'sent' ? `Emailed to ${p.rep.name}${others}` : `Assigned to ${p.rep.name}; email not sent (email isn't set up)`, user.name);
  }
  return { status, error, rep: p.rep.name, email: p.rep.email, count: p.ids.length, leads };
}

module.exports = { MAX_LEADS, list, get, create, update, remove, preview, send };
