'use strict';

// The web page where team members and team leaders give their weekly marks.

const crypto = require('crypto');
const http = require('http');
const { formatDuration, toIsoDate, toShortDate } = require('./parse');
const { buildPendingText } = require('./list');
const { weekWork, openWeeks, addDays, MAX_MARK } = require('./marks');
const { buildDashboard, RECENT_DAYS } = require('./dashboard');

const MAX_TRIES = 5;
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

/* Phones: the sidebar becomes a bar at the top. */
@media (max-width: 760px) {
  .app { grid-template-columns: minmax(0, 1fr); background: var(--bg); }
  .side { position: static; height: auto; padding: 12px 16px; border-right: 0; border-bottom: 1px solid var(--line); gap: 8px; }
  .brand { padding: 0; } .group { display: none; }
  .menu { flex-direction: row; overflow-x: auto; gap: 6px; }
  .menu a { white-space: nowrap; padding: 7px 12px; border: 1px solid var(--line); }
  .me { margin-top: 0; padding: 8px 10px; }
  .top { padding: 10px 16px; } .content { padding: 18px 16px; }
  .tiles { grid-template-columns: repeat(2, 1fr); gap: 10px; } .tile b { font-size: 1.6rem; }
  .card { padding: 16px; }
}
`);

const ICONS = {
    dashboard: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    marks: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
    pending: '<path d="M4 12l5 5L20 6"/><path d="M4 6h8M4 18h4" />',
    history: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
};
const icon = (name) => new Html(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`);
const LOGO = new Html('<span class="logo"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12l5 5L20 6"/></svg></span>');

// opts: { active, title, refresh, tl }. tl: the user has team members.
const page = (body, user, opts = {}) => {
    const links = [
        ['dashboard', '/dashboard', 'Dashboard'],
        ['marks', '/', 'Marks'],
        ...(opts.tl ? [['pending', '/pending', 'Pending tasks']] : []),
        ...(user ? [['history', `/history?person=${encodeURIComponent(user)}`, 'My history']] : []),
    ];
    const head = html`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${opts.title ? `${opts.title} · Task tracker` : 'Task tracker'}</title>
${opts.refresh ? html`<meta http-equiv="refresh" content="${opts.refresh}">` : ''}
<style>${STYLE}</style></head><body>`;
    if (!user) return html`${head}<main class="content">${body}</main></body></html>`;
    return html`${head}<div class="app"><aside class="side"><div class="brand">${LOGO} Task tracker</div>
<div class="group">Overview</div>
<ul class="menu">${links.map(([key, href, name]) => html`<li><a href="${href}" ${key === opts.active ? new Html('aria-current="page"') : ''}>${icon(key)}${name}</a></li>`)}</ul>
<form class="me" method="post" action="/logout"><span class="avatar">${user.slice(0, 1)}</span><div>${user}<small>${opts.tl ? 'Team leader' : 'Team member'}</small></div><button>Log out</button></form>
</aside><div><div class="top">Overview / <b>${opts.title || 'Task tracker'}</b></div><main class="content">${body}</main></div></div></body></html>`;
};

const loginPage = (names, error) => page(html`<div class="card narrow"><div class="brand">${LOGO} Task tracker</div>
<h1>Welcome back</h1><p class="soft">Log in with your name and PIN.</p>${error ? html`<p class="bad" role="alert">${error}</p>` : ''}
<form method="post" action="/login">
<p><label for="name">Name</label><select id="name" name="name">${names.map((n) => html`<option>${n}</option>`)}</select></p>
<p><label for="pin">PIN</label><input id="pin" name="pin" type="password" inputmode="numeric" autocomplete="off" required></p>
<button style="width:100%">Log in</button></form></div>`);

const weekName = (week) => `${toShortDate(week)} to ${toShortDate(addDays(week, 6))}`;

