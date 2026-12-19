'use strict';

// The PMI - MTN app: tasks, machines, reports and the weekly marks. It is a web
// page that a phone can add to the home screen. It has no JavaScript.

const http = require('http');
const { formatDuration, toIsoDate, toShortDate, taskMs, taskNo } = require('./parse');
const { buildPendingText } = require('./list');
const { weekWork, openWeeks, addDays, MAX_MARK } = require('./marks');
const { buildDashboard, RECENT_DAYS } = require('./dashboard');
const insights = require('./insights');
const { barChart } = require('./charts');
const { photoCard } = require('./pending-photo');
const look = require('./app-look');

const MAX_TRIES = 5; // wrong PINs for one name
const MAX_TRIES_ALL = 50; // wrong PINs for all names together
const BLOCK_MS = 15 * 60000;
const SESSION_DAYS = 30; // an app on the phone stays logged in
const SHORT_LIST = 5; // tasks of each kind on Home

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

const STYLE = new Html(look.STYLE);
const icon = (name) => new Html(`<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${look.ICONS[name]}</svg>`);
const BRAND = html`<img src="/app/mark.png" alt="" width="34" height="34">${look.APP_NAME}`;
const current = (yes) => (yes ? new Html('aria-current="page"') : '');

// "Adaikala Raj" and "AdaikalaRaj" are both AR. MD is MD.
const initials = (name) => {
    const capitals = name.match(/\p{Lu}/gu) || [];
    return (capitals.length > 1 ? capitals.slice(0, 2).join('') : name.slice(0, 2)).toUpperCase();
};
const titleCase = (name) => name.split(' ').map((w) => (/[aeiou]/i.test(w) ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w)).join(' ');
const avatar = (name, size = '') => html`<span class="avatar ${size}" aria-hidden="true">${initials(name)}</span>`;

// A ring that is filled up to pct.
const RING = 2 * Math.PI * 42;
const ring = (pct, name) => html`<span class="ring"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="42"/><circle class="part" cx="50" cy="50" r="42" stroke-dasharray="${((pct / 100) * RING).toFixed(1)} ${RING.toFixed(1)}" transform="rotate(-90 50 50)"/></svg><span><b>${pct}%</b>${name}</span></span>`;

const roleName = (opts) => (opts.role ? 'Sees all' : opts.tl ? 'Team leader' : 'Team member');

// The pages that are under "More" on a phone: key, address, name, what it is.
const extraLinks = (user, opts) => [
    ['photo', '/photo', 'Pending photo', 'What the bot sends to the group'],
    ['marks', '/marks', 'Marks', 'Weekly marks from 1 to 10'],
    ...(opts.tl || opts.role ? [['pending', '/pending', 'Pending tasks', 'Share the list on WhatsApp']] : []),
    ...(user && !opts.role ? [['history', `/history?person=${encodeURIComponent(user)}`, 'My history', 'My older weeks']] : []),
];

