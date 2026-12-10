(() => {
const C = window.EVENTEASE_CONFIG || {};
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const inr = n => '₹' + Number(n || 0).toLocaleString('en-IN');
const initials = s => String(s || 'U').split(/\s+/).slice(0, 2).map(x => x[0]).join('').toUpperCase();
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const fmt = d => d ? new Date(d + 'T00:00').toLocaleDateString('en-IN', {day:'numeric', month:'short', year:'numeric'}) : '';
const sum = (a, k) => a.reduce((s, x) => s + Number(x[k] || 0), 0);
const configured = C.url && C.anonKey && !C.url.includes('YOUR-PROJECT');
const sb = configured ? supabase.createClient(C.url, C.anonKey) : null;
const CATS = ['Venue','Food','Decor','Printing','Equipment','Prizes','Marketing','Transport','Other'];
const S = {user:null, events:[], mine:[], cur:null, d:{}, roles:{}, tab:'dashboard', authMode:'in'};

const TABLES = {
  tasks: {one:'task', f:[
    {k:'title', l:'Task', req:1}, {k:'assignee', l:'Assigned to', t:'member'},
    {k:'due_date', l:'Deadline', t:'date', req:1, d:() => today()},
    {k:'priority', l:'Priority', t:'select', o:['Low','Medium','High'], d:'Medium'},
    {k:'status', l:'Status', t:'select', o:['To Do','In Progress','Done'], d:'To Do'}]},
  memberExpense: {one:'expense'},
  progress: {one:'progress update'},
  expenses: {one:'expense', admin:1, f:[
    {k:'title', l:'Item', req:1}, {k:'category', l:'Category', t:'select', o:CATS, d:'Other'},
    {k:'estimated', l:'Estimated (₹)', t:'number', d:0}, {k:'actual', l:'Actual spent (₹)', t:'number', d:0},
    {k:'spent_on', l:'Date', t:'date', req:1, d:() => today()}, {k:'note', l:'Note', t:'textarea'}]},
  vendors: {one:'vendor', admin:1, f:[
    {k:'name', l:'Vendor name', req:1}, {k:'service', l:'Service provided', req:1},
    {k:'phone', l:'Phone'}, {k:'email', l:'Email', t:'email'}, {k:'notes', l:'Notes', t:'textarea'}]},
  materials: {one:'material', f:[
    {k:'name', l:'Material', req:1}, {k:'qty', l:'Quantity', t:'number', d:1, int:1},
    {k:'est_cost', l:'Estimated cost (₹)', t:'number', d:0}, {k:'status', l:'Status', t:'select', o:['Needed','Purchased'], d:'Needed'}]},
  events: {one:'event', f:[
    {k:'name', l:'Event name', req:1}, {k:'event_date', l:'Date', t:'date', req:1, d:() => today()},
    {k:'venue', l:'Venue'}, {k:'budget', l:'Total budget (₹)', t:'number', d:0},
    {k:'status', l:'Status', t:'select', o:['Planning','Ongoing','Completed'], d:'Planning'},
    {k:'description', l:'Description', t:'textarea'}]}
};

function toast(m) { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 2600); }
const fail = e => { console.error(e); toast(e.message || 'Something went wrong'); };
const role = (eventId = S.cur) => S.roles?.[eventId] || (S.d.members || []).find(m => m.user_id === S.user.id)?.role;
const isAdmin = (eventId = S.cur) => ['owner','admin'].includes(role(eventId));
const nameOf = id => (S.d.members || []).find(m => m.user_id === id)?.profiles?.full_name || '';

// ---------- data ----------
async function loadEvents() {
  let eventResult = await sb.from('event_details').select('*').order('event_date');
  if (eventResult.error) eventResult = await sb.from('events').select('*').order('event_date');
  const [e, t, m] = await Promise.all([
    Promise.resolve(eventResult),
    sb.from('tasks').select('*, events(name)').eq('assignee', S.user.id).neq('status','Done').order('due_date').limit(30),
    sb.from('event_members').select('event_id,role').eq('user_id', S.user.id)]);
  if (e.error) return fail(e.error);
  S.events = e.data; S.mine = t.data || [];
  S.roles = Object.fromEntries((m.data || []).map(x => [x.event_id, x.role]));
  if (S.cur && !S.events.find(x => x.id === S.cur)) S.cur = null;
}
async function loadEvent() {
  if (!S.cur) return;
  const id = S.cur, q = t => sb.from(t).select('*').eq('event_id', id);
  const memberResult = await sb.from('event_members').select('*, profiles(full_name,email)').eq('event_id', id);
  if (memberResult.error) return fail(memberResult.error);
  const memberRows = memberResult.data || [];
  const currentRole = memberRows.find(m => m.user_id === S.user.id)?.role;
  S.d.members = memberRows;
  if (currentRole) S.roles[S.cur] = currentRole;
  const memberOnly = !['owner','admin'].includes(currentRole);
  const taskQuery = sb.from('tasks').select('*').eq('event_id', id).order('due_date');
  const [tk, ex, ve, ma, inv, updatesResult] = await Promise.all([
    memberOnly ? taskQuery.eq('assignee', S.user.id) : taskQuery,
    memberOnly
      ? q('expenses').eq('submitted_by', S.user.id).order('spent_on', {ascending:false})
      : q('expenses').order('spent_on', {ascending:false}),
    memberOnly ? Promise.resolve({data: [], error: null}) : q('vendors').order('name'),
    Promise.resolve({data: [], error: null}),
    memberOnly ? Promise.resolve({data: [], error: null}) : sb.from('event_invites').select('*').eq('event_id', id),
    memberOnly
      ? sb.from('member_updates').select('*, profiles(full_name,email), tasks(title)').eq('event_id', id).eq('member_id', S.user.id).order('created_at', {ascending:false})
      : sb.from('member_updates').select('*, profiles(full_name,email), tasks(title)').eq('event_id', id).order('created_at', {ascending:false})]);
  const err = [tk, ex, ve, ma].find(r => r.error); if (err) return fail(err.error);
  const updates = updatesResult.error ? {data: []} : updatesResult;
  const expenses = await signBillUrls(ex.data || []);
  S.d = {tasks:tk.data, expenses, vendors:ve.data, materials:ma.data, members:memberRows, invites:inv.data || [], updates:updates.data || []};
}
async function signBillUrls(rows) {
  const paths = rows.map(x => x.bill_path).filter(Boolean);
  if (!paths.length) return rows;
  const {data, error} = await sb.storage.from('event-bills').createSignedUrls(paths, 3600);
  if (error) throw error;
  const urls = Object.fromEntries((data || []).map((x, i) => [paths[i], x.signedUrl]));
  return rows.map(x => ({...x, bill_url:x.bill_path ? urls[x.bill_path] : null}));
}
let rt;
function refresh() { clearTimeout(rt); rt = setTimeout(async () => { await loadEvents(); await loadEvent(); render(); }, 250); }
function subscribe() {
  const ch = sb.channel('eventease');
  ['events','event_members','tasks','expenses','vendors','materials','member_updates'].forEach(t =>
    ch.on('postgres_changes', {event:'*', schema:'public', table:t}, refresh));
  ch.subscribe();
}

// ---------- auth ----------
function authView() {
  if (!configured) return `<div class="auth"><div class="auth-story"><div class="brand"><span class="brand-mark">F</span>FestFlow</div><div class="auth-story-copy"><h1>Bring every moving part together.</h1><p>Connect your Supabase project to start planning events, coordinating teams, and tracking budgets.</p></div></div>
    <div class="auth-panel"><div class="card"><div class="brand" style="color:var(--ink);padding:0 0 22px"><span class="brand-mark">F</span>FestFlow</div>
    <h2>Complete your setup</h2><p class="sub">Add your project URL and anon key to <b>config.js</b>, then run <b>supabase/migration.sql</b> in the Supabase SQL Editor.</p></div></div></div>`;
  const up = S.authMode === 'up';
  return `<div class="auth"><section class="auth-story"><div class="brand"><span class="brand-mark">F</span>FestFlow</div>
    <div class="auth-story-copy"><div class="eyebrow">One workspace. Every detail.</div><h1>Plan remarkable events with calm.</h1><p>Coordinate your team, keep every deadline visible, and understand exactly where your budget goes.</p></div>
    <div class="auth-proof"><span><strong>Live</strong>team updates</span><span><strong>Clear</strong>budget control</span><span><strong>One</strong>shared workspace</span></div></section>
    <div class="auth-panel"><form class="card" id="authForm"><div class="brand" style="color:var(--ink);padding:0 0 22px"><span class="brand-mark">F</span>FestFlow</div>
    <h2>${up ? 'Create your workspace' : 'Welcome back'}</h2><p class="sub">${up ? 'Set up your account and start planning.' : 'Sign in to continue to your events.'}</p>
    ${up ? '<input name="name" placeholder="Full name" required autocomplete="name">' : ''}
    <input name="email" type="email" placeholder="Email" required autocomplete="email">
    <input name="password" type="password" placeholder="Password (min 6 characters)" minlength="6" required autocomplete="${up ? 'new-password' : 'current-password'}">
    <div class="err" id="authErr"></div>
    <button class="btn pri">${up ? 'Create account' : 'Sign in'}</button>
    <p class="sub auth-switch">${up ? 'Already registered?' : 'New here?'}
      <a href="#" data-a="authMode">${up ? 'Sign in' : 'Create an account'}</a></p></form></div></div>`;
}
async function submitAuth(f) {
  const v = Object.fromEntries(new FormData(f)), err = $('#authErr'); err.textContent = '';
  const r = S.authMode === 'up'
    ? await sb.auth.signUp({email:v.email, password:v.password, options:{data:{full_name:v.name}}})
    : await sb.auth.signInWithPassword({email:v.email, password:v.password});
  if (r.error) return err.textContent = r.error.message;
  if (!r.data.session) err.textContent = 'Check your email to confirm your account, then sign in.';
}

// ---------- views ----------
function render() {
  const app = $('#app');
  if (!S.user) { app.innerHTML = authView(); return; }
  const userName = S.user.user_metadata?.full_name || S.user.email;
  const canCreateEvent = S.events.length === 0 || S.events.some(e => isAdmin(e.id));
  const eventList = S.events.map(e => `<button class="nav ${S.cur === e.id ? 'on' : ''}" data-a="open" data-id="${e.id}">
    <span class="nav-icon">${e.name.charAt(0).toUpperCase()}</span><span class="nav-copy"><strong>${esc(e.name)}</strong><small>${fmt(e.event_date)}</small></span></button>`).join('');
  const side = `<aside class="side"><div class="brand"><span class="brand-mark">F</span>FestFlow</div>
    ${canCreateEvent ? '<button class="btn pri" data-a="add" data-t="events">+ New event</button>' : ''}
    <div class="side-label">Workspace</div><div class="list"><button class="nav ${!S.cur ? 'on' : ''}" data-a="home"><span class="nav-icon">⌂</span><span class="nav-copy"><strong>Overview</strong><small>Your event portfolio</small></span></button></div>
    ${S.events.length ? `<div class="side-label" style="margin-top:18px">Your events</div><div class="list">${eventList}</div>` : ''}
    <div class="me"><span class="avatar">${esc(initials(userName))}</span><span class="me-copy"><strong>${esc(userName)}</strong><a href="#" data-a="signout">Sign out</a></span></div></aside>`;
  const mobile = `<div class="mobile-menu" id="mobileMenu"><button class="nav ${!S.cur ? 'on' : ''}" data-a="home"><span class="nav-icon">⌂</span><span class="nav-copy"><strong>Overview</strong></span></button>
    ${S.events.length ? `<div class="side-label" style="margin-top:14px">Your events</div>${eventList}` : ''}
    ${canCreateEvent ? '<button class="btn pri" data-a="add" data-t="events" style="width:100%;margin-top:14px">+ New event</button>' : ''}
    <div class="me"><span class="avatar">${esc(initials(userName))}</span><span class="me-copy"><strong>${esc(userName)}</strong><a href="#" data-a="signout">Sign out</a></span></div></div>`;
  app.innerHTML = `<div class="mobile-bar"><div class="brand"><span class="brand-mark">F</span>FestFlow</div><button class="menu-btn" id="menuBtn" aria-label="Open navigation" aria-expanded="false">☰</button></div>${mobile}
    <div class="shell">${side}<main class="main">${S.cur ? eventView() : homeView()}</main></div>`;
}
function homeView() {
  const up = S.events.filter(e => e.status !== 'Completed');
  const canCreateEvent = S.events.length === 0 || S.events.some(e => isAdmin(e.id));
  return `<div class="top"><div><div class="eyebrow">Event workspace</div><h1>Good ${new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 18 ? 'afternoon' : 'evening'}.</h1><p class="sub">${up.length} active event${up.length === 1 ? '' : 's'} · ${S.events.length} total</p></div>
    <div class="top-actions">${canCreateEvent ? '<button class="btn pri" data-a="add" data-t="events">+ Create event</button>' : ''}</div></div>
  ${S.events.length ? `<div class="grid">${S.events.map(e => `<button class="ecard" data-a="open" data-id="${e.id}">
    <div class="ecard-top"><span class="badge ${e.status === 'Completed' ? 'ok' : ''}">${e.status}</span><span class="sub">${fmt(e.event_date)}</span></div>
    <h3>${esc(e.name)}</h3><p class="sub">${e.venue ? esc(e.venue) : 'Venue to be confirmed'}</p>
    <div class="ecard-footer"><div><strong>${isAdmin(e.id) ? inr(e.budget) : esc(e.status)}</strong><br><span>${isAdmin(e.id) ? 'planned budget' : 'event status'}</span></div><span>Open workspace →</span></div></button>`).join('')}</div>`
  : `<div class="card empty"><div class="empty-icon">✦</div><h2>${canCreateEvent ? 'Create your first event' : 'No events assigned yet'}</h2><p>${canCreateEvent ? 'Build a shared plan for tasks, team, vendors, and expenses.' : 'Your admin will assign tasks to you here.'}</p>${canCreateEvent ? '<button class="btn pri" data-a="add" data-t="events">Create event</button>' : ''}</div>`}
  <div class="sec"><h2>Your open tasks</h2><span class="sub">${S.mine.length} assigned</span></div>
  ${S.mine.length ? `<div class="card tw"><table><thead><tr><th>Task</th><th>Event</th><th>Deadline</th><th>Status</th></tr></thead><tbody>${S.mine.map(t => `<tr>
    <td><span class="table-title">${esc(t.title)}</span></td><td>${esc(t.events?.name)}</td><td>${fmt(t.due_date)}</td><td>${dueBadge(t)}</td></tr>`).join('')}</tbody></table></div>`
  : '<div class="card empty">No tasks are currently assigned to you.</div>'}`;
}
const dueBadge = t => t.status === 'Done' ? '<span class="badge ok">Done</span>'
  : t.due_date < today() ? '<span class="badge bad2">Overdue</span>' : t.due_date <= addDays(2) ? '<span class="badge warn">Due soon</span>' : `<span class="badge">${t.status}</span>`;
function addDays(n) { const d = new Date(); d.setDate(d.getDate() + n); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); }

