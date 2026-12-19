'use strict';

// The web page where team members and team leaders give their weekly marks.

const crypto = require('crypto');
const http = require('http');
const { formatDuration, toIsoDate, toShortDate, taskMs, taskNo } = require('./parse');
const { buildPendingText } = require('./list');
const { weekWork, openWeeks, addDays, MAX_MARK } = require('./marks');
const { buildDashboard, RECENT_DAYS } = require('./dashboard');
const insights = require('./insights');
const { barChart, CHART_STYLE } = require('./charts');
const { photoCard, PHOTO_STYLE } = require('./pending-photo');

const MAX_TRIES = 5; // wrong PINs for one name
const MAX_TRIES_ALL = 50; // wrong PINs for all names together
const BLOCK_MS = 15 * 60000;
const SESSION_MS = 12 * 3600000;

const escapeHtml = (text) =>
    String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Escapes every value, except values made by html`` itself.
class Html extends String {}
const render = (value) =>
    Array.isArray(value)
        ? value.map(render).join('')
        : value instanceof Html
          ? String(value)
          : escapeHtml(value ?? '');
const html = (parts, ...values) =>
    new Html(parts.reduce((out, part, i) => out + render(values[i - 1]) + part));

const STYLE = new Html(`
:root { color-scheme: dark; --bg: #0b0c10; --side: #0f1015; --card: #14151b; --card2: #1a1c23; --text: #ecedf1;
  --soft: #8d91a0; --line: #24262f; --main: #4f6bff; --main-soft: rgba(79, 107, 255, .14); --on-main: #fff;
  --bad: #ff6b6b; --good: #3ddc97; --radius: 14px; }
* { box-sizing: border-box; }
html { background: var(--bg); }
body { margin: 0; background: var(--bg); color: var(--text); font: 15px/1.55 "Segoe UI", system-ui, -apple-system, Roboto, sans-serif; }
a { color: #8ea2ff; } p { margin: 0 0 12px; } .soft { color: var(--soft); } .bad { color: var(--bad); }
h1 { font-size: 1.6rem; font-weight: 600; margin: 0 0 4px; letter-spacing: -.01em; }
h2 { font-size: 1.05rem; font-weight: 600; margin: 0 0 10px; }
:focus-visible { outline: 2px solid var(--main); outline-offset: 2px; }

/* Layout: sidebar on the left, page on the right. */
.app { display: grid; grid-template-columns: 240px minmax(0, 1fr); min-height: 100vh;
  background: linear-gradient(to right, var(--side) 240px, var(--bg) 240px); }
.app > div { min-width: 0; }
.side { background: var(--side); border-right: 1px solid var(--line); padding: 20px 14px; display: flex; flex-direction: column; gap: 6px;
  position: sticky; top: 0; height: 100vh; }
.brand { display: flex; align-items: center; gap: 10px; font-weight: 600; font-size: 1.15rem; padding: 0 8px 14px; }
.logo { width: 30px; height: 30px; border-radius: 8px; background: linear-gradient(135deg, #4f6bff, #8a5bff); display: grid; place-items: center; flex: none; }
.group { font-size: .78rem; color: var(--soft); padding: 14px 10px 6px; border-top: 1px solid var(--line); margin-top: 6px; }
.menu { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.menu a { display: flex; align-items: center; gap: 10px; padding: 9px 10px; border-radius: 9px; color: #c4c7d2; text-decoration: none; font-size: .93rem; }
.menu a:hover { background: var(--card2); color: var(--text); }
.menu a[aria-current] { background: var(--main-soft); color: #fff; box-shadow: inset 0 0 0 1px rgba(79, 107, 255, .35); }
.menu svg { width: 17px; height: 17px; flex: none; opacity: .85; }
.me { margin-top: auto; background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 12px; display: flex; align-items: center; gap: 10px; }
.avatar { width: 34px; height: 34px; border-radius: 50%; background: var(--card2); border: 1px solid var(--line); display: grid; place-items: center; font-weight: 600; flex: none; }
.me div { flex: 1; min-width: 0; font-size: .9rem; } .me small { display: block; white-space: nowrap; color: var(--soft); font-size: .78rem; }
.me button { background: none; border: 1px solid var(--line); color: var(--soft); padding: 6px 10px; min-height: 0; font-size: .8rem; border-radius: 8px; }
.top { display: flex; align-items: center; gap: 10px; padding: 14px 28px; border-bottom: 1px solid var(--line); font-size: .85rem; color: var(--soft); }
.top b { color: var(--text); font-weight: 500; }
.content { padding: 28px; max-width: 1100px; position: relative; }
.content::before { content: ""; position: absolute; inset: -40px 10% auto; height: 340px; pointer-events: none; z-index: -1;
  background: radial-gradient(ellipse at center, rgba(79, 107, 255, .16), transparent 70%); }
body > main.content { margin: 0 auto; }
.head { display: flex; flex-wrap: wrap; align-items: end; justify-content: space-between; gap: 12px; margin: 0 0 22px; }

/* Cards, numbers and tables. */
.card { background: linear-gradient(180deg, var(--card2), var(--card)); border: 1px solid var(--line); border-radius: var(--radius); padding: 18px 20px; margin: 0 0 18px; }
.narrow { max-width: 380px; margin: 12vh auto 0; padding: 28px; box-shadow: 0 0 80px rgba(79, 107, 255, .18); border-color: rgba(79, 107, 255, .35); }
.facts { display: flex; flex-wrap: wrap; gap: 10px; margin: 0 0 14px; padding: 0; list-style: none; }
.facts li { background: var(--bg); border: 1px solid var(--line); border-radius: 10px; padding: 8px 14px; font-size: .85rem; color: var(--soft); }
.facts b { display: block; font-size: 1.25rem; color: var(--text); font-variant-numeric: tabular-nums; }
.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 14px; margin: 0 0 18px; }
.tile { background: linear-gradient(180deg, var(--card2), var(--card)); border: 1px solid var(--line); border-radius: var(--radius); padding: 16px 18px; color: var(--soft); font-size: .88rem; }
.tile b { display: block; font-size: 2rem; font-weight: 600; line-height: 1.2; color: var(--text); font-variant-numeric: tabular-nums; }
.tile.alert { border-color: rgba(255, 107, 107, .5); box-shadow: 0 0 40px rgba(255, 107, 107, .1); } .tile.alert b { color: var(--bad); }
.scroll { overflow-x: auto; margin: 0 0 8px; }
table { border-collapse: collapse; width: 100%; font-size: .9rem; }
th { color: var(--soft); font-weight: 500; font-size: .82rem; }
th, td { text-align: left; padding: 10px 14px 10px 0; border-bottom: 1px solid var(--line); vertical-align: top; }
tr:last-child td { border-bottom: 0; }
table.tight th, table.tight td { white-space: nowrap; }
td.line { white-space: nowrap; }
td.n, th.n { text-align: right; font-variant-numeric: tabular-nums; }
.bar { display: flex; height: 6px; border-radius: 3px; overflow: hidden; background: var(--line); min-width: 90px; margin-top: 8px; }
.bar span { display: block; height: 100%; } .bar .ok { background: var(--main); } .bar .late { background: var(--bad); }

/* Forms and buttons. */
form.mark { display: flex; flex-wrap: wrap; gap: 12px; align-items: end; border-top: 1px solid var(--line); padding-top: 14px; }
label { display: block; font-size: .85rem; color: var(--soft); } .grow { flex: 1 1 220px; }
input, select, button { font: inherit; width: 100%; padding: 9px 12px; border-radius: 10px; border: 1px solid var(--line);
  background: var(--bg); color: var(--text); min-height: 44px; }
input:focus, select:focus { border-color: var(--main); outline: none; box-shadow: 0 0 0 3px var(--main-soft); }
button { background: var(--main); color: var(--on-main); border: 0; cursor: pointer; width: auto; padding: 9px 20px; font-weight: 500; }
button:hover { filter: brightness(1.1); }
textarea { font: inherit; width: 100%; min-height: 320px; padding: 12px; border-radius: 10px; border: 1px solid var(--line);
  background: var(--bg); color: var(--text); }
.button { display: inline-block; background: var(--main); color: var(--on-main); border-radius: 10px; padding: 11px 20px; text-decoration: none; font-weight: 500; }
nav[aria-label="Week"] { display: inline-flex; gap: 4px; padding: 4px; border: 1px solid var(--line); border-radius: 999px; background: var(--card); margin: 0 0 14px; }
nav[aria-label="Week"] a { padding: 5px 14px; border-radius: 999px; color: var(--soft); text-decoration: none; font-size: .85rem; }
nav[aria-label="Week"] [aria-current] { background: var(--card2); color: var(--text); box-shadow: inset 0 0 0 1px var(--line); }

/* Filters, status pills and the task page. */
form.filters { display: grid; grid-template-columns: 2fr repeat(4, 1fr) auto; gap: 10px; align-items: end; margin: 0 0 18px; }
form.filters button { min-height: 44px; }
.pill { display: inline-block; padding: 2px 10px; border-radius: 99px; font-size: .78rem; white-space: nowrap; border: 1px solid var(--line); color: var(--soft); }
.pill.overdue, .pill.done-late { color: #ff8f8f; border-color: rgba(255, 107, 107, .45); background: rgba(255, 107, 107, .08); }
.pill.done { color: var(--good); border-color: rgba(61, 220, 151, .4); background: rgba(61, 220, 151, .07); }
.pill.open { color: #a9b6ff; border-color: rgba(79, 107, 255, .45); background: var(--main-soft); }
dl.info { display: grid; grid-template-columns: max-content 1fr; gap: 10px 22px; margin: 0; }
dl.info dt { color: var(--soft); } dl.info dd { margin: 0; }
td a, .name-link { color: var(--text); text-decoration: none; border-bottom: 1px dotted #5a5e6e; }
td a:hover { color: #fff; border-bottom-color: var(--main); }
.charts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 460px), 1fr)); gap: 0 18px; }
.photo-wrap { overflow-x: auto; border-radius: 12px; }
${CHART_STYLE}
${PHOTO_STYLE}

.short { display: none; }

/* Phones: the menu is a bar at the bottom, and a table row becomes a small card
   (table.stack: data-l is the name of the value). */
@media (max-width: 760px) {
  .app { grid-template-columns: minmax(0, 1fr); align-content: start; background: var(--bg); padding-bottom: calc(74px + env(safe-area-inset-bottom)); }
  .side { position: static; height: auto; flex-direction: row; align-items: center; justify-content: space-between; padding: 10px 16px;
    border-right: 0; border-bottom: 1px solid var(--line); gap: 12px; }
  .brand { padding: 0; font-size: 1rem; white-space: nowrap; } .narrow .brand { padding-bottom: 18px; font-size: 1.15rem; }
  .group, .top, .avatar { display: none; }
  .long { display: none; } .short { display: inline; }
  .menu { position: fixed; left: 0; right: 0; bottom: 0; z-index: 5; flex-direction: row; gap: 0; background: var(--side);
    border-top: 1px solid var(--line); padding: 6px 4px calc(6px + env(safe-area-inset-bottom)); }
  .menu li { flex: 1 1 0; min-width: 0; }
  .menu a { flex-direction: column; justify-content: center; gap: 4px; min-height: 50px; padding: 4px 0; font-size: 10.5px; line-height: 1.2; white-space: nowrap; }
  .menu svg { width: 21px; height: 21px; }
  .me { margin: 0; padding: 0; border: 0; background: none; min-width: 0; gap: 12px; }
  .me div { text-align: right; line-height: 1.25; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .me button { flex: none; } .me button { min-height: 40px; padding: 6px 12px; }
  .content { padding: 18px 14px; } h1 { font-size: 1.4rem; } .head { margin-bottom: 16px; }
  .tiles { grid-template-columns: repeat(2, 1fr); gap: 10px; } .tile { padding: 12px 14px; } .tile b { font-size: 1.6rem; }
  .card { padding: 16px 14px; margin-bottom: 14px; } .narrow { margin: 8vh 14px 0; padding: 24px 20px; }
  body > main.content { padding: 0; }
  .facts { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; } .facts li { padding: 8px 10px; font-size: .78rem; line-height: 1.35; } .facts b { font-size: 1.1rem; }
  /* 16px: a smaller size makes an iPhone zoom in when a field is pressed. */
  input, select, textarea { font-size: 16px; }
  form.filters { grid-template-columns: 1fr 1fr; } form.filters > * { min-width: 0; } form.filters .grow, form.filters button { grid-column: 1 / -1; }
  form.mark label { flex: 1 1 100%; } form.mark button { flex: 1 1 100%; }
  dl.info { grid-template-columns: 7.5rem minmax(0, 1fr); gap: 12px; }
  nav[aria-label="Week"] a { padding: 9px 18px; }

  .wide { display: none; }
  table.tight th { white-space: normal; vertical-align: bottom; } table.tight td { white-space: normal; } table.tight td:first-child { min-width: 84px; }
  table.tight { font-size: .86rem; } table.tight th { font-size: .74rem; } table.tight th, table.tight td { padding: 11px 7px 11px 0; } table.tight tr > :last-child { padding-right: 0; }
  td a { display: inline-block; padding: 2px 0; }

  table.stack, table.stack tbody { display: block; } table.stack tr.names { display: none; }
  table.stack tr { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 12px; padding: 14px 0; border-bottom: 1px solid var(--line); }
  table.stack.three tr { grid-template-columns: 1.5fr 1fr 1fr; }
  table.stack tr:last-child { border-bottom: 0; padding-bottom: 2px; } table.stack tr.names + tr { padding-top: 4px; }
  table.stack td { padding: 0; border: 0; order: 2; min-width: 0; font-size: .88rem; overflow-wrap: anywhere; }
  table.stack td[data-l]::before { content: attr(data-l); display: block; color: var(--soft); font-size: .76rem; }
  table.stack td.main { grid-column: 1 / -1; order: 1; font-size: .95rem; line-height: 1.45; } table.stack td.main a { display: inline; }
  table.stack td.id { order: 0; } table.stack td.state { order: 0; justify-self: end; }
  table.stack td.none { display: none; } table.stack td.line { white-space: normal; }
  svg.chart .axis { font-size: 17px; }
  .photo-wrap #card { zoom: .43; }
}
@media (max-width: 385px) { .photo-wrap #card { zoom: .39; } .menu a { font-size: 10px; } }
@media (max-width: 350px) { .photo-wrap #card { zoom: .33; } .menu a { font-size: 9px; } }
`);