// opts: { active, title, refresh, tl, role, back }. tl: the user has team members.
// role: MD or Admin, who see everybody. back: { href, name } for a page that is
// opened from another page: an app on an iPhone has no back button of its own.
const page = (body, user, opts = {}) => {
    const tabs = [
        ['home', '/', 'Home'],
        ['tasks', '/tasks', 'Tasks'],
        ['machines', '/machines', 'Machines'],
        ['reports', '/charts', 'Reports'],
    ];
    const extra = extraLinks(user, opts);
    const item = (cls) => ([key, href, name]) => html`<li class="${cls}"><a href="${href}" ${current(key === opts.active || (key === 'more' && extra.some(([k]) => k === opts.active)))}>${icon(key)}${name}</a></li>`;
    const head = html`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>${opts.title ? `${opts.title} · ${look.APP_NAME}` : look.APP_NAME}</title>
<link rel="manifest" href="/manifest.webmanifest"><link rel="icon" type="image/png" href="/app/mark.png"><link rel="apple-touch-icon" href="/app/apple-touch-icon.png">
<meta name="theme-color" content="${look.BACKGROUND}"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="${look.APP_NAME}"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"><meta name="format-detection" content="telephone=no">
${opts.refresh ? html`<meta http-equiv="refresh" content="${opts.refresh}">` : ''}
<style>${STYLE}</style></head><body>`;
    if (!user) return html`${head}${body}</body></html>`;
    const { back } = opts;
    const bar = back
        ? html`<header class="bar"><a class="back" href="${back.href}">${icon('back')}${back.name}</a><b>${opts.title}</b><span></span></header>`
        : html`<header class="bar home"><span class="brand">${BRAND}</span><a href="/more" aria-label="${user}: more">${avatar(user)}</a></header>`;
    return html`${head}<div class="app ${back ? 'sub' : ''}">${bar}<nav class="side" aria-label="Menu"><a class="brand" href="/">${BRAND}</a>
<ul class="menu">${tabs.map(item(''))}${extra.map(item('computer'))}${item('phone')(['more', '/more', 'More'])}</ul>
<form class="me" method="post" action="/logout">${avatar(user)}<div>${user}<small>${roleName(opts)}</small></div><button>Log out</button></form>
</nav><main>${back ? html`<a class="up" href="${back.href}">${icon('back')}${back.name}</a>` : ''}${body}</main></div></body></html>`;
};

// For strangers: a page with only one sentence.
const plainPage = (text) => page(html`<main class="hello"><h1>${text}</h1><p class="soft"><a href="/">Open ${look.APP_NAME}</a></p></main>`);

// No list of names here: the page can be open on the internet.
const loginPage = (error) => page(html`<main class="hello"><img src="/app/icon-512.png" alt="" width="124" height="124">
<h1>${look.APP_NAME}</h1><p class="soft">Maintenance work</p>${error ? html`<p class="bad" role="alert">${error}</p>` : ''}
<form method="post" action="/login">
<p><label for="name">Name</label><input id="name" name="name" autocomplete="username" autocapitalize="words" maxlength="60" required></p>
<p><label for="pin">PIN</label><input id="pin" name="pin" type="password" inputmode="numeric" autocomplete="current-password" required></p>
<button>Log in</button></form></main>`);

// "17 hrs 0 mins" is written as "17 hrs".
const time = (ms) => formatDuration(ms).replace(/ 0 mins$/, '');
const weekName = (week) => `${toShortDate(week)} to ${toShortDate(addDays(week, 6))}`;

const days = (n) => `${n} day${n === 1 ? '' : 's'}`;

const workView = (work) => html`<ul class="facts">
<li><b>${work.given}</b>New</li><li><b>${work.done}</b>Completed</li><li><b>${work.onTime}</b>On time</li>
<li><b>${work.open}</b>Open</li><li><b>${work.overdue}</b>Overdue</li>
<li><b>${work.avgMs === null ? '-' : time(work.avgMs)}</b>Average time</li></ul>
${work.list.length === 0 ? html`<p class="soft" style="margin:14px 0 0">No tasks in this week.</p>` : html`<details style="margin-top:8px"><summary>Show the tasks (${work.list.length})</summary><ul class="plain">${work.list.map((t) => html`<li>${t.text}
<small>Target ${toShortDate(t.dueDate)} · <span class="${t.late ? 'bad' : ''}">${t.done ? (t.late ? 'Completed late' : 'Completed') : t.late ? 'Overdue' : 'Open'}</span>${t.done ? ` · ${time(t.ms)}` : ''}</small></li>`)}</ul></details>`}`;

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

