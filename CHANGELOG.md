# Changelog

## Unreleased

- **Only Admins delete, and there's a trash**: deleting a lead (and contacts, forms, templates, workflows, personas) is Admin-only; reps, managers and Operators no longer see Delete. Deleted leads go to **Settings → Trash** for 30 days with their history, open questions and linked tasks, and can be restored (unless the weekly scan has added the business again).
- **Daily backups**: a full copy of the database is saved every day in a `backups` folder next to it (last 14 kept). **Settings → Backups** lists them, makes one now, and downloads any of them to keep off the server.
- **Security tune-up**: browser protections on every page (no framing except hosted forms, no content sniffing, strict referrer, HTTPS-only); sign-in limits now use the visitor's real address (a faked X-Forwarded-For can't dodge them) and also lock an account for 15 minutes after 10 wrong passwords from anywhere; patched versions of two libraries the Excel import/export uses (unzipper, uuid). Admins can check what address the app sees at `/api/admin/request-info`.
- **Forgot password?** on the sign-in page: enter your email and get a one-time link (valid 1 hour) to choose a new password. It gives the same answer whether or not the email has an account, sends nothing to disabled accounts, and is limited to 3 emails an hour per account and 5 requests per 15 minutes per network address. A new request replaces the previous link. Self-service resets show under Pending invites as "Forgot password (self-service)".
- **Switch off the owner login**: Settings → General has "Allow the owner login" (leave email blank + admin password). Untick it once Admins sign in with their own email: the blank-email sign-in and its sessions stop working and the hint leaves the login page. It can't be switched off without an Admin account, and the last Admin can't be removed, disabled or demoted while it's off.
- **What's new in the welcome popup**: a "What's new in My Curtis" section lists recent app updates (last 30 days, up to 3, "New" for the first week), worded for each person's role and linking to the feature; "See all updates" shows older ones. Updates are listed in `src/updates.js`.
- **Email leads to reps**: Admins keep a **Reps** list on the Users page (name, email, branch; reps don't need a login). On a lead, **✉ Assign & email** sends it to one of that branch's reps with an optional note and a preview; on a Branch page, tick several leads and send them in one email (up to 25). The lead is assigned to the rep, the email carries the lead details, replies go to the sender, and the lead history records "Emailed to Keil by Nyles". Branch managers see only their branch's reps and leads; Operators and Admins can send for any branch. If the email fails, the lead stays assigned and the error is shown.
- **"Already a Customer"**: the "Already a customer" status and the "✓ Customer" button are now "Already a Customer"; existing leads are updated automatically.
- **Email works on Railway**: when email is set up with Resend (SMTP host `smtp.resend.com`, or a `RESEND_API_KEY` variable), emails are sent over HTTPS through Resend's API instead of SMTP, which Railway blocks on most plans. Other SMTP servers now time out after ~10s instead of hanging. Invite and Reset password buttons show "Sending…", then scroll to the result and say whether the email went out.
- **Ask a teammate (review questions)**: in To review, **Ask…** sends a question about a lead to another Operator or Admin (e.g. "Bend or Medford?"). The lead stays in review. The person asked sees it first: top quick win in their welcome popup, a banner at the top of the Executive Summary, a "Questions for you" panel at the top of To review where they answer in place, and a teal badge in the sidebar. The answer goes back the same way to the asker ("Jordan answered: Medford"). Filters for "Waiting on me" and "My questions". Questions and answers are kept in the lead's history and clear once the lead is approved or closed.
- **Not looked at yet** (Operators and Admins, `#/followup`): approved leads nobody in their branch has opened, grouped by branch and person, with days waiting. Red = Hot and waiting 3+ days or a deadline within a week; orange = waiting more than a week. A lead counts as looked at once its branch manager or assigned person opens it, or anyone outside the Operator/Admin team updates it (status, note, task); Operators opening it doesn't count. Moving a lead to another branch starts the clock over. Sidebar badge (urgent count), an Executive Summary banner, and a welcome item for Operators when leads sit unopened 3+ days.
- **Reminders**: Build reminder drafts a friendly, editable note listing the chosen leads with a link to the person's list; Copy for Outlook/Teams, or Send in My Curtis. The recipient sees it first in their welcome popup and as a card on their branch page (with a new "Not opened yet" tab); it clears itself once the leads are opened or closed, or can be dismissed. Each group shows when it was last reminded and how many leads were opened since. Email delivery comes later.
- **Operator review queue (To review)**: new leads from the weekly scan wait for an Operator or Admin instead of routing straight to branches. Approve (to the suggested or another branch), mark Already a customer / Not interested, or flag Needs info; approve selected or all at once. Branch managers and reps don't see leads until they're approved. Banner on the Executive Summary and branch pages, sidebar count, and a review item first in the Operator/Admin welcome. Setting to turn it off (Settings → General).
- **Branch managers see only their branch**: leads, search, lead pages, calendar and branch page are limited to their branch (enforced by the server); the Executive Summary, focus-list editing and Excel export are company-wide and not available to them.
- **Operator role**: sees the Executive Summary, every branch, the Pipeline and Calendar, and can move leads between branches and route unassigned leads; users and settings stay admin-only. Operators get the team-picture welcome.
- **Already a customer / Not interested**: new buttons on lead tables and briefs (and statuses). The lead closes, drops off open lists and totals, and the weekly scan skips it from then on; changing the status back resumes tracking.
- **Assigned branch**: lead tables and the lead brief show an Assigned branch dropdown (with the person underneath) instead of Assigned rep. Admins and branch managers can move a lead to another branch; it goes to that branch's owner, is logged, and the weekly scan keeps the move. Reps see it read-only.
- **Branch Manager role**: invite someone as Branch Manager for a branch (e.g. Kevin → Medford). They become that branch's owner (leads route to them, placeholder leads move to them), land on their branch page when they sign in, and get a branch version of the daily welcome. Same permissions as reps; users and settings stay admin-only.
- **Branch merges**: Portland is merged into Springfield (owner Nyles). Portland/Salem leads keep their location but count toward Springfield on the branch page, the Executive Summary, routing and the Excel export. Set in settings (`branch_merges`); removing the merge restores a separate Portland branch.
- **Branch pages** (`#/branch/Boise` etc.): tiles for open, Hot, new this week, pipeline, Hot with no rep, still New, deadlines in the next 14 days, won/lost; this week's focus narrowed to the branch (or suggested from its Hot leads); a three-week "coming up" list with deadlines, tasks and overdue items; the branch's leads with tabs and inline rep/status; who's working what; status breakdown; recent activity. "Branches" in the sidebar opens your own branch if you own one; the Executive Summary's branch table links to each page.

## Alpha 1.0 (`1.0.0-alpha`): 2026-11-09

First saved version of **My Curtis**: Curtis Restaurant Equipment's sales pipeline, lead and marketing app.

**Sales pipeline**
- New leads, switch prospects and chain & franchisee accounts with all 23 columns of the weekly lead workbook; one list per business.
- Executive Summary: live tiles, focus list linked to prospects (multi-lead items, split, reorder, add from a brief), pipeline by branch, plays, risks, sources, rep workload; prints on one page.
- One-page brief per lead with persona quick read, relationship intel, outreach email, tasks and activity log.
- Weekly workbook import and Excel export in the same layout; reps' updates carry over week to week.
- Automated Monday 5:39am (Pacific) lead scan on Opus 5.5 writing straight into the app; imported or hand-edited weekly notes are never overwritten.
- Branch owners (Boise: John, Bend: Scott, Springfield: Nyles, Medford: Kevin) with automatic assignment; first-name placeholders switch to full names when people join.

**Team & daily use**
- Team accounts with invite links, Admin/Rep roles, password resets, disable/remove, and the owner login.
- Calendar: tasks, deadlines, focus actions and scan days; overdue tasks roll forward; Mine/Everyone.
- Daily welcome popup with quick wins (team picture for admins, personal for reps).
- Curtis look and feel: logo, colors and fonts from curtisresteq.com.

**Marketing**
- Form builder with embed / hosted page / API, contacts with lifecycle stages and lead scoring, email templates with open/click tracking and unsubscribe, workflows, broadcasts.

**Known gaps at Alpha 1.0**
- Email delivery needs SMTP (SendGrid) settings in Railway; until then emails go to the Outbox only.
- Form submissions create marketing contacts, not pipeline leads.
- Portland has no branch owner.