const ICONS = {
    dashboard: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    marks: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
    pending: '<path d="M4 12l5 5L20 6"/><path d="M4 6h8M4 18h4" />',
    history: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    tasks: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
    machines: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
    charts: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    photo: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 8"/>',
};
const icon = (name) => new Html(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`);
const LOGO = new Html('<span class="logo"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12l5 5L20 6"/></svg></span>');

// opts: { active, title, refresh, tl, role }. tl: the user has team members.
// role: MD or Admin, who see everybody.
const page = (body, user, opts = {}) => {
    const links = [
        // key, address, name, short name for the bar on a phone
        ['dashboard', '/dashboard', 'Dashboard', 'Home'],
        ['tasks', '/tasks', 'All tasks', 'Tasks'],
        ['machines', '/machines', 'Machines', 'Machines'],
        ['charts', '/charts', 'Charts', 'Charts'],
        ['photo', '/photo', 'Pending photo', 'Photo'],
        ['marks', '/', 'Marks', 'Marks'],
        ...(opts.tl || opts.role ? [['pending', '/pending', 'Pending tasks', 'Pending']] : []),
        ...(user && !opts.role ? [['history', `/history?person=${encodeURIComponent(user)}`, 'My history', 'History']] : []),
    ];
    const head = html`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${opts.title ? `${opts.title} · Task tracker` : 'Task tracker'}</title>
${opts.refresh ? html`<meta http-equiv="refresh" content="${opts.refresh}">` : ''}
<style>${STYLE}</style></head><body>`;
    if (!user) return html`${head}<main class="content">${body}</main></body></html>`;
    return html`${head}<div class="app"><aside class="side"><div class="brand">${LOGO} Task tracker</div>
<div class="group">Overview</div>
<ul class="menu">${links.map(([key, href, name, short]) => html`<li><a href="${href}" ${key === opts.active ? new Html('aria-current="page"') : ''}>${icon(key)}<span class="long">${name}</span><span class="short">${short}</span></a></li>`)}</ul>
<form class="me" method="post" action="/logout"><span class="avatar">${user.slice(0, 1)}</span><div>${user}<small>${opts.role ? 'Sees all' : opts.tl ? 'Team leader' : 'Team member'}</small></div><button>Log out</button></form>
</aside><div><div class="top">Overview / <b>${opts.title || 'Task tracker'}</b></div><main class="content">${body}</main></div></div></body></html>`;
};

// No list of names here: the page can be open on the internet.
const loginPage = (error) => page(html`<div class="card narrow"><div class="brand">${LOGO} Task tracker</div>
<h1>Welcome back</h1><p class="soft">Log in with your name and PIN.</p>${error ? html`<p class="bad" role="alert">${error}</p>` : ''}
<form method="post" action="/login">
<p><label for="name">Name</label><input id="name" name="name" autocomplete="username" maxlength="60" required></p>
<p><label for="pin">PIN</label><input id="pin" name="pin" type="password" inputmode="numeric" autocomplete="off" required></p>
<button style="width:100%">Log in</button></form></div>`);

const weekName = (week) => `${toShortDate(week)} to ${toShortDate(addDays(week, 6))}`;

const workView = (work) => html`<ul class="facts">
<li><b>${work.given}</b>New tasks</li><li><b>${work.done}</b>Completed</li><li><b>${work.onTime}</b>Completed on time</li>
<li><b>${work.open}</b>Still open</li><li><b>${work.overdue}</b>Overdue</li>
<li><b>${work.avgMs === null ? '-' : formatDuration(work.avgMs)}</b>Average time (office hours)</li></ul>
${work.list.length === 0 ? html`<p class="soft">No tasks in this week.</p>` : html`<div class="scroll"><table class="stack">
<tr class="names"><th>Task</th><th>Target</th><th>Result</th><th>Time taken</th></tr>${work.list.map((t) => html`<tr>
<td class="main">${t.text}</td><td data-l="Target">${toShortDate(t.dueDate)}</td>
<td data-l="Result" class="${t.late ? 'bad' : ''}">${t.done ? (t.late ? 'Completed late' : 'Completed') : t.late ? 'Overdue' : 'Open'}</td>
<td data-l="Time taken" class="${t.done ? '' : 'none'}">${t.done ? formatDuration(t.ms) : '-'}</td></tr>`)}</table></div>`}`;

const markText = (row) =>
    row ? html`<b>${row.mark} / ${MAX_MARK}</b>${row.remark ? html` <span class="soft">${row.remark}</span>` : ''}` : 'Not given yet';

const markForm = (person, week, old, title) => html`<form class="mark" method="post" action="/mark">
<input type="hidden" name="person" value="${person}"><input type="hidden" name="week" value="${week}">
<label>${title}<select name="mark" required><option value="">Choose</option>${Array.from(
    { length: MAX_MARK },
    (_, i) => MAX_MARK - i,
).map((n) => html`<option ${old?.mark === n ? 'selected' : ''}>${n}</option>`)}</select></label>
<label class="grow">Reason<input name="remark" maxlength="500" value="${old?.remark}"></label>
<button>${old ? 'Change' : 'Save'}</button></form>`;

// readTasks() gives all rows of the bot's task table.
// photo: { groupId, groupIds, times } of the pending work photo, or null.
function createMarksServer({ team, marks, readTasks, photo = null, now = () => new Date() }) {
    const sessions = new Map(); // token -> { name, until }
    const failures = new Map(); // name -> { count, until }
    let failuresAll = { count: 0, until: 0 };
    const tidyName = (text) => String(text).trim().replace(/\s+/g, ' ').toLowerCase();
    const membersOf = (tl) => [...team].filter(([, p]) => p.tl === tl).map(([name]) => name);
    const view = (body, user, opts = {}) => page(body, user, { ...opts, tl: membersOf(user).length > 0, role: team.get(user)?.role });
    // Whose tasks the user sees: MD and Admin everybody's, a TL their team's and
    // their own, a team member only their own.
    const seesAll = (user) => Boolean(team.get(user)?.role);
    const workers = () => [...team].filter(([, p]) => !p.role).map(([name]) => name);
    const peopleOf = (user) => (seesAll(user) ? workers() : [...membersOf(user), user]);

    function userOf(req) {
        const token = /(?:^|;\s*)wb_session=([0-9a-f]+)/.exec(req.headers.cookie || '')?.[1];
        const session = sessions.get(token);
        if (!session || session.until < Date.now()) {
            sessions.delete(token);
            return {};
        }
        return { name: session.name, token };
    }

    // The answer is the same for a wrong PIN and for a name that does not exist.
    function logIn(typed, pin) {
        for (const [key, f] of failures) if (f.until <= Date.now()) failures.delete(key);
        if (failuresAll.until <= Date.now()) failuresAll = { count: 0, until: Date.now() + BLOCK_MS };
        const name = [...team.keys()].find((n) => tidyName(n) === tidyName(typed)) || tidyName(typed);
        const failed = failures.get(name);
        if (failed?.count >= MAX_TRIES || failuresAll.count >= MAX_TRIES_ALL) {
            return { error: 'Too many wrong PINs. Try again after 15 minutes.' };
        }
        if (!marks.checkPin(name, pin)) {
            failures.set(name, { count: (failed?.count || 0) + 1, until: Date.now() + BLOCK_MS });
            failuresAll.count++;
            return { error: 'Wrong name or PIN.' };
        }
        failures.delete(name);
        const token = crypto.randomBytes(32).toString('hex');
        sessions.set(token, { name, until: Date.now() + SESSION_MS });
        return { token };
    }

    function homePage(user, askedWeek, error) {
        const weeks = openWeeks(now());
        const week = weeks.includes(askedWeek) ? askedWeek : weeks[0];
        const tasks = readTasks();
        const tl = team.get(user).tl;
        const members = seesAll(user) ? workers() : membersOf(user);
        const mine = tl && marks.marksOf(user)[week];

        return view(html`<div class="head"><div><h1>Marks</h1><p class="soft">${weekName(week)}</p></div></div>
${error ? html`<p class="bad" role="alert">${error}</p>` : ''}
<nav aria-label="Week">${weeks.map((w, i) => html`<a href="/?week=${w}" ${w === week ? new Html('aria-current="page"') : ''}>${i ? 'Last week' : 'This week'}</a>`)}</nav>
${tl ? html`<section class="card"><h2>My work</h2><p><a href="/history?person=${encodeURIComponent(user)}">My older weeks</a></p>
${workView(weekWork(tasks, user, week, now()))}
${mine?.TL ? html`<p>My mark: ${markText(mine.TM)}</p><p class="soft">Your TL finished this week, so your mark cannot change.</p>` : markForm(user, week, mine?.TM, 'My mark (TM)')}</section>` : ''}
${members.map((person) => {
    const given = marks.marksOf(person)[week];
    return html`<section class="card"><h2>${person}</h2><p><a href="/history?person=${encodeURIComponent(person)}">Older weeks</a></p>
${workView(weekWork(tasks, person, week, now()))}<p>${person}'s own mark (TM): ${markText(given?.TM)}</p>
${team.get(person).tl === user ? markForm(person, week, given?.TL, 'TL mark') : html`<p>TL mark: ${markText(given?.TL)}</p>`}</section>`;
})}
${!tl && members.length === 0 ? html`<p>You have no TL and no team members in team.json.</p>` : ''}`, user, { active: 'marks', title: 'Marks' });
    }

    function dashboardPage(user) {
        const people = peopleOf(user);
        const d = buildDashboard(readTasks(), people, now());
        const t = d.totals;
        const shown = d.rows.filter((r) => r.person !== user || r.open + r.doneWeek > 0 || people.length === 1);
        const tile = (value, name, alert) =>
            html`<div class="tile ${alert ? 'alert' : ''}"><b>${value}</b>${name}</div>`;
        const pct = (v) => (v === null ? '-' : `${v}%`);
        const bar = (r) => {
            const total = r.open || 1;
            const late = (r.overdue / total) * 100;
            return new Html(`<div class="bar" title="${r.overdue} overdue of ${r.open} open"><span class="late" style="width:${late}%"></span><span class="ok" style="width:${r.open ? 100 - late : 0}%"></span></div>`);
        };
        const taskList = (title, list, cols) => html`<section class="card"><h2>${title}: ${list.length}</h2>
${list.length === 0 ? html`<p class="soft">None.</p>` : html`<div class="scroll"><table class="stack three">
<tr class="names"><th>Person</th><th>Task</th>${cols.map(([name]) => html`<th>${name}</th>`)}</tr>
${list.map((x) => html`<tr><td data-l="Person">${x.person}</td><td class="main">${x.text}</td>${cols.map(([name, value]) => html`<td data-l="${name}">${value(x)}</td>`)}</tr>`)}
</table></div>`}</section>`;

        return view(html`<div class="head"><div><h1>Dashboard</h1><p class="soft">${toShortDate(d.today)} · updates every minute</p></div></div>
<div class="tiles">${tile(t.open, 'Open tasks')}${tile(t.overdue, 'Overdue', t.overdue > 0)}${tile(t.dueToday, 'Target today')}
${tile(t.doneToday, 'Completed today')}${tile(t.doneWeek, 'Completed this week')}${tile(pct(t.onTimePct), `On time (${RECENT_DAYS} days)`)}</div>
<section class="card"><h2>Each person</h2><div class="scroll"><table class="tight">
<tr><th>Person</th><th class="n">Open</th><th class="n">Overdue</th><th class="n">Today</th><th class="wide"></th><th class="n">Completed<span class="wide"> this week</span></th><th class="n wide">On time</th><th class="wide">Average time</th></tr>
${shown.map((r) => html`<tr><td>${r.person}</td><td class="n">${r.open}</td><td class="n ${r.overdue ? 'bad' : ''}">${r.overdue}</td><td class="n">${r.dueToday}</td><td class="wide">${bar(r)}</td>
<td class="n">${r.doneWeek}</td><td class="n wide">${pct(r.onTimePct)}</td><td class="wide">${r.avgMs === null ? '-' : formatDuration(r.avgMs)}</td></tr>`)}
</table></div><p class="soft wide">Red part of the bar: overdue. On time and average time: tasks completed in the last ${RECENT_DAYS} days. Times count office hours only (8 am to 8 pm, not Sunday).</p><p class="soft short">On time and average time of each person: see <a href="/charts">Charts</a>. Completed: this week.</p></section>
${taskList('Overdue', d.overdue, [['Target', (x) => toShortDate(x.dueDate)], ['Overdue by', (x) => `${x.daysLate} day${x.daysLate === 1 ? '' : 's'}`]])}
${taskList('Target today', d.dueToday, [])}
${taskList('Completed today', d.doneToday, [['Time taken', (x) => formatDuration(x.ms)], ['Result', (x) => (x.late ? 'Late' : 'On time')]])}`, user, { active: 'dashboard', title: 'Dashboard', refresh: 60 });
    }

    // The bot never sends messages. This page only prepares the text, and the TL
    // sends it from their own WhatsApp.
    function pendingPage(user) {
        const members = seesAll(user) ? peopleOf(user) : membersOf(user);
        if (members.length === 0) return null;
        const today = toIsoDate(now());
        const pending = readTasks().filter(
            (t) => t.status === 'pending' && t.due_date <= today && members.includes(t.assignee),
        );
        if (pending.length === 0) {
            return view(html`<div class="head"><h1>Pending tasks</h1></div><div class="card"><h2>Nothing is pending</h2>
<p>All tasks with a target up to today are completed.</p></div>`, user, { active: 'pending', title: 'Pending tasks' });
        }
        const text = buildPendingText(pending, today);
        return view(html`<div class="head"><h1>Pending tasks</h1></div><section class="card"><h2>Pending tasks: ${pending.length}</h2>
<p class="soft">Tasks with a target up to today. Press the button, choose the group in WhatsApp and send.</p>
<p><a class="button" href="https://wa.me/?text=${encodeURIComponent(text)}">Share on WhatsApp</a></p>
<label for="text">Or copy this text</label><textarea id="text" readonly>${text}</textarea></section>`, user, { active: 'pending', title: 'Pending tasks' });
    }

    // A team member sees only their own marks. The TL, the MD and the Admin see both.
    function historyPage(user, person) {
        const isTl = team.get(person)?.tl === user || (seesAll(user) && team.has(person));
        if (!isTl && person !== user) return null;
        const weeks = marks.marksOf(person);
        const tasks = readTasks();
        const kinds = isTl ? ['TM', 'TL'] : ['TM'];
        const average = (kind) => {
            const all = Object.values(weeks).filter((w) => w[kind]).map((w) => w[kind].mark);
            return all.length ? (all.reduce((a, b) => a + b) / all.length).toFixed(1) : '-';
        };
        const shown = Object.keys(weeks).filter((w) => kinds.some((k) => weeks[w][k])).sort().reverse();
        return view(html`<div class="head"><h1>${person}: all weeks</h1></div><section class="card">
${shown.length === 0 ? html`<p class="soft">No marks yet.</p>` : html`<div class="scroll"><table class="stack">
<tr class="names"><th>Week</th><th>Completed</th><th>On time</th><th>Overdue</th>${kinds.map((k) => html`<th>${k} mark</th>`)}</tr>
${shown.map((w) => {
    const work = weekWork(tasks, person, w, now());
    return html`<tr><td class="main">${weekName(w)}</td><td data-l="Completed">${work.done}</td><td data-l="On time">${work.onTime}</td><td data-l="Overdue">${work.overdue}</td>${kinds.map((k) => html`<td data-l="${k} mark">${markText(weeks[w][k])}</td>`)}</tr>`;
})}</table></div><p>${kinds.map((k) => html`Average ${k} mark: <b>${average(k)}</b> &nbsp; `)}</p>`}</section>`, user, { active: person === user ? 'history' : 'marks', title: person === user ? 'My history' : person });
    }

    const pill = (state) => html`<span class="pill ${state.replace(' ', '-')}">${state.replace('done', 'completed').replace(/^./, (c) => c.toUpperCase())}</span>`;
    const when = (iso) => {
        if (!iso) return '-';
        const d = new Date(iso);
        return `${toShortDate(toIsoDate(d))} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    };
    const tasksLink = (params) => `/tasks?${new URLSearchParams(params)}`;

    function tasksPage(user, params) {
        const people = peopleOf(user);
        const tasks = readTasks();
        const f = insights.readFilters(params, people);
        const { total, rows } = insights.findTasks(tasks, people, f, now());
        const areas = [...new Set(tasks.filter((t) => people.includes(t.assignee)).map((t) => t.area || insights.NO_MACHINE))].sort();
        if (f.area && !areas.includes(f.area)) areas.push(f.area);
        const opt = (value, name, current) => html`<option value="${value}" ${value === current ? new Html('selected') : ''}>${name}</option>`;
        const periodName = { 7: 'Last 7 days', 30: 'Last 30 days', 90: 'Last 90 days', all: 'All time' };
        return view(html`<div class="head"><div><h1>All tasks</h1><p class="soft">Search and filter. Open tasks are always shown, however old.</p></div></div>
<form class="filters" method="get" action="/tasks">
<label class="grow">Search<input name="q" value="${f.q}" placeholder="Task, person or machine"></label>
<label>Person<select name="person">${opt('', 'Everybody', f.person)}${people.map((p) => opt(p, p, f.person))}</select></label>
<label>Machine<select name="area">${opt('', 'All machines', f.area)}${areas.map((a) => opt(a, a, f.area))}</select></label>
<label>Status<select name="status">${opt('all', 'All', f.status)}${opt('open', 'Open', f.status)}${opt('overdue', 'Overdue', f.status)}${opt('done', 'Completed', f.status)}</select></label>
<label>Given<select name="days">${insights.PERIODS.map((p) => opt(p, periodName[p], f.days))}</select></label>
<button>Show</button></form>
<section class="card"><h2>${total} task${total === 1 ? '' : 's'}${total > rows.length ? html` <span class="soft">(first ${rows.length} shown)</span>` : ''}</h2>
${rows.length === 0 ? html`<p class="soft">No task matches.</p>` : html`<div class="scroll"><table class="stack">
<tr class="names"><th>ID</th><th>Task</th><th>Person</th><th>Machine</th><th>Given</th><th>Target</th><th>Status</th><th>Time taken</th></tr>
${rows.map((t) => html`<tr><td class="soft id">${taskNo(t.id)}</td><td class="main"><a href="/task?id=${t.id}">${t.task_text}</a></td><td data-l="Person" class="line">${t.assignee}</td><td data-l="Machine" class="line">${t.area || '-'}</td>
<td data-l="Given" class="line">${toShortDate(toIsoDate(new Date(t.assigned_at)))}</td><td data-l="Target" class="line">${toShortDate(t.due_date)}</td>
<td class="state">${pill(t.state)}</td><td data-l="Time taken" class="line ${t.state.startsWith('done') ? '' : 'none'}">${t.state.startsWith('done') ? formatDuration(taskMs(t)) : '-'}</td></tr>`)}
</table></div>`}</section>`, user, { active: 'tasks', title: 'All tasks' });
    }

    function taskPage(user, id) {
        const t = readTasks().find((x) => String(x.id) === String(id) && x.status !== 'cancelled' && peopleOf(user).includes(x.assignee));
        if (!t) return null;
        const state = insights.stateOf(t, toIsoDate(now()));
        const done = state.startsWith('done');
        const row = (name, value) => html`<dt>${name}</dt><dd>${value}</dd>`;
        return view(html`<div class="head"><div><p class="soft"><a href="/tasks">All tasks</a></p><h1>Task ${taskNo(t.id)}</h1></div></div>
<section class="card"><p style="font-size:1.1rem">${t.task_text}</p><dl class="info">
${row('Status', pill(state))}
${row('Person', html`<a class="name-link" href="${tasksLink({ person: t.assignee, days: 'all' })}">${t.assignee}</a>`)}
${row('Machine', t.area ? html`<a class="name-link" href="${tasksLink({ area: t.area, days: 'all' })}">${t.area}</a>` : '-')}
${row('Given by', t.assigned_by || '-')}
${row('Given on', when(t.assigned_at))}
${row('Target', toShortDate(t.due_date))}
${row('Started', t.started_at ? html`${when(t.started_at)} by ${t.started_by || '-'}` : '-')}
${row('Completed on', done ? when(t.completed_at) : '-')}
${row('Completed by', done ? t.completed_by || '-' : '-')}
${row(done ? 'Time taken' : 'Open for', `${formatDuration(done ? taskMs(t) : taskMs({ ...t, completed_at: now().toISOString() }))} (office hours)`)}
${row('Todoist', t.todoist_task_id ? html`<a href="https://app.todoist.com/app/task/${t.todoist_task_id}">Open in Todoist</a>` : 'Not in Todoist yet')}
</dl></section>`, user, { active: 'tasks', title: `Task ${taskNo(t.id)}` });
    }

    function machinesPage(user) {
        const rows = insights.machineRows(readTasks(), peopleOf(user), now());
        const busy = rows.filter((r) => r.name !== insights.NO_MACHINE && r.open > 0).length;
        const late = rows.filter((r) => r.name !== insights.NO_MACHINE).reduce((s, r) => s + r.overdue, 0);
        const link = (r, status, value) => html`<a href="${tasksLink({ area: r.name, status, days: 'all' })}">${value}</a>`;
        return view(html`<div class="head"><div><h1>Machines</h1><p class="soft">Work on each machine and place. The machine comes from the voice message or the task text.</p></div></div>
<div class="tiles"><div class="tile"><b>${rows.filter((r) => r.name !== insights.NO_MACHINE).length}</b>Machines with tasks</div>
<div class="tile"><b>${busy}</b>With open work</div><div class="tile ${late ? 'alert' : ''}"><b>${late}</b>Overdue on machines</div></div>
<section class="card"><h2>Each machine</h2>${rows.length === 0 ? html`<p class="soft">No tasks yet.</p>` : html`<div class="scroll"><table class="tight">
<tr><th>Machine</th><th class="n">Open</th><th class="n">Overdue</th><th class="n">Completed<span class="wide"> (${RECENT_DAYS} days)</span></th><th class="wide">Last completed</th><th>Average time</th></tr>
${rows.map((r) => html`<tr><td>${link(r, 'all', r.name)}</td><td class="n">${r.open ? link(r, 'open', r.open) : 0}</td>
<td class="n ${r.overdue ? 'bad' : ''}">${r.overdue ? link(r, 'overdue', r.overdue) : 0}</td><td class="n">${r.doneRecent}</td>
<td class="wide">${r.lastDone ? toShortDate(r.lastDone) : '-'}</td><td>${r.avgMs === null ? '-' : formatDuration(r.avgMs)}</td></tr>`)}
</table></div>`}<p class="soft">Press a machine or a number to see its tasks. Completed and average time: tasks completed in the last ${RECENT_DAYS} days, office hours only.</p></section>`, user, { active: 'machines', title: 'Machines' });
    }

    function chartsPage(user) {
        const d = insights.chartData(readTasks(), peopleOf(user), now());
        const COLORS = { given: '#4f6bff', done: '#e76624', onTime: '#4f6bff', late: '#eb6263' };
        const legend = (items) => html`<ul class="legend">${items.map(([color, name]) => html`<li><i style="background:${color}"></i>${name}</li>`)}</ul>`;
        const dd = (iso) => toShortDate(iso).slice(0, 5);
        const daily = new Html(barChart({
            title: 'Tasks given and completed each day',
            items: d.days.map((x) => ({ label: dd(x.date), faded: x.sunday, values: x })),
            series: [{ key: 'given', name: 'Given', color: COLORS.given }, { key: 'done', name: 'Completed', color: COLORS.done }],
        }));
        const weekly = new Html(barChart({
            title: 'Tasks completed each week, on time and late',
            stacked: true,
            items: d.weeks.map((x) => ({ label: dd(x.week), values: x })),
            series: [{ key: 'onTime', name: 'On time', color: COLORS.onTime }, { key: 'late', name: 'Late', color: COLORS.late }],
        }));
        const max = Math.max(1, ...d.persons.map((p) => p.done));
        return view(html`<div class="head"><div><h1>Charts</h1><p class="soft">The numbers are in the table under each chart.</p></div></div>
<div class="charts">
<section class="card"><h2>Given and completed, last ${d.days.length} days</h2>${legend([[COLORS.given, 'Given'], [COLORS.done, 'Completed']])}${daily}
<details class="data"><summary>Show as table</summary><div class="scroll"><table class="tight"><tr><th>Day</th><th class="n">Given</th><th class="n">Completed</th></tr>
${d.days.map((x) => html`<tr><td>${toShortDate(x.date)}${x.sunday ? ' (Sunday)' : ''}</td><td class="n">${x.given}</td><td class="n">${x.done}</td></tr>`)}</table></div></details></section>
<section class="card"><h2>Completed each week, last ${d.weeks.length} weeks</h2>${legend([[COLORS.onTime, 'On time'], [COLORS.late, 'Late']])}${weekly}
<details class="data"><summary>Show as table</summary><div class="scroll"><table class="tight"><tr><th>Week from</th><th class="n">On time</th><th class="n">Late</th></tr>
${d.weeks.map((x) => html`<tr><td>${toShortDate(x.week)}</td><td class="n">${x.onTime}</td><td class="n">${x.late}</td></tr>`)}</table></div></details></section>
</div>
<section class="card"><h2>Each person, last ${RECENT_DAYS} days</h2>${d.persons.length === 0 ? html`<p class="soft">Nothing completed in these days.</p>` : html`<div class="scroll"><table class="tight">
<tr><th>Person</th><th class="n">Completed</th><th class="wide" style="width:40%"></th><th class="n">On time</th><th>Average time</th></tr>
${d.persons.map((p) => html`<tr><td>${p.person}</td><td class="n">${p.done}</td>
<td class="wide">${new Html(`<div class="bar" title="${p.onTime} on time, ${p.done - p.onTime} late"><span class="ok" style="width:${(p.onTime / max) * 100}%"></span><span class="late" style="width:${((p.done - p.onTime) / max) * 100}%"></span></div>`)}</td>
<td class="n">${p.onTimePct}%</td><td>${p.avgMs === null ? '-' : formatDuration(p.avgMs)}</td></tr>`)}
</table></div><p class="soft"><span class="wide">Blue: completed on time. Red: completed late. </span>Average time counts office hours only.</p>`}</section>`, user, { active: 'charts', title: 'Charts' });
    }

    // When the next pending photo goes: the next time in the list, Monday to Saturday.
    function nextPhoto(from) {
        for (let day = 0; day < 8; day++) {
            const date = new Date(from.getFullYear(), from.getMonth(), from.getDate() + day);
            if (date.getDay() === 0) continue;
            for (const time of [...photo.times].sort()) {
                const [h, m] = time.split(':').map(Number);
                const at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), h, m);
                if (at > from) return at;
            }
        }
        return null;
    }

    function photoPage(user) {
        const at = now();
        const today = toIsoDate(at);
        const pending = readTasks().filter((t) => t.status === 'pending'
            && (photo ? (photo.groupIds || [photo.groupId]).includes(t.group_id) : peopleOf(user).includes(t.assignee)))
            .sort((a, b) => a.id - b.id); // the same order as the bot, so the numbers are the same
        const next = photo && nextPhoto(at);
        const nextText = next ? `${toIsoDate(next) === today ? 'Today' : toShortDate(toIsoDate(next))} at ${when(next.toISOString()).slice(9)}` : '';
        return view(html`<div class="head"><div><h1>Pending photo</h1>
<p class="soft">${photo ? `The bot sends this photo to the group at ${photo.times.join(' and ')}, Monday to Saturday. Next: ${nextText}.` : 'The photo is off: PENDING_PHOTO_GROUP is empty in .env.'}</p></div></div>
<section class="card"><h2>If it was sent now</h2><p class="soft">This page only shows the photo. It does not send anything.</p>
<div class="photo-wrap">${new Html(photoCard(pending, at))}</div></section>`, user, { active: 'photo', title: 'Pending photo', refresh: 60 });
    }

    async function readForm(req) {
        let body = '';
        for await (const chunk of req) {
            body += chunk;
            if (body.length > 10000) throw new Error('Too much data.');
        }
        return Object.fromEntries(new URLSearchParams(body));
    }

    async function answer(req, res) {
        const url = new URL(req.url, 'http://localhost');
        const send = (status, body) => {
            res.writeHead(status, {
                'Content-Type': 'text/html; charset=utf-8',
                'Cache-Control': 'no-store',
                'X-Frame-Options': 'DENY',
                'X-Content-Type-Options': 'nosniff',
                'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; base-uri 'none'",
            });
            res.end(String(body));
        };
        const go = (to, cookie) => {
            res.writeHead(303, { Location: to, ...(cookie && { 'Set-Cookie': cookie }) });
            res.end();
        };
        const { name: user, token } = userOf(req);

        if (req.method === 'POST') {
            // Another website must not be able to send our forms.
            const origin = req.headers.origin;
            const ours = [`http://${req.headers.host}`, `https://${req.headers.host}`];
            if (origin && !ours.includes(origin)) return send(403, page('Not allowed.'));
            const secure = origin?.startsWith('https:') ? '; Secure' : '';
            const form = await readForm(req);
            if (url.pathname === '/login') {
                const result = logIn(form.name || '', form.pin || '');
                if (result.error) return send(401, loginPage(result.error));
                return go('/dashboard', `wb_session=${result.token}; HttpOnly; SameSite=Strict; Path=/${secure}`);
            }
            if (url.pathname === '/logout') {
                sessions.delete(token);
                return go('/', `wb_session=; HttpOnly; SameSite=Strict; Max-Age=0; Path=/${secure}`);
            }
            if (!user) return go('/');
            if (url.pathname === '/mark') {
                try {
                    marks.giveMark({ ...form, by: user }, now());
                } catch (error) {
                    return send(400, homePage(user, form.week, error.message));
                }
                return go(`/?week=${encodeURIComponent(form.week)}`);
            }
        }
        if (req.method === 'GET') {
            const pages = ['/', '/history', '/pending', '/dashboard', '/tasks', '/task', '/machines', '/charts', '/photo'];
            if (!pages.includes(url.pathname)) return send(404, page('Page not found.'));
            if (!user) return send(200, loginPage());
            if (url.pathname === '/') return send(200, homePage(user, url.searchParams.get('week')));
            if (url.pathname === '/dashboard') return send(200, dashboardPage(user));
            if (url.pathname === '/tasks') return send(200, tasksPage(user, url.searchParams));
            if (url.pathname === '/machines') return send(200, machinesPage(user));
            if (url.pathname === '/charts') return send(200, chartsPage(user));
            if (url.pathname === '/photo') return send(200, photoPage(user));
            if (url.pathname === '/task') {
                const one = taskPage(user, url.searchParams.get('id'));
                return one ? send(200, one) : send(404, view('Task not found.', user));
            }
            if (url.pathname === '/pending') {
                const pending = pendingPage(user);
                return pending ? send(200, pending) : send(403, view('Only a TL can open this page.', user));
            }
            const history = historyPage(user, url.searchParams.get('person'));
            return history ? send(200, history) : send(403, view('You cannot see this person.', user));
        }
        return send(404, page('Page not found.'));
    }

    return http.createServer((req, res) => {
        answer(req, res).catch((error) => {
            console.error('[Error]', error.message);
            if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain' });
            res.end('Something went wrong. Please try again.');
        });
    });
}

module.exports = { createMarksServer };