// readTasks() gives all rows of the bot's task table, readAreas() the machines with
// their category.
// photo: { groupId, groupIds, times } of the pending work photo, or null.
function createMarksServer({ team, marks, readTasks, readAreas = () => [], photo = null, now = () => new Date() }) {
    const files = look.publicFiles();
    const failures = new Map(); // name -> { count, until }
    let failuresAll = { count: 0, until: 0 };
    const tidyName = (text) => String(text).trim().replace(/\s+/g, ' ').toLowerCase();
    const membersOf = (tl) => [...team].filter(([, p]) => p.tl === tl).map(([name]) => name);
    const rights = (user) => ({ tl: membersOf(user).length > 0, role: team.get(user)?.role });
    const view = (body, user, opts = {}) => page(body, user, { ...opts, ...rights(user) });
    const MORE = { href: '/more', name: 'More' };
    // Whose tasks the user sees: MD and Admin everybody's, a TL their team's and
    // their own, a team member only their own.
    const seesAll = (user) => Boolean(team.get(user)?.role);
    const workers = () => [...team].filter(([, p]) => !p.role).map(([name]) => name);
    const peopleOf = (user) => (seesAll(user) ? workers() : [...membersOf(user), user]);

    function userOf(req) {
        const token = /(?:^|;\s*)wb_session=([0-9a-f]+)/.exec(req.headers.cookie || '')?.[1];
        const name = token && marks.sessionName(token);
        return name ? { name, token } : {};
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
        return { token: marks.startSession(name, Date.now() + SESSION_DAYS * 86400000) };
    }

    function marksPage(user, askedWeek, error) {
        const weeks = openWeeks(now());
        const week = weeks.includes(askedWeek) ? askedWeek : weeks[0];
        const tasks = readTasks();
        const tl = team.get(user).tl;
        const members = seesAll(user) ? workers() : membersOf(user);
        const mine = tl && marks.marksOf(user)[week];

        return view(html`<div class="head"><div><h1>Marks</h1><p class="soft">${weekName(week)}</p></div></div>
${error ? html`<p class="bad" role="alert">${error}</p>` : ''}
<nav class="chips" aria-label="Week">${weeks.map((w, i) => html`<a href="/marks?week=${w}" ${current(w === week)}>${i ? 'Last week' : 'This week'}</a>`)}</nav>
${tl ? html`<section class="card"><div class="title" style="margin:0"><h2>My work</h2><a href="/history?person=${encodeURIComponent(user)}">Older weeks</a></div>
${workView(weekWork(tasks, user, week, now()))}
${mine?.TL ? html`<p style="margin:14px 0 4px">My mark: ${markText(mine.TM)}</p><p class="soft">Your TL finished this week, so your mark cannot change.</p>` : markForm(user, week, mine?.TM, 'My mark (TM)')}</section>` : ''}
${members.map((person) => {
    const given = marks.marksOf(person)[week];
    return html`<section class="card"><div class="title" style="margin:0"><h2>${person}</h2><a href="/history?person=${encodeURIComponent(person)}">Older weeks</a></div>
${workView(weekWork(tasks, person, week, now()))}<p style="margin:14px 0 4px">Own mark (TM): ${markText(given?.TM)}</p>
${team.get(person).tl === user ? markForm(person, week, given?.TL, 'TL mark') : html`<p style="margin:0">TL mark: ${markText(given?.TL)}</p>`}</section>`;
})}
${!tl && members.length === 0 ? html`<p>You have no TL and no team members in team.json.</p>` : ''}`, user, { active: 'marks', title: 'Marks', back: MORE });
    }

    // One task as a card. It is used on Home and on Tasks.
    function taskCard(t) {
        const today = toIsoDate(now());
        const state = insights.stateOf(t, today);
        const done = state.startsWith('done');
        const label = done ? null
            : state === 'overdue' ? `Overdue ${days(insights.daysBetween(t.due_date, today))}`
            : t.due_date === today ? 'Today'
            : t.due_date === addDays(today, 1) ? 'Tomorrow' : null;
        const last = done ? `Took ${time(taskMs(t))}` : t.started_at ? 'Started' : `Target ${toShortDate(t.due_date)}`;
        return html`<a class="task" href="/task?id=${t.id}"><span class="t1"><span>${taskNo(t.id)}${t.area ? ` · ${insights.machineName(t.area)}` : ''}</span>${pill(state, label)}</span>
<span class="t2">${t.task_text}</span><span class="t3"><span class="who">${avatar(t.assignee, 'mini')}${t.assignee}</span><span>${last}</span></span></a>`;
    }

    function homePage(user) {
        const people = peopleOf(user);
        const at = now();
        const d = buildDashboard(readTasks(), people, at);
        const t = d.totals;
        const part = at.getHours() < 12 ? 'morning' : at.getHours() < 17 ? 'afternoon' : 'evening';
        const openLink = tasksLink({ status: 'open', days: 'all' });
        const overdueLink = tasksLink({ status: 'overdue', days: 'all' });
        const doneLink = tasksLink({ status: 'done' });
        const under = t.onTimePct === null
            ? `${at.toLocaleDateString('en-GB', { weekday: 'long' })}, ${toShortDate(d.today)}`
            : `On time: tasks completed in the last ${RECENT_DAYS} days`;
        const tile = (href, value, name, kind = '') => html`<a class="tile ${kind}" href="${href}"><b>${value}</b>${name}</a>`;
        const section = (id, name, list, all) => (list.length === 0 ? '' : html`<section id="${id}"><div class="title"><h2>${name}: ${list.length}</h2>${list.length > SHORT_LIST ? html`<a href="${all}">See all</a>` : ''}</div>
<div class="tasks">${list.slice(0, SHORT_LIST).map(taskCard)}</div></section>`);
        const teamRows = d.rows.filter((r) => r.person !== user || r.open + r.doneWeek > 0);

        return view(html`<div class="head"><p class="soft" style="margin:0 0 2px">Good ${part}</p><h1>${user}</h1></div>
<a class="hero" href="${openLink}"><span class="hero-in"><span>Open tasks<b>${t.open}</b></span>${t.onTimePct === null ? '' : ring(t.onTimePct, 'On time')}</span><small>${under}${icon('go')}</small></a>
<div class="tiles">${tile(overdueLink, t.overdue, 'Overdue', t.overdue ? 'alert' : '')}${tile(t.dueToday ? '#today' : openLink, t.dueToday, 'Target today')}
${tile(t.doneToday ? '#completed' : doneLink, t.doneToday, 'Completed today', t.doneToday ? 'ok' : '')}${tile('/charts', t.doneWeek, 'Completed this week')}</div>
${t.open + t.doneToday === 0 ? html`<div class="card none" style="margin-top:14px">${icon('ok')}All work is completed.</div>` : ''}
${section('today', 'Target today', d.dueToday, openLink)}
${section('overdue', 'Overdue', d.overdue, overdueLink)}
${section('completed', 'Completed today', d.doneToday, doneLink)}
${people.length < 2 ? '' : html`<section><div class="title"><h2>Team</h2></div><ul class="list">${teamRows.map((r) => html`<li><a class="row" href="${tasksLink({ person: r.person, days: 'all' })}">${avatar(r.person)}
<div>${r.person}<small>${r.open} open · ${r.doneWeek} completed this week</small></div>${r.overdue ? html`<span class="pill overdue">${r.overdue} overdue</span>` : ''}${icon('go')}</a></li>`)}</ul></section>`}`, user, { active: 'home', title: 'Home', refresh: 60 });
    }

    function morePage(user) {
        const opts = rights(user);
        return view(html`<div class="head"><h1>More</h1></div>
<div class="card" style="display:flex;align-items:center;gap:16px">${avatar(user, 'big')}<div><h2>${user}</h2><span class="soft">${roleName(opts)}</span></div></div>
<ul class="list">${extraLinks(user, opts).map(([key, href, name, about]) => html`<li><a class="row" href="${href}"><span class="sign">${icon(key)}</span><div>${name}<small>${about}</small></div>${icon('go')}</a></li>`)}</ul>
<ul class="list"><li><details><summary class="row"><span class="sign">${icon('phone')}</span><div>Put the app on my phone<small>iPhone and Android</small></div></summary>
<ol class="steps"><li><b>iPhone:</b> open this page in Safari, press Share, then <b>Add to Home Screen</b>.</li><li><b>Android:</b> open this page in Chrome, press the three dots, then <b>Add to Home screen</b> or <b>Install app</b>.</li><li>Open ${look.APP_NAME} from the new icon and log in once.</li></ol></details></li></ul>
<form class="list" method="post" action="/logout"><button class="row out">Log out</button></form>`, user, { active: 'more', title: 'More' });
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
<p>All tasks with a target up to today are completed.</p></div>`, user, { active: 'pending', title: 'Pending tasks', back: MORE });
        }
        const text = buildPendingText(pending, today);
        return view(html`<div class="head"><h1>Pending tasks</h1></div><section class="card"><h2>Pending tasks: ${pending.length}</h2>
<p class="soft">Tasks with a target up to today. Press the button, choose the group in WhatsApp and send.</p>
<p><a class="button" href="https://wa.me/?text=${encodeURIComponent(text)}">Share on WhatsApp</a></p>
<label for="text">Or copy this text</label><textarea id="text" readonly>${text}</textarea></section>`, user, { active: 'pending', title: 'Pending tasks', back: MORE });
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
${shown.length === 0 ? html`<p class="soft" style="margin:0">No marks yet.</p>` : html`<p>${kinds.map((k) => html`Average ${k} mark: <b>${average(k)}</b> &nbsp; `)}</p><ul class="plain">
${shown.map((w) => {
    const work = weekWork(tasks, person, w, now());
    return html`<li>${weekName(w)}<small>${work.done} completed · ${work.onTime} on time · ${work.overdue} overdue</small>${kinds.map((k) => html`<div>${k} mark: ${markText(weeks[w][k])}</div>`)}</li>`;
})}</ul>`}</section>`, user, {
            active: person === user ? 'history' : 'marks',
            title: person === user ? 'My history' : person,
            back: person === user ? MORE : { href: '/marks', name: 'Marks' },
        });
    }

    const pill = (state, label) => html`<span class="pill ${state.replace(' ', '-')}">${label || state.replace('done', 'completed').replace(/^./, (c) => c.toUpperCase())}</span>`;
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
        const areas = [...new Set(tasks.filter((t) => people.includes(t.assignee)).map((t) => insights.machineName(t.area)))]
            .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
        if (f.area && f.area !== insights.NO_MACHINE) f.area = insights.machineName(f.area);
        if (f.area && !areas.includes(f.area)) areas.push(f.area);
        const opt = (value, name, chosen) => html`<option value="${value}" ${value === chosen ? new Html('selected') : ''}>${name}</option>`;
        const periodName = { 7: 'Last 7 days', 30: 'Last 30 days', 90: 'Last 90 days', all: 'All time' };
        const used = [f.person, f.area, f.days !== '30' && periodName[f.days]].filter(Boolean);
        const chip = (status, name) => {
            const params = Object.entries({ ...f, status }).filter(([, value]) => value);
            return html`<a href="${tasksLink(params)}" ${current(f.status === status)}>${name}</a>`;
        };
        return view(html`<div class="head"><h1>Tasks</h1></div>
<form method="get" action="/tasks"><input type="hidden" name="status" value="${f.status}">
<div class="search">${icon('search')}<input type="search" name="q" value="${f.q}" placeholder="Task, person or machine" aria-label="Search" enterkeyhint="search"></div>
<nav class="chips" aria-label="Status">${chip('all', 'All')}${chip('open', 'Open')}${chip('overdue', 'Overdue')}${chip('done', 'Completed')}</nav>
<details class="filters"><summary>${used.length ? `Filter: ${used.join(', ')}` : 'Filter'}</summary><div class="fields">
<label>Person<select name="person">${opt('', 'Everybody', f.person)}${people.map((p) => opt(p, p, f.person))}</select></label>
<label>Machine<select name="area">${opt('', 'All machines', f.area)}${areas.map((a) => opt(a, a, f.area))}</select></label>
<label>Given<select name="days">${insights.PERIODS.map((p) => opt(p, periodName[p], f.days))}</select></label>
<button>Show</button></div></details></form>
<div class="title"><h2>${total} task${total === 1 ? '' : 's'}</h2>${total > rows.length ? html`<span class="soft">first ${rows.length} shown</span>` : ''}</div>
${rows.length === 0 ? html`<div class="card none">No task matches.</div>` : html`<div class="tasks">${rows.map(taskCard)}</div>`}`, user, { active: 'tasks', title: 'Tasks' });
    }

    function taskPage(user, id, back) {
        const t = readTasks().find((x) => String(x.id) === String(id) && x.status !== 'cancelled' && peopleOf(user).includes(x.assignee));
        if (!t) return null;
        const state = insights.stateOf(t, toIsoDate(now()));
        const done = state.startsWith('done');
        const row = (name, value) => html`<div><dt>${name}</dt><dd>${value}</dd></div>`;
        return view(html`<div class="head"><h1>Task ${taskNo(t.id)}</h1></div>
<section class="card">${pill(state)}<p class="task-text">${t.task_text}</p></section><dl class="info">
${row('Person', html`<a href="${tasksLink({ person: t.assignee, days: 'all' })}">${t.assignee}</a>`)}
${row('Machine', t.area ? html`<a href="${tasksLink({ area: insights.machineName(t.area), days: 'all' })}">${insights.machineName(t.area)}</a>` : '-')}
${row('Given by', t.assigned_by || '-')}
${row('Given on', when(t.assigned_at))}
${row('Target', toShortDate(t.due_date))}
${row('Started', t.started_at ? html`${when(t.started_at)} by ${t.started_by || '-'}` : '-')}
${row('Completed on', done ? when(t.completed_at) : '-')}
${row('Completed by', done ? t.completed_by || '-' : '-')}
${row(done ? 'Time taken' : 'Open for', `${time(done ? taskMs(t) : taskMs({ ...t, completed_at: now().toISOString() }))} (office hours)`)}
${row('Todoist', t.todoist_task_id ? html`<a href="https://app.todoist.com/app/task/${t.todoist_task_id}">Open in Todoist</a>` : 'Not in Todoist yet')}
</dl>`, user, { active: 'tasks', title: `Task ${taskNo(t.id)}`, back });
    }

    function machinesPage(user) {
        const groups = insights.machineGroups(readTasks(), peopleOf(user), now(), readAreas());
        const id = (category) => category.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        const link = (r) => tasksLink({ area: r.name, days: 'all' });
        const about = (g) => [g.open ? `${g.open} open` : 'No open work', g.overdue && `${g.overdue} overdue`].filter(Boolean).join(' · ');
        return view(html`<div class="head"><h1>Machines</h1></div>
${groups.length < 2 ? '' : html`<nav class="chips" aria-label="Category">${groups.map((g) => html`<a href="#${id(g.category)}">${titleCase(g.category)}${g.open ? html` <b>${g.open}</b>` : ''}</a>`)}</nav>`}
${groups.length === 0 ? html`<div class="card none">No tasks yet.</div>` : groups.map((g) => html`<section id="${id(g.category)}"><div class="title"><h2>${g.category}</h2><span class="soft small">${about(g)}</span></div>
${g.open === 0 ? '' : html`<div class="machines">${g.rows.filter((r) => r.open).map((r) => html`<a class="machine ${r.overdue ? 'late' : ''}" href="${link(r)}"><span class="name">${r.name}</span>
<b>${r.open}</b><span class="soft">open${r.overdue ? html` · <span class="bad">${r.overdue} overdue</span>` : ''}</span></a>`)}</div>`}
${g.rows.every((r) => r.open) ? '' : html`<div class="idle">${g.rows.filter((r) => !r.open).map((r) => html`<a href="${link(r)}">${r.name}</a>`)}</div>`}</section>`)}
<p class="soft small foot">Small names have no open work. Press a machine to see its tasks.</p>`, user, { active: 'machines', title: 'Machines' });
    }

    function reportsPage(user, askedPeriod) {
        const period = Object.hasOwn(insights.REPORT_PERIODS, askedPeriod) ? askedPeriod : '7';
        const d = insights.reportData(readTasks(), peopleOf(user), now(), period, readAreas());
        const COLORS = { given: '#3987e5', done: '#199e70', late: '#d95926' };
        const legend = (items) => html`<ul class="legend">${items.map(([color, name]) => html`<li><i style="background:${color}"></i>${name}</li>`)}</ul>`;
        const label = (x) => toShortDate(x.from).slice(0, 5);
        const items = d.bars.map((x) => ({ label: label(x), faded: x.sunday, values: x }));
        const weekly = insights.REPORT_PERIODS[period].size > 1;
        const both = new Html(barChart({
            title: 'Tasks given and completed',
            items,
            series: [{ key: 'given', name: 'Given', color: COLORS.given }, { key: 'done', name: 'Completed', color: COLORS.done }],
        }));
        const times = new Html(barChart({
            title: 'Tasks completed on time and late',
            stacked: true,
            items,
            series: [{ key: 'onTime', name: 'On time', color: COLORS.done }, { key: 'late', name: 'Late', color: COLORS.late }],
        }));
        const change = d.done - d.doneBefore;
        const compare = change === 0 ? 'The same as the time before' : `${Math.abs(change)} ${change > 0 ? 'more' : 'fewer'} than the time before`;
        // One line with a bar for each: the longest bar is the most tasks.
        const lines = (list, picture, href) => {
            const max = Math.max(1, ...list.map((x) => x.done));
            return html`<ul class="list">${list.map((x) => html`<li><a class="row" href="${href(x.name)}">${picture ? avatar(x.name) : ''}<div><span class="two"><span>${x.name}</span><b>${x.done}</b></span>
<span class="split" aria-hidden="true"><i class="ok" style="width:${(x.onTime / max) * 100}%"></i><i class="late" style="width:${((x.done - x.onTime) / max) * 100}%"></i></span>
<small>${x.onTimePct}% on time · average ${time(x.avgMs)}</small></div></a></li>`)}</ul>`;
        };
        const shared = { status: 'done', days: 'all' };
        const categories = d.categories.map((c) => ({ ...c, name: titleCase(c.name) }));

        return view(html`<div class="head"><h1>Reports</h1></div>
<nav class="chips" aria-label="Time">${Object.entries(insights.REPORT_PERIODS).map(([key, p]) => html`<a href="/charts?days=${key}" ${current(key === period)}>${p.name}</a>`)}</nav>
<section class="card sum"><div class="sum-top">${ring(d.onTimePct ?? 0, 'On time')}<div><span class="soft">Completed</span><b class="huge">${d.done}</b><span class="soft small">${compare}</span></div></div>
<ul class="facts"><li><b>${d.given}</b>Given</li><li><b>${d.done - d.onTime}</b>Completed late</li><li><b>${d.avgMs === null ? '-' : time(d.avgMs)}</b>Average time</li></ul></section>
<div class="charts">
<section class="card"><h2>Given and completed</h2>${legend([[COLORS.given, 'Given'], [COLORS.done, 'Completed']])}${both}</section>
<section class="card"><h2>On time and late</h2>${legend([[COLORS.done, 'On time'], [COLORS.late, 'Late']])}${times}</section></div>
<details class="filters"><summary>Show the numbers</summary><table><tr><th>${weekly ? 'Week from' : 'Day'}</th><th class="n">Given</th><th class="n">Completed</th><th class="n">On time</th><th class="n">Late</th></tr>
${d.bars.map((x) => html`<tr><td>${toShortDate(x.from)}</td><td class="n">${x.given}</td><td class="n">${x.done}</td><td class="n">${x.onTime}</td><td class="n">${x.late}</td></tr>`)}</table></details>
${d.done === 0 ? html`<div class="card none" style="margin-top:14px">Nothing completed in this time.</div>` : html`<div class="title"><h2>Team</h2></div>${lines(d.persons, true, (person) => tasksLink({ ...shared, person }))}
${categories.length > 1 ? html`<div class="title"><h2>Category</h2></div>${lines(categories, false, () => '/machines')}` : ''}
<div class="title"><h2>Most work on</h2><a href="/machines">All machines</a></div>${lines(d.machines.slice(0, SHORT_LIST), false, (area) => tasksLink({ ...shared, area }))}`}
<p class="soft small foot">${toShortDate(d.since)} to ${toShortDate(d.today)}. Number and bar: tasks completed, green on time, orange late. Times count office hours only.</p>`, user, { active: 'reports', title: 'Reports' });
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
<section class="card photo-page"><h2>If it was sent now</h2><p class="soft">This page only shows the photo. It does not send anything.</p>
<div class="photo-wrap">${new Html(photoCard(pending, at))}</div></section>`, user, { active: 'photo', title: 'Pending photo', refresh: 60, back: MORE });
    }

    // Back from a task goes to the list it was opened from, with its filter.
    function cameFrom(req) {
        const from = URL.canParse(req.headers.referer || '') ? new URL(req.headers.referer) : null;
        const ours = from?.host === req.headers.host;
        if (ours && from.pathname === '/') return { href: '/', name: 'Home' };
        return { href: ours && from.pathname === '/tasks' ? `/tasks${from.search}` : '/tasks', name: 'Tasks' };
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
        const file = req.method === 'GET' && files[url.pathname];
        if (file) {
            res.writeHead(200, { 'Content-Type': file.type, 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
            return res.end(file.body);
        }
        const send = (status, body) => {
            res.writeHead(status, {
                'Content-Type': 'text/html; charset=utf-8',
                'Cache-Control': 'no-store',
                'X-Frame-Options': 'DENY',
                'X-Content-Type-Options': 'nosniff',
                'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'none'",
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
            if (origin && !ours.includes(origin)) return send(403, plainPage('Not allowed'));
            const secure = origin?.startsWith('https:') ? '; Secure' : '';
            const form = await readForm(req);
            if (url.pathname === '/login') {
                const result = logIn(form.name || '', form.pin || '');
                if (result.error) return send(401, loginPage(result.error));
                return go('/', `wb_session=${result.token}; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}; Path=/${secure}`);
            }
            if (url.pathname === '/logout') {
                if (token) marks.endSession(token);
                return go('/', `wb_session=; HttpOnly; SameSite=Lax; Max-Age=0; Path=/${secure}`);
            }
            if (!user) return go('/');
            if (url.pathname === '/mark') {
                try {
                    marks.giveMark({ ...form, by: user }, now());
                } catch (error) {
                    return send(400, marksPage(user, form.week, error.message));
                }
                return go(`/marks?week=${encodeURIComponent(form.week)}`);
            }
        }
        if (req.method === 'GET') {
            if (url.pathname === '/dashboard') return go('/'); // the old address
            const pages = ['/', '/marks', '/more', '/history', '/pending', '/tasks', '/task', '/machines', '/charts', '/photo'];
            if (!pages.includes(url.pathname)) return send(404, plainPage('Page not found'));
            if (!user) return send(200, loginPage());
            if (url.pathname === '/') return send(200, homePage(user));
            if (url.pathname === '/more') return send(200, morePage(user));
            if (url.pathname === '/marks') return send(200, marksPage(user, url.searchParams.get('week')));
            if (url.pathname === '/tasks') return send(200, tasksPage(user, url.searchParams));
            if (url.pathname === '/machines') return send(200, machinesPage(user));
            if (url.pathname === '/charts') return send(200, reportsPage(user, url.searchParams.get('days')));
            if (url.pathname === '/photo') return send(200, photoPage(user));
            if (url.pathname === '/task') {
                const one = taskPage(user, url.searchParams.get('id'), cameFrom(req));
                return one ? send(200, one) : send(404, view('Task not found.', user));
            }
            if (url.pathname === '/pending') {
                const pending = pendingPage(user);
                return pending ? send(200, pending) : send(403, view('Only a TL can open this page.', user));
            }
            const history = historyPage(user, url.searchParams.get('person'));
            return history ? send(200, history) : send(403, view('You cannot see this person.', user));
        }
        return send(404, plainPage('Page not found'));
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
