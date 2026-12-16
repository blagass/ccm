/* Email leads to field reps: the "Assign & email" window (one lead or several), and the
   Admin's Reps list on the Users page. Reps are kept by Admins: name, email, branch; no login. */
'use strict';

const canSendLeads = () => ME && ['admin', 'operator', 'manager'].includes(ME.role);

// leads: [{ id, business, priority, branch }]; onDone(result) after a send.
async function openRepMail(leads, onDone) {
  if (!leads.length) return;
  let choices;
  try { choices = await GET('/rep-choices'); } catch (err) { return toast(err.message, true); }
  if (leads.length > choices.max) return toast(`You can send up to ${choices.max} leads in one email. Untick a few and try again.`, true);
  // Suggest reps from the leads' branch first.
  const m = await pmeta();
  const branches = new Set(leads.map(o => currentBranchOf(o, m)).filter(Boolean));
  const reps = [...choices.reps].sort((a, b) => (branches.has(b.branch) - branches.has(a.branch)) || a.branch.localeCompare(b.branch) || a.name.localeCompare(b.name));
  const prior = leads.length === 1 ? reps.find(r => r.name === leads[0].assigned_rep) : null;
  const short = s => esc(String(s || '').split(/\s[–(]/)[0]);
  const where = [...branches].join(', ') || 'this branch';

  const wrap = document.createElement('div');
  wrap.className = 'welcome-backdrop repmail';
  wrap.innerHTML = `<div class="welcome-card rm-card" role="dialog" aria-modal="true" aria-labelledby="rm-title">
    <button class="welcome-x" data-rm-close aria-label="Close">×</button>
    <h2 id="rm-title">✉ Assign & email ${leads.length === 1 ? 'this lead' : `${leads.length} leads`}</h2>
    <div class="rm-leads">${leads.map(o => `<span>${priPill(o.priority)} ${short(o.business)}</span>`).join('')}</div>
    ${reps.length ? `
      <label class="f" for="rm-rep">Send to</label>
      <select id="rm-rep">${reps.length > 1 && !prior ? '<option value="">Pick a rep…</option>' : ''}${reps.map(r => `<option value="${r.id}" ${prior && prior.id === r.id ? 'selected' : ''}>${esc(r.name)} (${esc(r.branch)}) · ${esc(r.email)}</option>`).join('')}</select>
      <label class="f" for="rm-note" style="margin-top:10px">Note to the rep (optional)</label>
      <textarea id="rm-note" placeholder="e.g. Call them before Friday; they asked about a walk-in cooler." style="min-height:70px"></textarea>
      <p class="muted small" style="margin:8px 0 0">The ${leads.length === 1 ? 'lead is' : 'leads are'} assigned to the rep, and they get one email with the details. Their replies come to ${ME?.email ? esc(ME.email) : 'you'}.</p>
      ${choices.email_on ? '' : '<p class="err small">Email isn\'t set up yet, so the leads will be assigned but no email will go out.</p>'}
      <div id="rm-preview" class="rm-preview hidden"></div>
      <div class="welcome-actions" style="margin-top:14px"><button class="btn" id="rm-prev">Preview</button><button class="btn primary" id="rm-send">Assign & send</button></div>`
    : `<div class="welcome-tip" style="margin-top:12px">No reps are set up for ${esc(where)} yet. Ask an Admin to add them on the Users page.</div>
       <div class="welcome-actions" style="margin-top:14px"><button class="btn" data-rm-close>Close</button></div>`}
  </div>`;
  document.body.appendChild(wrap);
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  wrap.addEventListener('click', e => { if (e.target === wrap || e.target.closest('[data-rm-close]')) close(); });
  if (!reps.length) return;

  const body = () => ({ lead_ids: leads.map(o => o.id), rep_id: Number($('#rm-rep', wrap).value), note: $('#rm-note', wrap).value });
  const needRep = () => { if ($('#rm-rep', wrap).value) return false; toast('Pick a rep first', true); $('#rm-rep', wrap).focus(); return true; };
  $('#rm-prev', wrap).onclick = async () => {
    if (needRep()) return;
    try {
      const p = await POST('/rep-emails/preview', body());
      const box = $('#rm-preview', wrap);
      box.classList.remove('hidden');
      box.innerHTML = `<div class="small"><b>To:</b> ${esc(p.to)}<br><b>Subject:</b> ${esc(p.subject)}</div><iframe sandbox title="Email preview"></iframe>`;
      $('iframe', box).srcdoc = p.html;
    } catch (err) { toast(err.message, true); }
  };
  $('#rm-send', wrap).onclick = async () => {
    if (needRep()) return;
    const btn = $('#rm-send', wrap);
    btn.disabled = true; btn.textContent = 'Sending…';
    try {
      const r = await POST('/rep-emails', body());
      close();
      const what = r.count === 1 ? 'Lead' : `${r.count} leads`;
      if (r.status === 'sent') toast(`${what} assigned to ${r.rep} and emailed to ${r.email}`);
      else if (r.status === 'failed') toast(`${what} assigned to ${r.rep}, but the email failed: ${r.error}`, true);
      else toast(`${what} assigned to ${r.rep}. No email sent (email isn't set up).`, true);
      onDone && onDone(r);
    } catch (err) { toast(err.message, true); btn.disabled = false; btn.textContent = 'Assign & send'; }
  };
}

// ---------- Users page: the Admin's Reps list ----------
function repsCard(reps, branches) {
  const bopts = sel => branches.map(b => `<option ${b === sel ? 'selected' : ''}>${esc(b)}</option>`).join('');
  return `<div class="card" id="reps-card"><h2>Reps <span class="muted small" style="font-weight:400">(no login; branch managers email leads to them)</span></h2>
    ${reps.length ? `<table><tr><th>Name</th><th>Email</th><th>Branch</th><th></th></tr>
      ${reps.map(r => `<tr data-rep="${r.id}"><td><input data-rf="name" value="${esc(r.name)}"></td><td><input data-rf="email" type="email" value="${esc(r.email)}"></td>
        <td><select data-rf="branch" style="width:auto">${bopts(r.branch)}</select></td><td><button class="btn sm danger" data-rep-del="${r.id}" data-name="${esc(r.name)}">Remove</button></td></tr>`).join('')}</table>`
      : '<div class="muted">No reps yet. Add one below.</div>'}
    <form id="rep-add" class="row" style="margin-top:12px;flex-wrap:wrap;gap:8px">
      <input name="name" placeholder="Name (e.g. Keil Smith)" required style="flex:1 1 140px">
      <input name="email" type="email" placeholder="Email" required style="flex:1 1 180px">
      <select name="branch" style="width:auto">${bopts(branches[0])}</select>
      <button class="btn primary auto">Add rep</button></form></div>`;
}
function wireRepsCard(reload) {
  const card = $('#reps-card'); if (!card) return;
  $('#rep-add', card).onsubmit = async e => {
    e.preventDefault();
    const f = e.target;
    try { const r = await POST('/field-reps', { name: f.name.value, email: f.email.value, branch: f.branch.value }); toast(`Added ${r.name}`); reload(); }
    catch (err) { toast(err.message, true); }
  };
  $$('[data-rep] [data-rf]', card).forEach(el => el.onchange = async () => {
    try { await PATCH('/field-reps/' + el.closest('[data-rep]').dataset.rep, { [el.dataset.rf]: el.value }); toast('Saved'); }
    catch (err) { toast(err.message, true); reload(); }
  });
  $$('[data-rep-del]', card).forEach(b => b.onclick = async () => {
    if (!confirm(`Remove ${b.dataset.name} from the reps list? Leads already assigned to them stay assigned.`)) return;
    try { await DEL('/field-reps/' + b.dataset.repDel); reload(); } catch (err) { toast(err.message, true); }
  });
}
