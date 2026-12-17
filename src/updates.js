// "What's new" in the daily welcome popup. Add the newest update at the top.
// roles: who sees it (admin, operator, manager, rep). text: one string, or per role with a `default`.
const UPDATES = [
  {
    date: '2026-12-17', icon: '📱', title: 'A fresh Curtis look, and it works on your phone',
    roles: ['admin', 'operator', 'manager', 'rep'],
    text: 'My Curtis now matches curtisresteq.com: Curtis colors, bold headlines and the arcs. Open it on your phone too: tap Menu at the top to get around, and swipe wide tables sideways.',
  },
  {
    date: '2026-12-17', icon: '📄', title: 'Excel import and export removed',
    roles: ['admin', 'operator'],
    text: 'The "Import weekly file" and "Export to Excel" buttons are gone, so the app no longer relies on an outside spreadsheet library with known security issues. Leads still arrive with the weekly scan, and you can add one by hand. Print still works on every page.',
  },
  {
    date: '2026-12-17', icon: '🗄️', title: 'Trash and daily backups',
    roles: ['admin'],
    text: 'Only Admins can delete leads now, and deleted leads sit in Settings → Trash for 30 days so you can restore them. The whole database is also backed up every day (last 14 kept); download one now and then to keep a copy off the server.',
    href: '#/settings',
  },
  {
    date: '2026-12-17', icon: '🔐', title: 'Forgot your password? Reset it yourself',
    roles: ['admin', 'operator', 'manager', 'rep'],
    text: 'Click “Forgot password?” on the sign-in page and enter your email. You\'ll get a link to choose a new password (it works for 1 hour).',
  },
  {
    date: '2026-12-17', icon: '🔒', title: 'Owner login switched off',
    roles: ['admin'],
    text: 'The blank-email sign-in is off; everyone signs in with their own email. If you ever need it back, it\'s the “Allow the owner login” box in Settings → General.',
    href: '#/settings',
  },
  {
    date: '2026-12-16', icon: '✉️', title: 'Email leads to your reps',
    roles: ['admin', 'operator', 'manager'],
    text: {
      manager: 'Open a lead and click “✉ Assign & email” to send it to one of your reps, or tick several on your Branch page and send them in one email. Their replies come straight to you.',
      admin: 'Add reps (name, email, branch) in the new Reps list on the Users page. Branch managers can then email leads to them, one at a time or several in one email.',
      default: 'Branch managers can now email leads to their reps. You can too, for any branch: “✉ Assign & email” on a lead, or tick several on a Branch page.',
    },
    href: { admin: '#/users', manager: '#/branch' },
  },
  {
    date: '2026-12-16', icon: '✓', title: '“Already a Customer”',
    roles: ['admin', 'operator', 'manager', 'rep'],
    text: 'The “Customer” close-out button and status are now called “Already a Customer”. Same as before: the lead closes and the weekly scan skips it.',
  },
  {
    date: '2026-12-07', icon: '🔑', title: 'Invites and password resets by email',
    roles: ['admin'],
    text: 'Invites and “Reset password” on the Users page now email the link to the person. You still get the link to copy, just in case.',
    href: '#/users',
  },
  {
    date: '2026-11-19', icon: '❓', title: 'Ask a teammate',
    roles: ['admin', 'operator'],
    text: 'Not sure where a lead belongs? In To review, click “Ask…” to send the question to another Operator or Admin. The lead waits in review until you approve it.',
    href: '#/review',
  },
  {
    date: '2026-11-12', icon: '👀', title: 'Not looked at yet, and reminders',
    roles: ['admin', 'operator'],
    text: 'See which approved leads no one in the branch has opened yet, and send the branch a reminder in one click.',
    href: '#/followup',
  },
  {
    date: '2026-11-12', icon: '📣', title: 'Reminders from your Operator',
    roles: ['manager'],
    text: 'When an Operator sends a reminder about leads waiting to be opened, it shows at the top of your Branch page and in this popup.',
    href: '#/branch',
  },
];

const RECENT_DAYS = 30;
const SHOW = 3;
const forRole = (v, role) => (v && typeof v === 'object') ? (v[role] ?? v.default ?? null) : (v ?? null);
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400e3);

// Updates for this person: newest first. `recent` (last 30 days, up to 3) shows in the popup;
// `more` is the rest of their history, behind "See all updates".
function forUser(user, today) {
  const role = user?.role || 'rep';
  const mine = UPDATES
    .filter(u => u.roles.includes(role) && u.date <= today)
    .map(u => ({ date: u.date, icon: u.icon, title: u.title, text: forRole(u.text, role), href: forRole(u.href, role), new: daysBetween(u.date, today) <= 7 }))
    .sort((a, b) => b.date.localeCompare(a.date));
  const recent = mine.filter(u => daysBetween(u.date, today) <= RECENT_DAYS).slice(0, SHOW);
  return { recent, more: mine.slice(recent.length) };
}

module.exports = { UPDATES, forUser };