const workView = (work) => html`<ul class="facts">
<li><b>${work.given}</b>New tasks</li><li><b>${work.done}</b>Done</li><li><b>${work.onTime}</b>Done on time</li>
<li><b>${work.open}</b>Still open</li><li><b>${work.overdue}</b>Overdue</li>
<li><b>${work.avgMs === null ? '-' : formatDuration(work.avgMs)}</b>Average time (office hours)</li></ul>
${work.list.length === 0 ? html`<p class="soft">No tasks in this week.</p>` : html`<div class="scroll"><table>
<tr><th>Task</th><th>Target</th><th>Result</th><th>Time taken</th></tr>${work.list.map((t) => html`<tr>
<td>${t.text}</td><td>${toShortDate(t.dueDate)}</td>
<td class="${t.late ? 'bad' : ''}">${t.done ? (t.late ? 'Done late' : 'Done') : t.late ? 'Overdue' : 'Open'}</td>
<td>${t.done ? formatDuration(t.ms) : '-'}</td></tr>`)}</table></div>`}`;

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
function createMarksServer({ team, marks, readTasks, now = () => new Date() }) {
    const sessions = new Map(); // token -> { name, until }
    const failures = new Map(); // name -> { count, until }
    const membersOf = (tl) => [...team].filter(([, p]) => p.tl === tl).map(([name]) => name);
    const view = (body, user, opts = {}) => page(body, user, { ...opts, tl: membersOf(user).length > 0 });

    function userOf(req) {
        const token = /(?:^|;\s*)session=([0-9a-f]+)/.exec(req.headers.cookie || '')?.[1];
        const session = sessions.get(token);
        if (!session || session.until < Date.now()) {
            sessions.delete(token);
            return {};
        }
        return { name: session.name, token };
    }

    function logIn(name, pin) {
        const failed = failures.get(name);
        if (failed?.count >= MAX_TRIES && failed.until > Date.now()) {
            return { error: 'Too many wrong PINs. Try again after 15 minutes.' };
        }
        if (!marks.checkPin(name, pin)) {
            const count = failed && failed.until > Date.now() ? failed.count + 1 : 1;
            if (team.has(name)) failures.set(name, { count, until: Date.now() + BLOCK_MS });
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
        const members = membersOf(user);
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
${markForm(person, week, given?.TL, 'TL mark')}</section>`;
})}
${!tl && members.length === 0 ? html`<p>You have no TL and no team members in team.json.</p>` : ''}`, user, { active: 'marks', title: 'Marks' });
    }

    // A TL sees their team (and their own tasks). A team member sees only their own.
    function dashboardPage(user) {
        const people = [...membersOf(user), user];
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
${list.length === 0 ? html`<p class="soft">None.</p>` : html`<div class="scroll"><table>
<tr><th>Person</th><th>Task</th>${cols.map(([name]) => html`<th>${name}</th>`)}</tr>
${list.map((x) => html`<tr><td>${x.person}</td><td>${x.text}</td>${cols.map(([, value]) => html`<td>${value(x)}</td>`)}</tr>`)}
</table></div>`}</section>`;

        return view(html`<div class="head"><div><h1>Dashboard</h1><p class="soft">${toShortDate(d.today)} · updates every minute</p></div></div>
<div class="tiles">${tile(t.open, 'Open tasks')}${tile(t.overdue, 'Overdue', t.overdue > 0)}${tile(t.dueToday, 'Target today')}
${tile(t.doneToday, 'Done today')}${tile(t.doneWeek, 'Done this week')}${tile(pct(t.onTimePct), `On time (${RECENT_DAYS} days)`)}</div>
<section class="card"><h2>Each person</h2><div class="scroll"><table class="tight">
<tr><th>Person</th><th class="n">Open</th><th class="n">Overdue</th><th class="n">Today</th><th></th><th class="n">Done this week</th><th class="n">On time</th><th>Average time</th></tr>
${shown.map((r) => html`<tr><td>${r.person}</td><td class="n">${r.open}</td><td class="n ${r.overdue ? 'bad' : ''}">${r.overdue}</td><td class="n">${r.dueToday}</td><td>${bar(r)}</td>
<td class="n">${r.doneWeek}</td><td class="n">${pct(r.onTimePct)}</td><td>${r.avgMs === null ? '-' : formatDuration(r.avgMs)}</td></tr>`)}
</table></div><p class="soft">Red part of the bar: overdue. On time and average time: tasks done in the last ${RECENT_DAYS} days. Times count office hours only (8 am to 8 pm, not Sunday).</p></section>
${taskList('Overdue', d.overdue, [['Target', (x) => toShortDate(x.dueDate)], ['Late by', (x) => `${x.daysLate} day${x.daysLate === 1 ? '' : 's'}`]])}
${taskList('Target today', d.dueToday, [])}
${taskList('Done today', d.doneToday, [['Time taken', (x) => formatDuration(x.ms)], ['Result', (x) => (x.late ? 'Late' : 'On time')]])}`, user, { active: 'dashboard', title: 'Dashboard', refresh: 60 });
    }

    // The bot never sends messages. This page only prepares the text, and the TL
    // sends it from their own WhatsApp.
    function pendingPage(user) {
        const members = membersOf(user);
        if (members.length === 0) return null;
        const today = toIsoDate(now());
        const pending = readTasks().filter(
            (t) => t.status === 'pending' && t.due_date <= today && members.includes(t.assignee),
        );
        if (pending.length === 0) {
            return view(html`<div class="head"><h1>Pending tasks</h1></div><div class="card"><h2>Nothing is pending</h2>
<p>All tasks with a target up to today are done.</p></div>`, user, { active: 'pending', title: 'Pending tasks' });
        }
        const text = buildPendingText(pending, today);
        return view(html`<div class="head"><h1>Pending tasks</h1></div><section class="card"><h2>Pending tasks: ${pending.length}</h2>
<p class="soft">Tasks with a target up to today. Press the button, choose the group in WhatsApp and send.</p>
<p><a class="button" href="https://wa.me/?text=${encodeURIComponent(text)}">Share on WhatsApp</a></p>
<label for="text">Or copy this text</label><textarea id="text" readonly>${text}</textarea></section>`, user, { active: 'pending', title: 'Pending tasks' });
    }

    // A team member sees only their own marks. The TL sees both.
    function historyPage(user, person) {
        const isTl = team.get(person)?.tl === user;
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
${shown.length === 0 ? html`<p class="soft">No marks yet.</p>` : html`<div class="scroll"><table>
<tr><th>Week</th><th>Done</th><th>On time</th><th>Overdue</th>${kinds.map((k) => html`<th>${k} mark</th>`)}</tr>
${shown.map((w) => {
    const work = weekWork(tasks, person, w, now());
    return html`<tr><td>${weekName(w)}</td><td>${work.done}</td><td>${work.onTime}</td><td>${work.overdue}</td>${kinds.map((k) => html`<td>${markText(weeks[w][k])}</td>`)}</tr>`;
})}</table></div><p>${kinds.map((k) => html`Average ${k} mark: <b>${average(k)}</b> &nbsp; `)}</p>`}</section>`, user, { active: person === user ? 'history' : 'marks', title: person === user ? 'My history' : person });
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
                'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'",
            });
            res.end(String(body));
        };
        const go = (to, cookie) => {
            res.writeHead(303, { Location: to, ...(cookie && { 'Set-Cookie': cookie }) });
            res.end();
        };
        const { name: user, token } = userOf(req);
        const names = [...team.keys()];

        if (req.method === 'POST') {
            // Another website must not be able to send our forms.
            const origin = req.headers.origin;
            if (origin && origin !== `http://${req.headers.host}`) return send(403, page('Not allowed.'));
            const form = await readForm(req);
            if (url.pathname === '/login') {
                const result = logIn(form.name || '', form.pin || '');
                if (result.error) return send(401, loginPage(names, result.error));
                return go('/dashboard', `session=${result.token}; HttpOnly; SameSite=Strict; Path=/`);
            }
            if (url.pathname === '/logout') {
                sessions.delete(token);
                return go('/', 'session=; Max-Age=0; Path=/');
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
            if (!['/', '/history', '/pending', '/dashboard'].includes(url.pathname)) return send(404, page('Page not found.'));
            if (!user) return send(200, loginPage(names));
            if (url.pathname === '/') return send(200, homePage(user, url.searchParams.get('week')));
            if (url.pathname === '/dashboard') return send(200, dashboardPage(user));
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
