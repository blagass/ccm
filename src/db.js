// SQLite storage using Node's built-in node:sqlite (no native deps).
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'leadflow.db');
if (DB_PATH !== ':memory:') fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  first_name TEXT DEFAULT '',
  last_name TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  company TEXT DEFAULT '',
  stage TEXT DEFAULT 'subscriber',
  score INTEGER DEFAULT 0,
  source TEXT DEFAULT '',
  tags TEXT DEFAULT '[]',
  properties TEXT DEFAULT '{}',
  unsubscribed INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS forms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  fields TEXT NOT NULL DEFAULT '[]',
  settings TEXT NOT NULL DEFAULT '{}',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  form_id INTEGER NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
  contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
  data TEXT NOT NULL,
  meta TEXT DEFAULT '{}',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS activities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  summary TEXT NOT NULL,
  detail TEXT DEFAULT '{}',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS workflows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  trigger TEXT NOT NULL,
  steps TEXT NOT NULL DEFAULT '[]',
  active INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS workflow_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workflow_id INTEGER NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  step_index INTEGER DEFAULT 0,
  status TEXT DEFAULT 'active',
  next_run_at TEXT DEFAULT (datetime('now')),
  log TEXT DEFAULT '[]',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_runs_due ON workflow_runs(status, next_run_at);
CREATE TABLE IF NOT EXISTS email_sends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL UNIQUE,
  contact_id INTEGER REFERENCES contacts(id) ON DELETE CASCADE,
  template_id INTEGER REFERENCES templates(id) ON DELETE SET NULL,
  source TEXT DEFAULT '',
  subject TEXT,
  html TEXT,
  status TEXT DEFAULT 'queued',
  error TEXT,
  opened_at TEXT,
  clicked_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
-- ---------- Sales pipeline (prospect businesses found by the weekly lead scan) ----------
CREATE TABLE IF NOT EXISTS opportunities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  list_type TEXT NOT NULL DEFAULT 'lead',     -- lead | switch | chain
  business_key TEXT NOT NULL,                  -- normalized name used for de-duplication
  priority TEXT DEFAULT 'Warm',                -- Hot | Warm | Watch
  branch TEXT DEFAULT '',
  business TEXT NOT NULL,
  location TEXT DEFAULT '',
  stage TEXT DEFAULT '',
  whats_happening TEXT DEFAULT '',
  deal_size TEXT DEFAULT '',
  deal_low INTEGER,
  deal_high INTEGER,
  decision_timeline TEXT DEFAULT '',
  deadline TEXT,                               -- optional hard date (bid close, order window) for focus ranking
  target_list TEXT DEFAULT '',
  persona TEXT DEFAULT '',
  objection TEXT DEFAULT '',
  hooks TEXT DEFAULT '',
  rebate_flag TEXT DEFAULT '',
  how_to_reach TEXT DEFAULT '',
  backup_contacts TEXT DEFAULT '',
  current_supplier TEXT DEFAULT '',            -- rep-owned ("gold") fields start here
  mutual_connections TEXT DEFAULT '',
  curtis_relationship TEXT DEFAULT '',
  next_step TEXT DEFAULT '',
  source TEXT DEFAULT '',
  source_date TEXT DEFAULT '',
  assigned_rep TEXT DEFAULT '',
  status TEXT DEFAULT 'New',
  outreach_to TEXT DEFAULT '',
  outreach_channel TEXT DEFAULT '',
  outreach_subject TEXT DEFAULT '',
  outreach_body TEXT DEFAULT '',
  first_seen_week TEXT NOT NULL,
  last_seen_week TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_opp_key ON opportunities(business_key);
CREATE TABLE IF NOT EXISTS opp_activities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  opportunity_id INTEGER NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  summary TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS personas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  titles TEXT DEFAULT '',
  description TEXT DEFAULT '',
  cares_about TEXT DEFAULT '',
  objections TEXT DEFAULT '',
  message TEXT DEFAULT '',
  channels TEXT DEFAULT '',
  materials TEXT DEFAULT ''
);
-- Hand-written parts of each week's executive summary (numbers are computed live).
CREATE TABLE IF NOT EXISTS weekly_reports (
  week_of TEXT PRIMARY KEY,
  headline TEXT DEFAULT '',
  focus TEXT DEFAULT '[]',        -- [{action, branch, deadline, deal, why}]
  plays TEXT DEFAULT '[]',        -- [{title, detail}]
  risks TEXT DEFAULT '[]',        -- [string]
  sources TEXT DEFAULT '[]',      -- [{source, reachable, notes}]
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

// Migrations for databases created by earlier versions.
// Existing rows get NULL (unknown), which a scan may refresh; new rows always record their source.
try { db.exec('ALTER TABLE weekly_reports ADD COLUMN source TEXT'); } catch { /* column exists */ }

const DEFAULT_SETTINGS = {
  company_name: 'My Company',
  from_email: process.env.FROM_EMAIL || 'hello@example.com',
  score_form_submit: 10,
  score_email_open: 2,
  score_email_click: 5,
  mql_threshold: 50, // contacts reaching this score auto-promote to MQL
  branches: ['Springfield', 'Portland', 'Bend', 'Medford', 'Boise'],
  branch_owners: {},   // { Boise: 'John', ... } new and unassigned leads go to the branch owner
  owner_name: '',
  review_new_leads: true, // new scan leads wait in the Operator review queue until approved (no automatic routing)
  show_marketing: false, // sidebar Marketing section (forms, contacts, emails…) hidden until it's in use
  branch_merges: {},    // { Portland: 'Springfield' } leads keep their location but count toward the target branch      // display name for the built-in owner login (ADMIN_PASSWORD)
  reps: [],
  owner_login: true,   // the blank-email + ADMIN_PASSWORD sign-in; Admins can switch it off once they have their own accounts
};
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
  db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(k, JSON.stringify(v));
}

function getSettings() {
  const out = {};
  for (const r of db.prepare('SELECT key, value FROM settings').all()) out[r.key] = JSON.parse(r.value);
  return out;
}
function setSettings(obj) {
  const stmt = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  for (const [k, v] of Object.entries(obj)) if (k in DEFAULT_SETTINGS) stmt.run(k, JSON.stringify(v));
  return getSettings();
}

// Parse JSON columns on rows coming out of the DB.
const JSON_COLS = ['focus', 'plays', 'risks', 'sources', 'tags', 'properties', 'fields', 'settings', 'data', 'meta', 'detail', 'trigger', 'steps', 'log'];
function parse(row) {
  if (!row) return row;
  const out = { ...row };
  for (const c of JSON_COLS) if (typeof out[c] === 'string') { try { out[c] = JSON.parse(out[c]); } catch {} }
  return out;
}

module.exports = { db, DB_PATH, parse, getSettings, setSettings };