function eventView() {
  const ev = S.events.find(e => e.id === S.cur); if (!ev || !S.d.tasks) return '<div class="empty">Loading…</div>';
  const memberOnly = !isAdmin();
  const tabs = memberOnly
    ? [['dashboard','My workspace'],['tasks','My tasks'],['expenses','My expenses'],['progress','Work progress']]
    : [['dashboard','Dashboard'],['tasks','Tasks'],['expenses','Expenses'],['progress','Member progress'],['team','Team'],['vendors','Vendors'],['materials','Materials'],['summary','Summary'],['finalReport','Final report']];
  if (memberOnly && !['dashboard','tasks','expenses','progress'].includes(S.tab)) S.tab = 'dashboard';
  const body = {dashboard, tasks, expenses, progress, team, vendors, materials, summary, finalReport}[S.tab](ev);
  return `<div class="top"><div><div class="eyebrow">${esc(ev.status)} · ${role() || 'team member'}</div><h1>${esc(ev.name)}</h1><p class="sub">${fmt(ev.event_date)}${ev.venue ? ' · ' + esc(ev.venue) : ''}</p></div>
    <div class="top-actions">${isAdmin() ? '<button class="btn" data-a="edit" data-t="events" data-id="' + ev.id + '">Edit event</button>' : ''}
    ${role() === 'owner' ? '<button class="btn bad" data-a="delEvent">Delete</button>' : ''}</div></div>
    <div class="tabs">${tabs.map(([k, l]) => `<button class="tab ${S.tab === k ? 'on' : ''}" data-a="tab" data-id="${k}">${l}</button>`).join('')}</div>${body}`;
}
function stats(ev) {
  const {tasks, expenses, materials} = S.d, done = tasks.filter(t => t.status === 'Done').length;
  const approvedExpenses = expenses.filter(e => e.review_status !== 'Rejected');
  const spent = sum(approvedExpenses, 'actual'), est = sum(approvedExpenses, 'estimated');
  return {done, pct: tasks.length ? Math.round(done / tasks.length * 100) : 0, spent, est, left: ev.budget - spent,
    used: ev.budget ? Math.round(spent / ev.budget * 100) : 0, overdue: tasks.filter(t => t.status !== 'Done' && t.due_date < today()),
    soon: tasks.filter(t => t.status !== 'Done' && t.due_date >= today() && t.due_date <= addDays(2)),
    days: Math.ceil((new Date(ev.event_date + 'T00:00') - new Date(today() + 'T00:00')) / 864e5),
    bought: materials.filter(m => m.status === 'Purchased').length};
}
function dashboard(ev) {
  if (!isAdmin()) return memberDashboard(ev);
  const s = stats(ev), {materials, expenses} = S.d;
  const cats = CATS.map(c => [c, sum(expenses.filter(e => e.category === c), 'actual')]).filter(x => x[1] > 0), max = Math.max(1, ...cats.map(x => x[1]));
  const alerts = [...s.overdue, ...s.soon];
  const memberRows = S.d.members.filter(m => m.role === 'member');
  const memberProgress = memberRows.map(m => {
    const tasks = S.d.tasks.filter(t => t.assignee === m.user_id);
    const done = tasks.filter(t => t.status === 'Done').length;
    return {name:m.profiles?.full_name || m.profiles?.email || 'Member', tasks:tasks.length, done, pct:tasks.length ? Math.round(done/tasks.length*100) : 0};
  });
  return `${alerts.length ? `<div class="banner"><span class="stat-icon">!</span><div class="banner-copy"><strong>Needs attention</strong><span>${s.overdue.length} overdue · ${s.soon.length} due within 2 days</span></div>
    ${'Notification' in window && Notification.permission === 'default' ? '<button class="btn sm" data-a="notify">Enable reminders</button>' : ''}</div>` : ''}
  <div class="grid">
   <div class="card stat"><div class="stat-label"><span>Days to event</span><span class="stat-icon">◷</span></div><b>${s.days < 0 ? 'Done' : s.days === 0 ? 'Today' : s.days}</b><small>${s.days < 0 ? 'Event date has passed' : 'Until the big day'}</small></div>
   <div class="card stat"><div class="stat-label"><span>Tasks completed</span><span class="stat-icon">✓</span></div><b>${s.pct}%</b><div class="bar"><i style="width:${s.pct}%"></i></div><small>${s.done} of ${S.d.tasks.length} tasks complete</small></div>
   <div class="card stat"><div class="stat-label"><span>Budget used</span><span class="stat-icon">₹</span></div><b>${s.used}%</b><div class="bar ${s.used > 100 ? 'over' : ''}"><i style="width:${Math.min(100, s.used)}%"></i></div><small>${inr(s.spent)} of ${inr(ev.budget)}</small></div>
   <div class="card stat"><div class="stat-label"><span>${s.left < 0 ? 'Over budget by' : 'Remaining budget'}</span><span class="stat-icon">◇</span></div><b style="color:${s.left < 0 ? 'var(--danger)' : 'inherit'}">${inr(Math.abs(s.left))}</b><small>${s.left < 0 ? 'Review spending' : 'Available to allocate'}</small></div>
   <div class="card stat"><div class="stat-label"><span>Estimated vs actual</span><span class="stat-icon">↗</span></div><b>${inr(s.est)} → ${inr(s.spent)}</b><small>${s.spent - s.est >= 0 ? 'Actual is' : 'Actual is'} ${inr(Math.abs(s.spent - s.est))} ${s.spent - s.est >= 0 ? 'above' : 'below'} estimate</small></div>
   <div class="card stat"><div class="stat-label"><span>Materials purchased</span><span class="stat-icon">□</span></div><b>${s.bought}/${materials.length}</b><small>${materials.length ? Math.round(s.bought / materials.length * 100) : 0}% of supplies ready</small></div></div>
  <div class="sec"><h2>Spending by category</h2></div>
  <div class="card">${cats.length ? cats.map(([c, v]) => `<div class="cat"><span>${c}</span><div class="bar"><i style="width:${v / max * 100}%"></i></div><b>${inr(v)}</b></div>`).join('') : '<p class="empty">No expenses recorded yet.</p>'}</div>
  <div class="sec"><h2>Member work progress</h2><button class="btn" data-a="tab" data-id="progress">View all updates</button></div>
  ${memberProgress.length ? `<div class="card tw"><table><tr><th>Member</th><th>Assigned</th><th>Completed</th><th>Progress</th></tr>${memberProgress.map(m => `<tr><td><span class="table-title">${esc(m.name)}</span></td><td>${m.tasks}</td><td>${m.done}</td><td><div class="progress-label"><span>${m.pct}%</span><div class="bar"><i style="width:${m.pct}%"></i></div></div></td></tr>`).join('')}</table></div>` : '<div class="card empty">No members are assigned yet.</div>'}
  ${ev.description ? `<div class="sec"><h2>About</h2></div><div class="card">${esc(ev.description)}</div>` : ''}`;
}
function memberDashboard(ev) {
  const tasks = S.d.tasks;
  const done = tasks.filter(t => t.status === 'Done').length;
  const pct = tasks.length ? Math.round(done / tasks.length * 100) : 0;
  const overdue = tasks.filter(t => t.status !== 'Done' && t.due_date < today()).length;
  return `<div class="grid">
    <div class="card stat"><div class="stat-label"><span>My tasks</span><span class="stat-icon">✓</span></div><b>${tasks.length}</b><small>Assigned to you</small></div>
    <div class="card stat"><div class="stat-label"><span>Completed</span><span class="stat-icon">✓</span></div><b>${pct}%</b><div class="bar"><i style="width:${pct}%"></i></div><small>${done} of ${tasks.length} complete</small></div>
    <div class="card stat"><div class="stat-label"><span>Overdue</span><span class="stat-icon">!</span></div><b>${overdue}</b><small>${overdue ? 'Needs your attention' : 'Nothing overdue'}</small></div>
  </div>
  ${ev.description ? `<div class="sec"><h2>Event details</h2></div><div class="card">${esc(ev.description)}</div>` : ''}
  <div class="sec"><h2>My upcoming tasks</h2></div>
  ${tasks.filter(t => t.status !== 'Done').length ? `<div class="card tw"><table><tr><th>Task</th><th>Deadline</th><th>Priority</th><th>Status</th></tr>${tasks.filter(t => t.status !== 'Done').map(t =>
    `<tr><td><span class="table-title">${esc(t.title)}</span></td><td>${fmt(t.due_date)} ${t.due_date < today() ? '<span class="badge bad2">Overdue</span>' : ''}</td><td><span class="badge ${t.priority === 'High' ? 'bad2' : t.priority === 'Medium' ? 'warn' : ''}">${t.priority}</span></td><td><select class="st" data-st="${t.id}">${['To Do','In Progress','Done'].map(x => `<option ${t.status === x ? 'selected' : ''}>${x}</option>`).join('')}</select></td></tr>`
  ).join('')}</table></div>` : '<div class="card empty">You have no open tasks.</div>'}`;
}
const head = (title, t, can = true) => `<div class="sec noprint"><h2>${title}</h2>${can ? `<button class="btn pri" data-a="add" data-t="${t}">+ Add ${TABLES[t].one}</button>` : ''}</div>`;
const acts = (t, id, can = true) => can ? `<td class="row"><button class="btn sm" data-a="edit" data-t="${t}" data-id="${id}">Edit</button><button class="btn sm bad" data-a="del" data-t="${t}" data-id="${id}">Delete</button></td>` : '<td></td>';
function tasks() {
  const f = S.filter || 'all', q = (S.q || '').toLowerCase(), adm = isAdmin(), memberOnly = !adm;
  let rows = S.d.tasks.filter(t => (f === 'all' || (f === 'overdue' ? t.status !== 'Done' && t.due_date < today() : t.status === f)) && (!q || t.title.toLowerCase().includes(q) || nameOf(t.assignee).toLowerCase().includes(q)));
  return `${head('My tasks', 'tasks', adm)}<div class="row filter-bar noprint">
    <input id="q" placeholder="Search tasks or people" value="${esc(S.q || '')}">
    <select class="st" data-f="1">${['all','To Do','In Progress','Done','overdue'].map(x => `<option ${f === x ? 'selected' : ''} value="${x}">${x === 'all' ? 'All tasks' : x === 'overdue' ? 'Overdue' : x}</option>`).join('')}</select></div>
  ${rows.length ? `<div class="card tw"><table><tr><th>Task</th>${adm ? '<th>Assigned to</th>' : ''}<th>Deadline</th><th>Priority</th><th>Status</th>${adm ? '<th></th>' : ''}</tr>${rows.map(t => `<tr>
    <td>${esc(t.title)}</td>${adm ? `<td>${esc(nameOf(t.assignee)) || '—'}</td>` : ''}<td>${fmt(t.due_date)} ${t.status !== 'Done' && t.due_date < today() ? '<span class="badge bad2">Overdue</span>' : ''}</td>
    <td><span class="badge ${t.priority === 'High' ? 'bad2' : t.priority === 'Medium' ? 'warn' : ''}">${t.priority}</span></td>
    <td><select class="st" data-st="${t.id}">${['To Do','In Progress','Done'].map(x => `<option ${t.status === x ? 'selected' : ''}>${x}</option>`).join('')}</select></td>
    ${adm ? acts('tasks', t.id, true) : ''}</tr>`).join('')}</table></div>`
  : `<div class="card empty">${memberOnly ? 'No tasks are assigned to you.' : 'No tasks match. Add one to get started.'}</div>`}`;
}
function expenses(ev) {
  const a = isAdmin();
  if (!a) return memberExpenses();
  const ex = S.d.expenses, s = stats(ev);
  return `${head('Expenses', 'expenses', a)}<div class="grid" style="margin-bottom:14px">
    <div class="card stat"><span>Budget</span><b>${inr(ev.budget)}</b></div><div class="card stat"><span>Spent</span><b>${inr(s.spent)}</b></div>
    <div class="card stat"><span>Estimated</span><b>${inr(s.est)}</b></div><div class="card stat"><span>Variance (actual − estimate)</span><b>${inr(s.spent - s.est)}</b></div></div>
  ${s.used > 100 ? '<div class="banner danger">Spending has crossed the budget.</div>' : ''}
  ${ex.length ? `<div class="card tw"><table><tr><th>Item</th><th>Submitted by</th><th>Category</th><th>Date</th><th>Amount</th><th>Bill</th><th>Status</th><th></th></tr>${ex.map(e => `<tr>
    <td><span class="table-title">${esc(e.title)}</span><br><small class="sub">${esc(e.note)}</small></td>
    <td>${esc(nameOf(e.submitted_by) || 'Admin')}</td><td>${e.category}</td><td>${fmt(e.spent_on)}</td><td><b>${inr(e.actual)}</b></td>
    <td>${e.bill_url ? `<a href="${esc(e.bill_url)}" target="_blank" rel="noopener">View bill</a>` : '<span class="sub">—</span>'}</td>
    <td><span class="badge ${e.review_status === 'Approved' ? 'ok' : e.review_status === 'Rejected' ? 'bad2' : 'warn'}">${e.review_status || 'Approved'}</span></td>
    <td><div class="table-actions">${e.submitted_by ? `<button class="btn sm" data-a="reviewExpense" data-id="${e.id}" data-status="Approved">Approve</button><button class="btn sm bad" data-a="reviewExpense" data-id="${e.id}" data-status="Rejected">Reject</button>` : ''}<button class="btn sm bad" data-a="del" data-t="expenses" data-id="${e.id}">Delete</button></div></td></tr>`).join('')}</table></div>` : '<div class="card empty">No expenses yet.</div>'}`;
}
function memberExpenses() {
  const ex = S.d.expenses;
  return `${head('My expense submissions', 'memberExpense', true)}
  ${ex.length ? `<div class="card tw"><table><tr><th>Expense</th><th>Category</th><th>Date</th><th>Amount</th><th>Bill</th><th>Status</th></tr>${ex.map(e => `<tr>
    <td><span class="table-title">${esc(e.title)}</span><br><small class="sub">${esc(e.note)}</small></td><td>${e.category}</td><td>${fmt(e.spent_on)}</td><td><b>${inr(e.actual)}</b></td>
    <td>${e.bill_url ? `<a href="${esc(e.bill_url)}" target="_blank" rel="noopener">View bill</a>` : '—'}</td>
    <td><span class="badge ${e.review_status === 'Approved' ? 'ok' : e.review_status === 'Rejected' ? 'bad2' : 'warn'}">${e.review_status}</span></td></tr>`).join('')}</table></div>`
    : '<div class="card empty">No expense submissions yet.</div>'}
  <p class="sub">Submit receipts with a short note. The admin reviews every expense before it appears in the official budget report.</p>`;
}
function progress() {
  const admin = isAdmin(), updates = S.d.updates;
  return `${head(admin ? 'Member work progress' : 'My work progress', 'progress', !admin)}
  ${updates.length ? `<div class="timeline">${updates.map(u => `<article class="card update-card">
    <div class="update-head"><div><strong>${esc(u.profiles?.full_name || u.profiles?.email || 'Member')}</strong><span class="sub">${esc(u.tasks?.title || 'General update')}</span></div><span class="badge">${u.progress}% complete</span></div>
    <p>${esc(u.note)}</p><small class="sub">${new Date(u.created_at).toLocaleString('en-IN')}</small>
  </article>`).join('')}</div>` : '<div class="card empty">No work updates have been submitted.</div>'}`;
}
function team() {
  const a = isAdmin(), m = S.d.members;
  return `<div class="sec"><h2>Team</h2>${a ? '<button class="btn pri" data-a="invite">+ Invite by email</button>' : ''}</div>
  <div class="card tw"><table><tr><th>Name</th><th>Email</th><th>Role</th><th></th></tr>${m.map(x => `<tr><td>${esc(x.profiles?.full_name)}</td><td>${esc(x.profiles?.email)}</td>
   <td>${a && x.role !== 'owner' ? `<select class="st" data-role="${x.user_id}">${['admin','member'].map(r => `<option ${x.role === r ? 'selected' : ''}>${r}</option>`).join('')}</select>` : `<span class="badge">${x.role}</span>`}</td>
   <td>${x.role !== 'owner' && (a || x.user_id === S.user.id) ? `<button class="btn sm bad" data-a="rmMember" data-id="${x.user_id}">${x.user_id === S.user.id ? 'Leave' : 'Remove'}</button>` : ''}</td></tr>`).join('')}</table></div>
  ${S.d.invites.length ? `<div class="sec"><h2>Pending invites</h2></div><div class="card">${S.d.invites.map(i => `<div class="row" style="justify-content:space-between;margin:4px 0">${esc(i.email)} <span class="badge">${i.role}</span>
    <button class="btn sm bad" data-a="rmInvite" data-id="${esc(i.email)}">Cancel</button></div>`).join('')}<p class="sub">They join automatically when they sign up with this email.</p></div>` : ''}
  <p class="sub">Owners and admins manage everything. Members can view the event, add and update tasks and materials.</p>`;
}
function vendors() {
  const a = isAdmin(), v = S.d.vendors;
  return `${head('Vendors & contacts', 'vendors', a)}${v.length ? `<div class="grid">${v.map(x => `<div class="card vendor-card"><h3>${esc(x.name)}</h3><p class="sub">${esc(x.service)}</p>
    ${x.phone ? `<a class="contact" href="tel:${esc(x.phone)}">${esc(x.phone)}</a>` : ''}${x.email ? `<a class="contact" href="mailto:${esc(x.email)}">${esc(x.email)}</a>` : ''}
    <p>${esc(x.notes)}</p>${a ? `<div class="row"><button class="btn sm" data-a="edit" data-t="vendors" data-id="${x.id}">Edit</button><button class="btn sm bad" data-a="del" data-t="vendors" data-id="${x.id}">Delete</button></div>` : ''}</div>`).join('')}</div>`
  : '<div class="card empty">No vendors saved yet.</div>'}`;
}
function materials() {
  const m = S.d.materials, a = isAdmin();
  return `${head('Materials & supplies', 'materials')}<p class="sub">Estimated cost of items still needed: <b>${inr(sum(m.filter(x => x.status === 'Needed').map(x => ({v:x.qty * x.est_cost})), 'v'))}</b></p>
  ${m.length ? `<div class="card tw"><table><tr><th>Item</th><th>Qty</th><th>Est. cost each</th><th>Status</th><th></th></tr>${m.map(x => `<tr><td>${esc(x.name)}</td><td>${x.qty}</td><td>${inr(x.est_cost)}</td>
   <td><select class="st" data-mat="${x.id}">${['Needed','Purchased'].map(s => `<option ${x.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></td>
   <td class="row"><button class="btn sm" data-a="edit" data-t="materials" data-id="${x.id}">Edit</button>${a ? `<button class="btn sm bad" data-a="del" data-t="materials" data-id="${x.id}">Delete</button>` : ''}</td></tr>`).join('')}</table></div>`
  : '<div class="card empty">No materials listed.</div>'}`;
}
function summary(ev) {
  const s = stats(ev), d = S.d;
  return `<div class="row noprint"><button class="btn" data-a="csv">Export CSV</button><button class="btn" data-a="print">Print / save as PDF</button></div>
  <div class="summary-wrap"><h2>${esc(ev.name)} – event summary</h2><p>${fmt(ev.event_date)} · ${esc(ev.venue)} · ${ev.status}</p>${ev.description ? `<p>${esc(ev.description)}</p>` : ''}
  <div class="grid"><div class="card stat"><span>Tasks done</span><b>${s.done}/${d.tasks.length}</b></div><div class="card stat"><span>Overdue</span><b>${s.overdue.length}</b></div>
  <div class="card stat"><span>Budget</span><b>${inr(ev.budget)}</b></div><div class="card stat"><span>Spent</span><b>${inr(s.spent)}</b></div><div class="card stat"><span>Remaining</span><b>${inr(s.left)}</b></div></div>
  <h2>Team (${d.members.length})</h2><div class="summary-list">${d.members.map(m => `<div>${esc(m.profiles?.full_name)} <span class="sub">· ${m.role}</span></div>`).join('')}</div>
  <h2>Open tasks</h2><div class="summary-list">${d.tasks.filter(t => t.status !== 'Done').map(t => `<div>${esc(t.title)} <span class="sub">— ${esc(nameOf(t.assignee)) || 'unassigned'}, due ${fmt(t.due_date)}</span></div>`).join('') || '<div>None.</div>'}</div>
  <h2>Expenses</h2><div class="summary-list">${d.expenses.map(e => `<div>${esc(e.title)} (${e.category}) — ${inr(e.actual)} <span class="sub">est. ${inr(e.estimated)}</span></div>`).join('') || '<div>None.</div>'}</div>
  <h2>Vendors</h2><div class="summary-list">${d.vendors.map(v => `<div>${esc(v.name)} — ${esc(v.service)} ${esc(v.phone)}</div>`).join('') || '<div>None.</div>'}</div>
  <h2>Materials</h2><div class="summary-list">${d.materials.map(m => `<div>${esc(m.name)} × ${m.qty} — ${m.status}</div>`).join('') || '<div>None.</div>'}</div></div>`;
}

function finalReport(ev) {
  const s = stats(ev), d = S.d;
  const approved = d.expenses.filter(e => e.review_status !== 'Rejected');
  const pending = d.expenses.filter(e => e.review_status === 'Submitted');
  const billCount = d.expenses.filter(e => e.bill_url).length;
  return `<div class="report-intro">
    <div><div class="eyebrow">Admin submission package</div><h2>Final bill &amp; letter</h2><p class="sub">Review the verified totals, then generate the official letter or a separate numbered bill statement for submission.</p></div>
    <span class="badge ${pending.length ? 'warn' : 'ok'}">${pending.length ? `${pending.length} expense${pending.length === 1 ? '' : 's'} awaiting review` : 'Expenses reviewed'}</span>
  </div>
  <div class="grid report-cards">
    <article class="card report-card"><span class="report-icon">A</span><h3>Official submission letter</h3><p>Recipient-specific letter with budget totals, all member progress, expense statement, and a numbered bill appendix.</p><button class="btn pri" data-a="letter">Create official letter</button></article>
    <article class="card report-card"><span class="report-icon">B</span><h3>Final bill statement</h3><p>Print-ready expense statement with each supporting bill arranged in the same serial order as the letter.</p><button class="btn" data-a="billStatement">Create final bill statement</button></article>
  </div>
  <div class="sec"><h2>Submission summary</h2></div>
  <div class="grid">
    <div class="card stat"><div class="stat-label"><span>Approved budget</span><span class="stat-icon">₹</span></div><b>${inr(ev.budget)}</b><small>Event allocation</small></div>
    <div class="card stat"><div class="stat-label"><span>Reported spend</span><span class="stat-icon">₹</span></div><b>${inr(s.spent)}</b><small>${approved.length} approved expense${approved.length === 1 ? '' : 's'}</small></div>
    <div class="card stat"><div class="stat-label"><span>Supporting bills</span><span class="stat-icon">#</span></div><b>${billCount}/${d.expenses.length}</b><small>${billCount === d.expenses.length ? 'All expenses have bills' : 'Missing bill attachments'}</small></div>
  </div>
  ${pending.length ? `<div class="banner"><span class="stat-icon">!</span><div class="banner-copy"><strong>Review pending submissions</strong><span>Approve or reject expenses in the Expenses tab before finalizing the package.</span></div><button class="btn sm" data-a="tab" data-id="expenses">Review expenses</button></div>` : ''}`;
}

function openLetterForm() {
  const m = $('#modal');
  m.innerHTML = `<form class="dlg"><div class="dlg-head"><div><h2>Generate official letter</h2><p>Choose the recipient and FestFlow will prepare the complete report.</p></div></div>
    <label>Letter for<select name="recipient_type"><option>Head of Department</option><option>Association</option><option>College Management</option><option>Sponsor</option><option>Other authority</option></select></label>
    <label>Recipient name / office<input name="recipient_name" required placeholder="e.g. Dr. A. Sharma or Student Association"></label>
    <label>Designation / department<input name="recipient_designation" placeholder="e.g. Head of Department, CSE"></label>
    <label>Subject<input name="subject" required value="Request for approval and reimbursement of event expenses"></label>
    <label>Letter introduction<textarea name="introduction" rows="4" required>We respectfully submit the consolidated report for the above event, including work progress, approved expenditure, supporting bills, and the current budget position for your review.</textarea></label>
    <div class="dlg-actions"><button type="button" class="btn" data-a="close">Cancel</button><button class="btn pri">Generate letter</button></div></form>`;
  m.hidden = false;
  const form = m.querySelector('form');
  form.querySelector('input').focus();
  form.onsubmit = e => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    renderLetter(data);
  };
}
function renderLetter(data) {
  const ev = S.events.find(x => x.id === S.cur), s = stats(ev), d = S.d;
  const reportExpenses = d.expenses;
  const memberProgress = d.members.filter(m => m.role === 'member').map(m => {
    const tasks = d.tasks.filter(t => t.assignee === m.user_id);
    const done = tasks.filter(t => t.status === 'Done').length;
    return {name:m.profiles?.full_name || m.profiles?.email || 'Member', tasks:tasks.length, done, pct:tasks.length ? Math.round(done/tasks.length*100) : 0};
  });
  const billRows = reportExpenses.filter(e => e.bill_url);
  const billAppendix = billRows.length
    ? billRows.map((e, i) => `<article class="bill-sheet"><div class="bill-number">${String(i+1).padStart(2,'0')}</div><h3>${esc(e.title)}</h3><p>${esc(nameOf(e.submitted_by) || 'Admin')} · ${fmt(e.spent_on)} · <b>${inr(e.actual)}</b></p>
      ${e.bill_mime?.startsWith('image/') ? `<img src="${esc(e.bill_url)}" alt="Bill ${i+1}: ${esc(e.bill_name || e.title)}">` : `<a class="bill-link" href="${esc(e.bill_url)}" target="_blank" rel="noopener">Open attached bill: ${esc(e.bill_name || 'Bill')}</a>`}
      ${e.note ? `<p class="bill-note"><b>Note:</b> ${esc(e.note)}</p>` : ''}</article>`).join('')
    : '<p>No bill attachments were submitted.</p>';
  const m = $('#modal');
  m.innerHTML = `<div class="dlg letter-dialog"><div class="letter-actions noprint">
      <button class="btn" data-a="close">Close</button><button class="btn pri" data-a="printLetter">Download / print PDF</button>
    </div><article class="letter-report">
      <header class="letter-head"><div><span class="letter-brand">F</span><strong>FestFlow</strong></div><div><b>Official Event Submission</b><br>${new Date().toLocaleDateString('en-IN',{day:'numeric',month:'long',year:'numeric'})}</div></header>
      <div class="letter-to"><b>To</b><br>${esc(data.recipient_name)}<br>${esc(data.recipient_designation || data.recipient_type)}</div>
      <p><b>Subject:</b> ${esc(data.subject)}</p>
      <p>Respected ${esc(data.recipient_type)},</p>
      <p>${esc(data.introduction)}</p>
      <h2>${esc(ev.name)}</h2>
      <p>${fmt(ev.event_date)} · ${esc(ev.venue || 'Venue to be confirmed')} · ${esc(ev.status)}</p>
      <table class="letter-table"><tr><th>Approved budget</th><th>Total expenditure</th><th>Balance</th><th>Task completion</th></tr><tr><td>${inr(ev.budget)}</td><td>${inr(s.spent)}</td><td>${inr(s.left)}</td><td>${s.pct}% (${s.done}/${d.tasks.length})</td></tr></table>
      <h3>Member work progress</h3>
      <table class="letter-table"><tr><th>Member</th><th>Assigned</th><th>Completed</th><th>Progress</th></tr>${memberProgress.map(x => `<tr><td>${esc(x.name)}</td><td>${x.tasks}</td><td>${x.done}</td><td>${x.pct}%</td></tr>`).join('')}</table>
      <h3>Consolidated expenses</h3>
      <table class="letter-table"><tr><th>No.</th><th>Expense / member</th><th>Category</th><th>Date</th><th>Amount</th><th>Bill</th><th>Status</th></tr>${reportExpenses.map((e,i) => `<tr><td>${i+1}</td><td>${esc(e.title)}<br><small>${esc(nameOf(e.submitted_by) || 'Admin')}</small></td><td>${esc(e.category)}</td><td>${fmt(e.spent_on)}</td><td>${inr(e.actual)}</td><td>${e.bill_url ? `Bill ${billRows.indexOf(e)+1}` : '—'}</td><td>${esc(e.review_status || 'Approved')}</td></tr>`).join('') || '<tr><td colspan="7">No expenses submitted.</td></tr>'}</table>
      <p>We request your kind review and approval of the above submission. The numbered bill appendix follows this letter in the same order as the expense statement.</p>
      <p class="letter-sign">Yours sincerely,<br><b>${esc(S.user.user_metadata?.full_name || S.user.email)}</b><br>Event Administrator</p>
      <div class="bill-appendix"><h2>Bill appendix</h2><p>Supporting documents in expense statement order.</p>${billAppendix}</div>
    </article></div>`;
  m.hidden = false;
}

function renderBillStatement() {
  const ev = S.events.find(x => x.id === S.cur), d = S.d;
  const expenses = d.expenses.filter(e => e.review_status !== 'Rejected');
  const bills = expenses.filter(e => e.bill_url);
  const total = sum(expenses, 'actual');
  const rows = expenses.map((e, i) => `<tr><td>${i+1}</td><td>${esc(e.title)}<br><small>${esc(nameOf(e.submitted_by) || 'Admin')}</small></td><td>${esc(e.category)}</td><td>${fmt(e.spent_on)}</td><td>${inr(e.actual)}</td><td>${e.bill_url ? `Bill ${bills.indexOf(e)+1}` : 'Missing'}</td></tr>`).join('');
  const appendix = bills.map((e, i) => `<article class="bill-sheet"><div class="bill-number">${String(i+1).padStart(2,'0')}</div><h3>${esc(e.title)}</h3><p>${esc(nameOf(e.submitted_by) || 'Admin')} · ${fmt(e.spent_on)} · <b>${inr(e.actual)}</b></p>
    ${e.bill_mime?.startsWith('image/') ? `<img src="${esc(e.bill_url)}" alt="Bill ${i+1}: ${esc(e.bill_name || e.title)}">` : `<a class="bill-link" href="${esc(e.bill_url)}" target="_blank" rel="noopener">Open attached bill: ${esc(e.bill_name || 'Bill')}</a>`}
    ${e.note ? `<p class="bill-note"><b>Note:</b> ${esc(e.note)}</p>` : ''}</article>`).join('');
  const m = $('#modal');
  m.innerHTML = `<div class="dlg letter-dialog"><div class="letter-actions noprint">
      <button class="btn" data-a="close">Close</button><button class="btn pri" data-a="printBillStatement">Download / print PDF</button>
    </div><article class="letter-report">
      <header class="letter-head"><div><span class="letter-brand">F</span><strong>FestFlow</strong></div><div><b>Final Bill Statement</b><br>${new Date().toLocaleDateString('en-IN',{day:'numeric',month:'long',year:'numeric'})}</div></header>
      <h2>${esc(ev.name)}</h2>
      <p>${fmt(ev.event_date)} · ${esc(ev.venue || 'Venue to be confirmed')}</p>
      <table class="letter-table"><tr><th>Approved budget</th><th>Approved expenditure</th><th>Remaining balance</th></tr><tr><td>${inr(ev.budget)}</td><td>${inr(total)}</td><td>${inr(ev.budget-total)}</td></tr></table>
      <h3>Expense statement</h3>
      <table class="letter-table"><tr><th>No.</th><th>Expense / member</th><th>Category</th><th>Date</th><th>Amount</th><th>Bill</th></tr>${rows || '<tr><td colspan="6">No approved expenses.</td></tr>'}</table>
      <p><b>Grand total:</b> ${inr(total)}</p>
      <div class="bill-appendix"><h2>Bill appendix</h2><p>Supporting documents arranged in expense statement order.</p>${appendix || '<p>No bill attachments were submitted.</p>'}</div>
    </article></div>`;
  m.hidden = false;
}

// ---------- forms ----------
function openForm(title, fields, init, save) {
  const m = $('#modal'), val = (f) => init?.[f.k] ?? (typeof f.d === 'function' ? f.d() : f.d ?? '');
  const input = f => {
    const v = val(f), n = `name="${f.k}" ${f.req ? 'required' : ''}`;
    if (f.t === 'select') return `<select ${n}>${f.o.map(o => `<option ${v === o ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
    if (f.t === 'member') return `<select ${n}><option value="">Unassigned</option>${S.d.members.map(x => `<option value="${x.user_id}" ${v === x.user_id ? 'selected' : ''}>${esc(x.profiles?.full_name)}</option>`).join('')}</select>`;
    if (f.t === 'textarea') return `<textarea ${n} rows="3">${esc(v)}</textarea>`;
    return `<input ${n} type="${f.t || 'text'}" value="${esc(v)}" ${f.t === 'number' ? 'min="0" step="any"' : ''}>`;
  };
  m.innerHTML = `<form class="dlg"><div class="dlg-head"><div><h2>${title}</h2><p>Complete the details below.</p></div></div>${fields.map(f => `<label>${f.l}${input(f)}</label>`).join('')}
    <div class="dlg-actions"><button type="button" class="btn" data-a="close">Cancel</button><button class="btn pri">Save changes</button></div></form>`;
  m.hidden = false; m.querySelector('input,select,textarea')?.focus();
  m.querySelector('form').onsubmit = async e => {
    e.preventDefault(); const raw = Object.fromEntries(new FormData(e.target)), out = {};
    fields.forEach(f => { let v = raw[f.k]; v = typeof v === 'string' ? v.trim() : v;
      out[f.k] = f.t === 'number' ? Number(v || 0) : v === '' ? (f.req ? v : null) : v; if (f.int) out[f.k] = Math.round(out[f.k]); });
    const btn = e.target.querySelector('.pri'); btn.disabled = true;
    try { await save(out); m.hidden = true; } catch (er) { fail(er); btn.disabled = false; }
  };
}
function openTaskForm() {
  const m = $('#modal');
  const assignees = S.d.members.map(x => `<option value="${x.user_id}">${esc(x.profiles?.full_name || x.profiles?.email)}</option>`).join('');
  const memberFields = `<div id="newMemberFields" hidden>
    <label>Member name<input name="member_name" autocomplete="name"></label>
    <label>Email<input name="member_email" type="email" autocomplete="email"></label>
    <label>Temporary password<input name="member_password" type="text" minlength="6" autocomplete="new-password" placeholder="At least 6 characters"></label>
  </div>`;
  m.innerHTML = `<form class="dlg"><div class="dlg-head"><div><h2>Add task</h2><p>Create a task and choose who will own it.</p></div></div>
    <label>Task<input name="title" required></label>
    <label>Assigned to<select name="assignee"><option value="">Unassigned</option>${assignees}<option value="__new__">+ Create new member</option></select></label>
    ${memberFields}
    <label>Deadline<input name="due_date" type="date" required value="${today()}"></label>
    <label>Priority<select name="priority"><option>Low</option><option selected>Medium</option><option>High</option></select></label>
    <label>Status<select name="status"><option>To Do</option><option>In Progress</option><option>Done</option></select></label>
    <div class="dlg-actions"><button type="button" class="btn" data-a="close">Cancel</button><button class="btn pri">Create task</button></div></form>`;
  m.hidden = false;
  const form = m.querySelector('form'), assignee = form.elements.assignee, fields = $('#newMemberFields');
  const toggleMemberFields = () => {
    const createMember = assignee.value === '__new__';
    fields.hidden = !createMember;
    ['member_name','member_email','member_password'].forEach(k => form.elements[k].required = createMember);
  };
  assignee.addEventListener('change', toggleMemberFields);
  form.querySelector('input').focus();
  form.onsubmit = async e => {
    e.preventDefault();
    const raw = Object.fromEntries(new FormData(e.target));
    const vals = {
      title: raw.title.trim(), assignee: raw.assignee || null, due_date: raw.due_date,
      priority: raw.priority, status: raw.status
    };
    const btn = e.target.querySelector('.pri');
    btn.disabled = true;
    try {
      if (raw.assignee === '__new__') {
        await createMemberAndTask({
          event_id: S.cur, title: vals.title, due_date: vals.due_date,
          priority: vals.priority, status: vals.status,
          member_name: raw.member_name.trim(), member_email: raw.member_email.trim().toLowerCase(),
          member_password: raw.member_password
        });
      } else {
        await saveRow('tasks', null, vals);
      }
      m.hidden = true;
    } catch (er) {
      fail(er);
      btn.disabled = false;
    }
  };
}
async function createMemberAndTask(payload) {
  const {data} = await sb.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Your session has expired. Sign in again.');
  const response = await fetch(`${C.url}/functions/v1/create-member-and-task`, {
    method: 'POST',
    headers: {
      apikey: C.anonKey,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Could not create the member and task.');
  await loadEvents();
  await loadEvent();
  render();
  toast(`Member created and task assigned to ${result.member_email}`);
}
function openExpenseSubmission() {
  const m = $('#modal');
  m.innerHTML = `<form class="dlg"><div class="dlg-head"><div><h2>Submit expense</h2><p>Add the spend and attach the original bill.</p></div></div>
    <label>Expense title<input name="title" required></label>
    <label>Category<select name="category">${CATS.map(c => `<option>${c}</option>`).join('')}</select></label>
    <label>Amount (₹)<input name="actual" type="number" min="0" step="0.01" required></label>
    <label>Spent on<input name="spent_on" type="date" value="${today()}" required></label>
    <label>Notes<textarea name="note" rows="3" required placeholder="What was purchased and why?"></textarea></label>
    <label>Bill image or PDF<input name="bill" type="file" accept="image/jpeg,image/png,image/webp,image/heic,application/pdf" required></label>
    <p class="sub">Maximum file size: 5 MB.</p>
    <div class="dlg-actions"><button type="button" class="btn" data-a="close">Cancel</button><button class="btn pri">Submit expense</button></div></form>`;
  m.hidden = false;
  const form = m.querySelector('form');
  form.querySelector('input').focus();
  form.onsubmit = async e => {
    e.preventDefault();
    const data = new FormData(e.target), file = data.get('bill');
    if (!(file instanceof File) || !file.size) return fail(new Error('Attach a bill.'));
    if (file.size > 5 * 1024 * 1024) return fail(new Error('The bill must be 5 MB or smaller.'));
    const btn = e.target.querySelector('.pri'); btn.disabled = true;
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g,'_');
    const path = `${S.cur}/${S.user.id}/${Date.now()}-${safeName}`;
    try {
      const upload = await sb.storage.from('event-bills').upload(path, file, {cacheControl:'3600', upsert:false});
      if (upload.error) throw upload.error;
      const values = {
        title:data.get('title').trim(), category:data.get('category'), actual:Number(data.get('actual')),
        estimated:0, spent_on:data.get('spent_on'), note:data.get('note').trim(),
        submitted_by:S.user.id, bill_path:path, bill_name:file.name, bill_mime:file.type,
        review_status:'Submitted'
      };
      const result = await sb.from('expenses').insert({...values, event_id:S.cur}).select().single();
      if (result.error) {
        await sb.storage.from('event-bills').remove([path]);
        throw result.error;
      }
      await loadEvents(); await loadEvent(); render(); m.hidden = true; toast('Expense submitted for review');
    } catch (er) {
      fail(er); btn.disabled = false;
    }
  };
}
function openProgressForm() {
  const m = $('#modal');
  const tasks = S.d.tasks.filter(t => t.assignee === S.user.id);
  m.innerHTML = `<form class="dlg"><div class="dlg-head"><div><h2>Add work progress</h2><p>Share what was completed and any blockers.</p></div></div>
    <label>Task<select name="task_id">${tasks.map(t => `<option value="${t.id}">${esc(t.title)}</option>`).join('')}</select></label>
    <label>Progress (%)<input name="progress" type="number" min="0" max="100" step="1" value="50" required></label>
    <label>Work note<textarea name="note" rows="4" required placeholder="Describe completed work, results, and next steps."></textarea></label>
    <div class="dlg-actions"><button type="button" class="btn" data-a="close">Cancel</button><button class="btn pri">Submit update</button></div></form>`;
  m.hidden = false;
  const form = m.querySelector('form');
  form.querySelector('textarea').focus();
  form.onsubmit = async e => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    const progress = Number(data.progress);
    const btn = e.target.querySelector('.pri'); btn.disabled = true;
    try {
      ok(await sb.from('member_updates').insert({
        event_id:S.cur, task_id:data.task_id || null, member_id:S.user.id,
        progress, note:data.note.trim()
      }));
      if (progress === 100) ok(await sb.from('tasks').update({status:'Done'}).eq('id', data.task_id).eq('assignee', S.user.id));
      await loadEvents(); await loadEvent(); render(); m.hidden = true; toast('Work progress submitted');
    } catch (er) { fail(er); btn.disabled = false; }
  };
}
const ok = r => { if (r.error) throw r.error; return r; };
async function saveRow(t, id, vals) {
  if (t === 'events') {
    if (id) ok(await sb.from('events').update(vals).eq('id', id));
    else { const r = ok(await sb.from('events').insert(vals).select('id').single()); S.cur = r.data.id; S.tab = 'dashboard'; }
  } else ok(await (id ? sb.from(t).update(vals).eq('id', id) : sb.from(t).insert({...vals, event_id:S.cur})));
  await loadEvents(); await loadEvent(); render(); toast('Saved');
}
function csvDownload(ev) {
  const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"', d = S.d, rows = [];
  const sec = (n, h, r) => { rows.push([n].map(q).join(','), h.map(q).join(','), ...r.map(x => x.map(q).join(',')), ''); };
  sec('TASKS', ['Task','Assigned to','Deadline','Priority','Status'], d.tasks.map(t => [t.title, nameOf(t.assignee), t.due_date, t.priority, t.status]));
  sec('EXPENSES', ['Item','Category','Date','Estimated','Actual'], d.expenses.map(e => [e.title, e.category, e.spent_on, e.estimated, e.actual]));
  sec('VENDORS', ['Name','Service','Phone','Email'], d.vendors.map(v => [v.name, v.service, v.phone, v.email]));
  sec('MATERIALS', ['Item','Qty','Est. cost','Status'], d.materials.map(m => [m.name, m.qty, m.est_cost, m.status]));
  sec('TEAM', ['Name','Email','Role'], d.members.map(m => [m.profiles?.full_name, m.profiles?.email, m.role]));
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.join('\n')], {type:'text/csv'}));
  a.download = ev.name.replace(/\W+/g, '_') + '_summary.csv'; a.click();
}
function remind() {
  if (!('Notification' in window) || Notification.permission !== 'granted' || !S.mine.length) return;
  const n = S.mine.filter(t => t.due_date <= addDays(1)); if (n.length) new Notification('FestFlow reminder', {body:`${n.length} of your tasks are overdue or due within a day.`});
}

// ---------- actions ----------
const A = {
  authMode() { S.authMode = S.authMode === 'in' ? 'up' : 'in'; render(); },
  async signout() { await sb.auth.signOut(); },
  home() { S.cur = null; render(); },
  async open(d) { S.cur = d.id; S.tab = 'dashboard'; S.d = {}; render(); await loadEvent(); render(); },
  tab(d) { S.tab = d.id; render(); },
  close() { $('#modal').hidden = true; },
  add(d) {
    if (d.t === 'events' && !canCreateEvent()) return fail(new Error('Only admins can create events.'));
    if (d.t === 'tasks') return openTaskForm();
    if (d.t === 'memberExpense') return openExpenseSubmission();
    if (d.t === 'progress') return openProgressForm();
    const T = TABLES[d.t]; openForm('Add ' + T.one, T.f, null, v => saveRow(d.t, null, v));
  },
  edit(d) { const T = TABLES[d.t], row = (d.t === 'events' ? S.events : S.d[d.t]).find(x => x.id === d.id); openForm('Edit ' + T.one, T.f, row, v => saveRow(d.t, d.id, v)); },
  async del(d) { if (!confirm('Delete this ' + TABLES[d.t].one + '?')) return; try { ok(await sb.from(d.t).delete().eq('id', d.id)); await loadEvent(); render(); toast('Deleted'); } catch (e) { fail(e); } },
  async delEvent() { if (!confirm('Delete this event and everything in it? This cannot be undone.')) return;
    try { ok(await sb.from('events').delete().eq('id', S.cur)); S.cur = null; await loadEvents(); render(); toast('Event deleted'); } catch (e) { fail(e); } },
  invite() { openForm('Invite team member', [{k:'email', l:'Email', t:'email', req:1}, {k:'role', l:'Role', t:'select', o:['member','admin'], d:'member'}], null, async v => {
    const r = ok(await sb.rpc('invite_member', {p_event:S.cur, p_email:v.email, p_role:v.role})); await loadEvent(); render();
    toast(r.data === 'added' ? 'Member added' : 'Invite saved — they join when they sign up'); }); },
  async rmMember(d) { if (!confirm('Remove this member?')) return; try { ok(await sb.from('event_members').delete().eq('event_id', S.cur).eq('user_id', d.id));
    if (d.id === S.user.id) { S.cur = null; await loadEvents(); } else await loadEvent(); render(); } catch (e) { fail(e); } },
  async rmInvite(d) { try { ok(await sb.from('event_invites').delete().eq('event_id', S.cur).eq('email', d.id)); await loadEvent(); render(); } catch (e) { fail(e); } },
  async reviewExpense(d) {
    try {
      ok(await sb.from('expenses').update({review_status:d.status}).eq('id', d.id).eq('event_id', S.cur));
      await loadEvent(); render(); toast(`Expense ${d.status.toLowerCase()}`);
    } catch (e) { fail(e); }
  },
  csv() { csvDownload(S.events.find(e => e.id === S.cur)); },
  letter() { openLetterForm(); },
  billStatement() { renderBillStatement(); },
  print() { window.print(); },
  printLetter() {
    document.body.classList.add('printing-letter');
    window.print();
    document.body.classList.remove('printing-letter');
  },
  printBillStatement() {
    document.body.classList.add('printing-letter');
    window.print();
    document.body.classList.remove('printing-letter');
  },
  async notify() { await Notification.requestPermission(); remind(); render(); }
};
function canCreateEvent() {
  return S.events.length === 0 || S.events.some(e => isAdmin(e.id));
}
document.addEventListener('click', e => {
  if (e.target.closest('#menuBtn')) {
    const menu = $('#mobileMenu'), btn = $('#menuBtn'), open = menu.classList.toggle('open');
    btn.setAttribute('aria-expanded', open);
    btn.textContent = open ? '×' : '☰';
    return;
  }
  const b = e.target.closest('[data-a]');
  if (!b) return;
  e.preventDefault();
  A[b.dataset.a]?.(b.dataset);
  if ($('#mobileMenu')?.classList.contains('open')) {
    $('#mobileMenu').classList.remove('open');
    $('#menuBtn').setAttribute('aria-expanded', 'false');
    $('#menuBtn').textContent = '☰';
  }
});
document.addEventListener('submit', e => { if (e.target.id === 'authForm') { e.preventDefault(); submitAuth(e.target); } });
document.addEventListener('input', e => { if (e.target.id === 'q') { S.q = e.target.value; const p = e.target.selectionStart; render(); const q = $('#q'); q.focus(); q.setSelectionRange(p, p); } });
document.addEventListener('change', async e => {
  const t = e.target, up = async (tbl, id, vals) => { try { ok(await sb.from(tbl).update(vals).eq('id', id)); await loadEvents(); await loadEvent(); render(); } catch (er) { fail(er); render(); } };
  if (t.dataset.f) { S.filter = t.value; render(); }
  else if (t.dataset.st) up('tasks', t.dataset.st, {status:t.value});
  else if (t.dataset.mat) up('materials', t.dataset.mat, {status:t.value});
  else if (t.dataset.role) { try { ok(await sb.from('event_members').update({role:t.value}).eq('event_id', S.cur).eq('user_id', t.dataset.role)); toast('Role updated'); await loadEvent(); render(); } catch (er) { fail(er); } }
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  A.close();
  $('#mobileMenu')?.classList.remove('open');
  if ($('#menuBtn')) {
    $('#menuBtn').setAttribute('aria-expanded', 'false');
    $('#menuBtn').textContent = '☰';
  }
});

// ---------- boot ----------
async function boot() {
  if (!configured) return render();
  let started = false;
  const apply = async session => {
    S.user = session?.user || null;
    if (S.user) { await loadEvents(); if (!started) { started = true; subscribe(); remind(); } if (S.cur) await loadEvent(); }
    else { S.cur = null; S.events = []; }
    render();
  };
  sb.auth.onAuthStateChange((_ev, session) => setTimeout(() => apply(session), 0));
  const {data} = await sb.auth.getSession(); await apply(data.session);
}
boot();
})();
