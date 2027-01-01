'use strict';

// The PMI - MTN app: tasks, machines, reports and the weekly marks. It is a web
// page that a phone can add to the home screen. It has no JavaScript.

const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');
const { formatDuration, toIsoDate, toShortDate, taskMs, taskNo } = require('./parse');
const { buildPendingText, priorityOf, byPriority } = require('./list');
const { weekWork, weekScore, weekOf, openWeeks, addDays, MAX_MARK, PARTS, TOTAL } = require('./marks');
const { buildDashboard, RECENT_DAYS } = require('./dashboard');
const insights = require('./insights');
const { barChart } = require('./charts');
const { photoCard, R7_TITLE, PMT_TITLE, timeLabel } = require('./pending-photo');
const { pmtCounts, pmtChecksOn } = require('./pmt');
const look = require('./app-look');
const { creditTasks, teamMember, OTHER_PERSON } = require('./credit');
const { findSop } = require('./sop');
const { sendPush: realSendPush } = require('./push');
const { SERVICE_WORKER, PUSH_SCRIPT, PRINT_SCRIPT } = require('./app-scripts');
const PUSH_FILE = `/app/push-${crypto.createHash('sha256').update(PUSH_SCRIPT).digest('hex').slice(0, 10)}.js`;
const PRINT_FILE = `/app/print-${crypto.createHash('sha256').update(PRINT_SCRIPT).digest('hex').slice(0, 10)}.js`;

// The others who sent S for a task: they work on it together.
const helpersOf = (t) => { try { return JSON.parse(t.helpers || '[]'); } catch { return []; } };
const finishersOf = (t) => { try { return JSON.parse(t.finishers || '[]'); } catch { return []; } };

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

// The style is a file, so the phone keeps it and each page is small.
const STYLE_FILE = `/app/style-${crypto.createHash('sha256').update(look.STYLE).digest('hex').slice(0, 10)}.css`;
const icon = (name) => new Html(`<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${look.ICONS[name]}</svg>`);
const BRAND = html`<img src="/app/mark.png" alt="" width="34" height="34">${look.APP_NAME}`;
const current = (yes) => (yes ? new Html('aria-current="page"') : '');

// "Adaikala Raj" and "AdaikalaRaj" are both AR. MD is MD.
const initials = (name) => {
    const capitals = name.match(/\p{Lu}/gu) || [];
    return (capitals.length > 1 ? capitals.slice(0, 2).join('') : name.slice(0, 2)).toUpperCase();
};
const avatar = (name, size = '') => html`<span class="avatar ${size}" aria-hidden="true">${initials(name)}</span>`;

// A ring that is filled up to pct.
const RING = 2 * Math.PI * 42;
const ring = (pct, name, text = `${pct}%`) => html`<span class="ring"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="42"/><circle class="part" cx="50" cy="50" r="42" stroke-dasharray="${((pct / 100) * RING).toFixed(1)} ${RING.toFixed(1)}" transform="rotate(-90 50 50)"/></svg><span><b>${text}</b>${name}</span></span>`;

const roleName = (opts) => (opts.role ? `${opts.role} · sees everybody` : opts.tl ? 'Team leader' : 'Team member');

// The pages that are under "More" on a phone: key, address, name.
const extraLinks = (user, opts) => [
    ['pmt', '/pmt', 'PMT checklist'],
    ['photo', '/photo', 'Pending photo'],
    ['marks', '/marks', 'Marks'],
    ...(opts.tl || opts.role ? [['pending', '/pending', 'Pending tasks']] : []),
    ...(opts.tl || opts.role ? [['whatsapp', '/whatsapp', 'WhatsApp']] : []),
    ...(opts.tl || opts.role ? [['sops', '/sops', 'SOPs']] : []),
    ...(user && !opts.role ? [['history', `/history?person=${encodeURIComponent(user)}`, 'My history']] : []),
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
<link rel="stylesheet" href="${STYLE_FILE}"></head><body>`;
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
// "45 min", "1 hr", "2 hrs 30 min"
const time = (ms) => {
    const minutes = Math.max(0, Math.floor(ms / 60000));
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (h === 0) return `${m} min`;
    return `${h} hr${h === 1 ? '' : 's'}${m ? ` ${m} min` : ''}`;
};
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
// "Mon 28.12.26": the day name before the date.
const dayDate = (iso) => `${DAY_NAMES[new Date(`${iso}T00:00:00Z`).getUTCDay()]} ${toShortDate(iso)}`;
const weekName = (week) => `${dayDate(week)} to ${dayDate(addDays(week, 6))}`;

const WORK_DAYS = 14; // the work list on the history page

// The bot's log lines for one message, in words for the WhatsApp page:
// [pattern, words, kind]. kind: action (S or C used), bad (needs a look) or none.
const SAYINGS = [
    [/not a reply to a known task(?: \(it answers: "([\s\S]*)"\))?/, (x) => `S or C, but the task is not known${!x[1] ? '' : /^\((ptt|audio)\)$/.test(x[1]) ? ' (it answers a voice message)' : ` (it answers: "${x[1]}")`}. Send ID + s, for example 07s`, 'bad'],
    [/^\[ID\] (\d+) started by/, (x) => `Task ${x[1]} started`, 'action'],
    [/^\[ID\] (\d+) done by/, (x) => `Task ${x[1]} completed`, 'action'],
    [/^\[ID\] (\d+) is not completed/, (x) => `C for ${x[1]} without S. First S, then C`, 'bad'],
    [/^\[ID\] (\d+) is already (\w+)/, (x) => `Task ${x[1]} was already ${x[2]}`, 'none'],
    [/^\[ID\] (\d+) was already started/, (x) => `Task ${x[1]} was already started`, 'none'],
    [/answers a message with the text of task (\d+)/, (x) => `Found task ${x[1]} by its text`, 'action'],
    [/to a voice message with no task found in it/, () => 'S on a voice message with no task found: it is made a task', 'action'],
    [/"s" from .* is kept/, () => 'S is kept: the voice message is not read yet', 'action'],
    [/"c" from .* is kept/, () => 'C is kept: the voice message is not read yet', 'action'],
    [/to a voice message without "s"/, () => 'C without S on a voice message. First S, then C', 'bad'],
    [/is for which task\? Send the ID with it\. Tasks: (.*)/, (x) => `Which task? Send the ID with it (${x[1]})`, 'bad'],
    [/Which task is done/, () => 'Which task is done? Reply with the number', 'bad'],
    [/Not a task, ignored/, () => 'Not a work message, so no task', 'none'],
    [/Not a completion, ignored/, () => 'A reply, no task', 'none'],
    [/Tagged number (\S+) is not in config/, (x) => `Tagged ${x[1]} is not in the team list`, 'bad'],
    [/Ignored a list from/, () => 'A list from a number that is not in the team', 'bad'],
    [/no task text/, () => 'A name is tagged, but there is no work in it', 'bad'],
];
const RANK = { bad: 4, wait: 3, made: 2, action: 2, none: 0 };
const VOICE_SAYS = {
    new: ['wait', (v) => `Waiting for Gemini to read it${v.tries ? ` (tried ${v.tries} times)` : ''}`],
    waiting: ['wait', () => 'Read, but no name in it: reply to it with @name'],
    other: ['none', () => 'Read: no work in it, so no task'],
    failed: ['bad', () => 'Gemini could not read it. Type the work as text'],
    done: ['none', () => 'Read, no task'],
};

// { kind, text, said, refs }: kind made, action, wait, bad or none. said: the
// message (a voice message: its words). refs: task IDs that an S or C was for.
function messageResult(m, voice, made) {
    let said = m.body || '';
    if (m.kind === 'voice') {
        try {
            said = JSON.parse(voice?.answer || '{}').transcript || '';
        } catch {
            said = '';
        }
        said = said || '(not read yet)';
    }
    if (said.length > 300) said = `${said.slice(0, 300)}…`;
    const lines = (() => {
        try {
            return JSON.parse(m.notes || '[]');
        } catch {
            return [];
        }
    })().filter((line) => !/^\[Todoist\]/.test(line));
    const found = lines.map((line) => {
        for (const [pattern, words, kind] of SAYINGS) {
            const x = pattern.exec(line);
            if (x) return { kind, text: words(x), ref: /^Task (\d+)|for (\d+) |task (\d+) by/.exec(words(x)) };
        }
        return { kind: 'none', text: line.replace(/^\[[^\]]*\]\s*/, '').slice(0, 160) };
    });
    const refs = found.map((f) => f.ref && Number(f.ref[1] || f.ref[2] || f.ref[3])).filter(Boolean);
    if (made.length) return { kind: 'made', said, refs, text: made.length === 1 ? 'Task made:' : `${made.length} tasks made:` };
    if (m.kind === 'voice' && VOICE_SAYS[voice?.status] && !found.some((f) => f.kind === 'action')) {
        const [kind, words] = VOICE_SAYS[voice.status];
        return { kind, said, refs, text: words(voice) };
    }
    if (found.length === 0) return { kind: 'none', said, refs, text: m.kind === 'voice' ? 'Voice message' : 'No task (talk, a photo or a reply)' };
    const worst = Math.max(...found.map((f) => RANK[f.kind]));
    const kind = found.find((f) => RANK[f.kind] === worst).kind;
    return { kind, said, refs, text: [...new Set(found.filter((f) => f.kind === kind).map((f) => f.text))].join(' · ') };
}
const days = (n) => `${n} day${n === 1 ? '' : 's'}`;

const workView = (work) => html`<ul class="facts">
<li><b>${work.given}</b>New</li><li><b>${work.done}</b>Completed</li><li><b>${work.onTime}</b>On time</li>
<li><b>${work.open}</b>Pending</li><li><b>${work.overdue}</b>Overdue</li>
<li><b>${work.avgMs === null ? '-' : time(work.avgMs)}</b>Average</li><li><b class="${work.rework.length ? 'bad' : ''}">${work.rework.length}</b>Rework</li></ul>
${work.rework.length === 0 ? '' : html`<details class="inner"><summary>Rework: the same problem came back (${work.rework.length})</summary><ul class="plain">${work.rework.map((r) => html`<li><a href="/task?id=${r.id}">${r.no}</a> ${r.text}
<small>Done before in ${r.of} · came back ${toShortDate(r.date)}</small></li>`)}</ul></details>`}
${work.list.length === 0 ? '' : html`<details class="inner"><summary>Tasks of this week (${work.list.length})</summary><ul class="plain">${work.list.map((t) => html`<li>${t.text}
<small>Target ${toShortDate(t.dueDate)} · <span class="${t.late ? 'bad' : ''}">${t.done ? (t.late ? 'Completed late' : 'Completed') : t.late ? 'Overdue' : 'Pending'}</span>${t.done ? ` · ${time(t.ms)}` : ''}</small></li>`)}</ul></details>`}`;

const workLine = (work) => [`${work.done} completed`, work.open && `${work.open} pending`, work.overdue && `${work.overdue} overdue`, work.rework.length && `${work.rework.length} rework`]
    .filter(Boolean).map((part) => part.replace(/ /g, '\u00a0')).join(' · '); // a line breaks only between the parts

// A mark with its reason, in full and as a small box.
const markView = (title, row) => html`<div class="given"><span class="score ${row ? '' : 'empty'}">${row ? row.mark : '-'}</span><div>${title}<small>${row ? html`<span>${row.mark} / ${MAX_MARK}</span>${row.remark ? html` · ${row.remark}` : ''}` : 'Not given yet'}</small></div></div>`;
const markBox = (kind, row) => html`<span class="mini-mark ${row ? '' : 'empty'}"><small>${kind}</small>${row ? row.mark : '-'}</span>`;

const markForm = (person, week, old, title) => html`<form class="mark" method="post" action="/mark">
<input type="hidden" name="person" value="${person}"><input type="hidden" name="week" value="${week}">
<fieldset><legend>${title}</legend><div class="numbers">${Array.from({ length: MAX_MARK }, (_, i) => i + 1).map((n) => html`<label><input type="radio" name="mark" value="${n}" required ${old?.mark === n ? 'checked' : ''}><span>${n}</span></label>`)}</div></fieldset>
<label>Reason<input name="remark" maxlength="500" value="${old?.remark}" placeholder="Why this mark?"></label>
<button>${old ? 'Change the mark' : 'Save the mark'}</button></form>`;

// The mark of the week out of 100, part by part. own: the person sees their
// own mark: the auto parts as they came and their own marks (the TL marks are private).
const HOW = { auto: 'auto', tl: 'TL', self: 'TM + TL' };
const scoreView = (score, own = false) => {
    const parts = own
        ? score.parts.filter((part) => part.how !== 'tl').map((part) => (part.auto ? { ...part, value: part.autoValue, why: part.autoWhy }
            : { ...part, value: part.tm, why: part.tm === null ? 'Give your mark below' : 'Your mark. Your TL gives the final mark.' }))
        : score.parts;
    // Once the TL gave every part, the person sees the final total (not the TL part by part).
    const final = own && score.complete;
    const total = own && !final ? Math.round(parts.reduce((sum, part) => sum + (part.value || 0), 0) * 10) / 10 : score.total;
    const max = own && !final ? parts.reduce((sum, part) => sum + part.max, 0) : TOTAL;
    const note = final ? 'Final mark from your TL. Below: your tasks and your own marks.'
        : own ? (score.parts.some((part) => part.key === 'punctuality' && part.auto) ? 'From your tasks, the HRMS and your own marks. Your TL gives the final marks.' : 'From your tasks and your own marks. Punctuality and the final marks are given by your TL.') : score.complete ? '' : 'TL has not given every part yet';
    return html`<div class="score-card"><div class="score-total"><b>${total}</b><span>/ ${max}${note ? html`<small>${note}</small>` : ''}</span></div>
<ul class="parts">${parts.map((part) => html`<li><span class="pname">${part.name}<i>${HOW[part.how]}</i></span><span class="pbar"><i style="width:${part.value === null ? 0 : Math.round((part.value / part.max) * 100)}%"></i></span><b>${part.value === null ? '-' : part.value}<small>/${part.max}</small></b><small class="pwhy">${part.why}</small></li>`)}</ul>
${score.remark && !own ? html`<p class="soft small" style="margin:8px 0 0">TL: ${score.remark}</p>` : ''}</div>`;
};
const scoreBox = (score) => html`<span class="mini-mark ${score.complete ? '' : 'empty'}"><small>/${TOTAL}</small>${score.total}</span>`;
// The TL form: an auto part is ticked "correct" or changed; the rest are given.
const scoreForm = (person, week, score) => html`<form class="mark" method="post" action="/score">
<input type="hidden" name="person" value="${person}"><input type="hidden" name="week" value="${week}">
<fieldset><legend>Your marks for ${person}</legend><div class="tl-parts">${score.parts.map((part) => (part.auto
        ? html`<div class="auto-part"><label class="ok-tick"><input type="checkbox" name="ok_${part.key}" ${part.tl === null || part.ok ? 'checked' : ''}><span>${part.name}: auto <b>${part.autoValue}</b>/${part.max} is correct</span></label><label><span>or change to <small>(0 to ${part.max})</small></span><input type="number" name="${part.key}" min="0" max="${part.max}" step="0.5" inputmode="decimal" value="${part.tl !== null && !part.ok ? part.tl : ''}"></label></div>`
        : html`<label><span>${part.name} <small>(0 to ${part.max})${part.how === 'self' ? ` · the TM gave ${part.tm ?? '-'}` : ' · no HRMS days for this person'}</small></span><input type="number" name="${part.key}" min="0" max="${part.max}" step="0.5" inputmode="decimal" required value="${part.tl ?? (part.how === 'self' ? part.tm : null) ?? ''}"></label>`))}</div></fieldset>
<label>Reason<input name="remark" maxlength="500" value="${score.remark}" placeholder="Why these marks?"></label>
<button>${score.complete ? 'Change the marks' : 'Save the marks'}</button></form>`;
// The TM form: Ownership and Team work about themself, until the TL gives them.
const selfForm = (week, score) => {
    const parts = score.parts.filter((part) => part.how === 'self');
    if (parts.some((part) => part.tl !== null)) return html`<p class="soft small" style="margin:12px 0 0">Your TL gave the final marks for this week.</p>`;
    return html`<form class="mark" method="post" action="/self"><input type="hidden" name="week" value="${week}">
<fieldset><legend>My marks about myself</legend><div class="tl-parts">${parts.map((part) => html`<label><span>${part.name} <small>(0 to ${part.max})</small></span><input type="number" name="${part.key}" min="0" max="${part.max}" step="0.5" inputmode="decimal" required value="${part.tm ?? ''}"></label>`)}</div></fieldset>
<p class="soft small">Your TL sees them and gives the final marks.</p><button>${parts.some((part) => part.tm !== null) ? 'Change my marks' : 'Save my marks'}</button></form>`;
};

// readTasks() gives all rows of the bot's task table (a completed task then counts
// for the person who finished it, see credit.js), readAreas() the machines with
// their Todoist section.
// photo: { groupId, groupIds, times } of the pending work photo, or null.
function createMarksServer({ team, marks, readTasks: readRows, readAreas = () => [], readPmt = () => null, readMessages = () => ({ messages: [], voices: [] }), photo = null, now = () => new Date(), completeTask = async () => ({ error: 'The bot cannot complete tasks now.' }), pushKeys = null, sendPush = realSendPush, attendance = () => null }) {
    const files = {
        ...look.publicFiles(),
        [STYLE_FILE]: { type: 'text/css; charset=utf-8', body: look.STYLE, keep: true },
        [PUSH_FILE]: { type: 'text/javascript; charset=utf-8', body: PUSH_SCRIPT, keep: true },
        [PRINT_FILE]: { type: 'text/javascript; charset=utf-8', body: PRINT_SCRIPT, keep: true },
        '/sw.js': { type: 'text/javascript; charset=utf-8', body: SERVICE_WORKER },
    };
    for (const file of Object.values(files)) {
        if (/css|manifest/.test(file.type)) file.gzip = zlib.gzipSync(file.body);
    }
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
    const readTasks = () => creditTasks(readRows(), workers());
    // Tasks finished by somebody outside the team are shown to those who see every worker.
    const peopleOf = (user) => {
        const people = seesAll(user) ? workers() : [...membersOf(user), user];
        return workers().every((person) => people.includes(person)) ? [...people, OTHER_PERSON] : people;
    };

    // A task completed in the app with every SOP step ticked.
    const sopDone = (id) => {
        const ticks = marks.ticksOf(id);
        const sop = ticks.sopId && marks.sop(ticks.sopId);
        return Boolean(sop) && ticks.steps.size >= sop.steps.length;
    };
    // attendance(person, week): the HRMS days of that week (Punctuality), or null.
    const scoreOf = (person, week, work) => weekScore(work, marks.partsOf(person)[week], sopDone, attendance(person, week));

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

    // show: the person whose card is open (after saving, or after a mistake).
    function marksPage(user, askedWeek, { show, saved, error } = {}) {
        const weeks = openWeeks(now());
        const week = weeks.includes(askedWeek) ? askedWeek : weeks[0];
        const tasks = readTasks();
        const tl = team.get(user).tl;
        const members = seesAll(user) ? workers() : membersOf(user);
        const withTl = members.filter((person) => team.get(person).tl);
        const given = withTl.filter((person) => scoreOf(person, week, weekWork(tasks, person, week, now())).complete).length;
        const older = (person) => html`<a class="older" href="/history?person=${encodeURIComponent(person)}">Older weeks${icon('go')}</a>`;

        return view(html`<div class="head"><h1>Marks</h1></div>
<nav class="chips" aria-label="Week">${weeks.map((w, i) => html`<a href="/marks?week=${w}" ${current(w === week)}>${i ? 'Last week' : 'This week'}</a>`)}</nav>
${error ? html`<p class="note wrong" role="alert">${error}</p>` : ''}${saved ? html`<p class="note" role="status">${icon('ok')}The marks are saved.</p>` : ''}
${withTl.length === 0 ? '' : html`<section class="card sum"><div class="sum-top">${ring(Math.round((given / withTl.length) * 100), 'TL marks', `${given}/${withTl.length}`)}<div><span class="soft small">${weekName(week)}</span><h2 class="say">${given === withTl.length ? 'All marks are given' : `${withTl.length - given} still to give`}</h2>
<span class="soft small">Out of ${TOTAL}. Duration, SOP, Rework and Communication come from the tasks: the TL ticks "correct" or changes them. Ownership and Team work: the TM gives a mark, the TL gives the final one. Punctuality: from the HRMS (1 less for each late day, 3 for each absent day), the TL ticks it; without HRMS days the TL gives it.</span></div></div></section>`}
${tl ? html`<section><div class="title"><h2>My work</h2><span class="soft small">${weekName(week)}</span></div><div class="card">${(() => {
    const work = weekWork(tasks, user, week, now());
    const score = scoreOf(user, week, work);
    return html`${scoreView(score, true)}${selfForm(week, score)}${workView(work)}`;
})()}${older(user)}</div></section>` : ''}
${members.length === 0 ? '' : html`<div class="title"><h2>Team</h2></div>${members.map((person) => {
    const work = weekWork(tasks, person, week, now());
    const score = scoreOf(person, week, work);
    const hasTl = Boolean(team.get(person).tl);
    return html`<details class="list person" ${person === show ? 'open' : ''}><summary class="row">${avatar(person)}<div>${person}<small>${workLine(work)}</small></div>${hasTl ? scoreBox(score) : ''}</summary>
<div class="inside">${scoreView(score)}${workView(work)}${hasTl ? (team.get(person).tl === user ? scoreForm(person, week, score) : '') : html`<p class="soft small" style="margin:14px 0 0">This person has no TL, so the TL part is not given.</p>`}${older(person)}</div></details>`;
})}`}
${!tl && members.length === 0 ? html`<div class="card none">You have no TL and no team members in team.json.</div>` : ''}`, user, { active: 'marks', title: 'Marks', back: MORE });
    }

    // One task as a card. It is used on Home and on Tasks.
    // P1, P2 or P3 of Todoist, while the task is open.
    const prio = (t) => (priorityOf(t) ? html`<span class="pill first">P${priorityOf(t)}</span>` : '');
    // Work from the PMT group: its own colour and icon.
    const pmtPill = (t) => (t.pmt ? html`<span class="pill pmt">${icon('pmt')}PMT</span>` : '');

    const memberOf = (name) => teamMember(name, workers());
    // "08:58" today, else "20.12 08:58".
    // Today: "9:00 AM"; another day: "16.12 9:00 AM".
    const clock = (iso) => { const d = new Date(iso); return toIsoDate(d) === toIsoDate(now()) ? timeLabel(d) : `${toShortDate(toIsoDate(d)).slice(0, 5)} ${timeLabel(d)}`; };

    function taskCard(t) {
        const today = toIsoDate(now());
        const state = insights.stateOf(t, today);
        const done = state.startsWith('done');
        const label = done ? null
            : state === 'overdue' ? `Overdue ${days(insights.daysBetween(t.due_date, today))}`
            : t.due_date === today ? 'Today'
            : t.due_date === addDays(today, 1) ? 'Tomorrow' : null;
        const last = done ? `Took ${time(taskMs(t))}` : t.started_at ? `${clock(t.started_at)} by ${initials(memberOf(t.started_by) || t.started_by || '-')}` : `Target ${toShortDate(t.due_date)}`;
        const noStart = !done && !t.started_at && t.early_c_by;
        return html`<a class="task${t.pmt ? ' pmt' : ''}" href="/task?id=${t.id}"><span class="t1"><span>${taskNo(t)}${t.area ? ` · ${insights.machineName(t.area)}` : ''}</span><span class="pills">${pmtPill(t)}${t.rework_of || t.cameBack ? html`<span class="pill rework">Rework</span>` : ''}${prio(t)}${!done && t.started_at ? html`<span class="pill started">Started</span>` : ''}${pill(state, label)}</span></span>
<span class="t2">${t.task_text}</span><span class="t3"><span class="who">${avatar(t.assignee, 'mini')}${[t.assignee, ...(t.with || [])].join(', ')}</span>${noStart ? html`<span class="bad">C without S</span>` : html`<span>${last}</span>`}</span></a>`;
    }

    function homePage(user) {
        const people = peopleOf(user);
        const at = now();
        const all = readTasks();
        const d = buildDashboard(all, people, at);
        const working = all.filter((x) => x.status === 'pending' && x.started_at && people.includes(x.assignee))
            .sort((a, b) => b.started_at.localeCompare(a.started_at));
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
        const teamRows = d.rows.filter((r) => ![user, OTHER_PERSON].includes(r.person) || r.open + r.doneWeek > 0);

        // Notifications not on for this phone: the button is on top. The script
        // hides it when this phone already has them.
        const notify = pushKeys ? html`<section class="card notify" id="notify" data-hide-when-on="1"><b>Turn on notifications</b><p class="soft small" id="push-note">When you send S for a task, your phone shows it, and its SOP opens.</p><button id="push" data-key="${pushKeys.publicKey}">Turn on notifications</button><script src="${PUSH_FILE}" defer></script></section>` : '';
        return view(html`<div class="head"><p class="soft" style="margin:0 0 2px">Good ${part}</p><h1>${user}</h1></div>
${notify}
<a class="hero" href="${openLink}"><span class="hero-in"><span>Pending tasks<b>${t.open}</b></span>${t.onTimePct === null ? '' : ring(t.onTimePct, 'On time')}</span><small>${under}${icon('go')}</small></a>
<div class="tiles">${tile(overdueLink, t.overdue, 'Overdue', t.overdue ? 'alert' : '')}${tile(t.dueToday ? '#today' : openLink, t.dueToday, 'Target today')}
${tile(t.doneToday ? '#completed' : doneLink, t.doneToday, 'Completed today', t.doneToday ? 'ok' : '')}${tile('/charts', t.doneWeek, 'Completed this week')}</div>
${t.open + t.doneToday === 0 ? html`<div class="card none" style="margin-top:14px">${icon('ok')}All work is completed.</div>` : ''}
${section('first', 'Finish first', d.first, openLink)}
${section('working', 'Working now', working, tasksLink({ status: 'open', days: 'all' }))}
${section('today', 'Target today', d.dueToday, openLink)}
${section('overdue', 'Overdue', d.overdue, overdueLink)}
${section('completed', 'Completed today', d.doneToday, doneLink)}
${people.length < 2 ? '' : html`<section><div class="title"><h2>Team</h2></div><ul class="list">${teamRows.map((r) => html`<li><a class="row" href="${tasksLink({ person: r.person, days: 'all' })}">${avatar(r.person)}
<div>${r.person}<small>${r.open} pending · ${r.doneWeek} completed this week</small></div>${r.overdue ? html`<span class="pill overdue">${r.overdue} overdue</span>` : ''}${icon('go')}</a></li>`)}</ul></section>`}`, user, { active: 'home', title: 'Home', refresh: 60 });
    }

    function morePage(user) {
        const opts = rights(user);
        const at = now();
        const week = openWeeks(at)[0];
        const tasks = readTasks();
        const people = seesAll(user) ? workers() : membersOf(user);
        const withTl = people.filter((person) => team.get(person).tl);
        const given = withTl.filter((person) => scoreOf(person, week, weekWork(tasks, person, week, at)).complete).length;
        const mine = marks.partsOf(user);
        const myScore = scoreOf(user, week, weekWork(tasks, user, week, at));
        const pending = pendingOf(user, tasks).length;
        const own = buildDashboard(tasks, peopleOf(user), at).totals;
        const about = {
            photo: photo ? `Next: ${nextPhotoText(at)}` : 'The photo is off',
            marks: withTl.length ? `${given} of ${withTl.length} TL marks given this week`
                : team.get(user).tl ? `From my tasks this week: ${Math.round(myScore.parts.filter((x) => x.auto).reduce((sum, x) => sum + x.autoValue, 0) * 10) / 10} / ${PARTS.filter((x) => x.auto).reduce((sum, x) => sum + x.max, 0)}` : `Weekly marks out of ${TOTAL}`,
            pmt: (() => { const c = pmtCounts((readPmt()?.projects || []).flatMap((p) => p.machines.flatMap((m) => m.items)), toIsoDate(at)); return c.all ? `${c.overdue} overdue of ${c.all} checks` : 'Planned maintenance checks'; })(),
            pending: 'Share the list on WhatsApp',
            whatsapp: 'Each group message and what the bot did',
            sops: `${marks.sops().length} SOPs: the steps for each kind of work`,
            history: Object.keys(mine).length ? `Weeks with marks: ${Object.keys(mine).length}` : 'No marks yet',
        };
        const badge = { pending: pending ? html`<span class="badge">${pending}</span>` : '' };
        const links = extraLinks(user, opts);
        const group = (title, keys) => {
            const shown = links.filter(([key]) => keys.includes(key));
            return shown.length === 0 ? '' : html`<div class="title"><h2>${title}</h2></div><ul class="list">${shown.map(([key, href, name]) => html`<li><a class="row" href="${href}"><span class="sign ${key}">${icon(key)}</span><div>${name}<small>${about[key]}</small></div>${badge[key] || ''}${icon('go')}</a></li>`)}</ul>`;
        };
        return view(html`<div class="head"><h1>More</h1></div>
<section class="hero profile"><span class="who-am-i">${avatar(user, 'big')}<span><strong>${user}</strong>${roleName(opts)}</span></span>
<ul><li><b>${own.open}</b>Pending</li><li><b>${own.overdue}</b>Overdue</li><li><b>${own.doneWeek}</b>Completed this week</li></ul></section>
${group('Work', ['pmt', 'sops', 'whatsapp', 'pending', 'photo'])}${group('Performance', ['marks', 'history'])}
<div class="install"><div class="title"><h2>App</h2></div>${pushKeys ? html`<section class="card notify" id="notify"><b>Notifications</b><p class="soft small" id="push-note">${marks.hasPush(user) ? 'Notifications are on for a phone of yours. Press the button on a new phone.' : 'Turn on notifications on your phone: when you send S for a task, its SOP opens.'}</p><button id="push" data-key="${pushKeys.publicKey}">Turn on notifications</button><script src="${PUSH_FILE}" defer></script></section>` : ''}<div class="list"><details><summary class="row"><span class="sign phone">${icon('phone')}</span><div>Put the app on my phone<small>iPhone and Android</small></div></summary>
<div class="inside"><h3>iPhone</h3><ol class="steps"><li>Open this page in <b>Safari</b></li><li>Press <b>Share</b></li><li>Press <b>Add to Home Screen</b></li></ol>
<h3>Android</h3><ol class="steps"><li>Open this page in <b>Chrome</b></li><li>Press the <b>three dots</b></li><li>Press <b>Install app</b> or <b>Add to Home screen</b></li></ol>
<p class="soft small" style="margin:12px 0 0">Then open ${look.APP_NAME} from the new icon and log in once.</p></div></details></div></div>
<form class="list" method="post" action="/logout" style="margin-top:24px"><button class="row out">${icon('out')}Log out</button></form>
<p class="sign-off"><img src="/app/mark.png" alt="" width="40" height="40"><b>${look.APP_NAME}</b>Maintenance work</p>`, user, { active: 'more', title: 'More' });
    }

    // The bot never sends messages. This page only prepares the text, and the TL
    // sends it from their own WhatsApp.
    const pendingOf = (user, tasks) => {
        const members = seesAll(user) ? peopleOf(user) : membersOf(user);
        const today = toIsoDate(now());
        return tasks.filter((t) => t.status === 'pending' && t.due_date <= today && members.includes(t.assignee)).sort(byPriority);
    };

    function pendingPage(user) {
        if (!seesAll(user) && membersOf(user).length === 0) return null;
        const today = toIsoDate(now());
        const pending = pendingOf(user, readTasks());
        const opts = { active: 'pending', title: 'Pending tasks', back: MORE };
        if (pending.length === 0) {
            return view(html`<div class="head"><h1>Pending tasks</h1></div><div class="card none">${icon('ok')}Nothing is pending. All tasks with a target up to today are completed.</div>`, user, opts);
        }
        const text = buildPendingText(pending, today);
        const overdue = pending.filter((t) => t.due_date < today).length;
        const people = [...new Set(pending.map((t) => t.assignee))].sort((a, b) => a.localeCompare(b));
        return view(html`<div class="head"><h1>Pending tasks</h1></div>
<section class="card"><div class="count"><b class="huge">${pending.length}</b><span>pending<small>${overdue} overdue · ${pending.length - overdue} for today</small></span></div>
<a class="button share" href="https://wa.me/?text=${encodeURIComponent(text)}">${icon('share')}Share on WhatsApp</a>
<p class="soft small" style="margin:10px 0 0">WhatsApp opens with the list. Choose the group and send it yourself.</p>
<details class="inner"><summary>See or copy the message</summary><textarea readonly aria-label="The message">${text}</textarea></details></section>
${people.map((person) => {
    const list = pending.filter((t) => t.assignee === person).sort((a, b) => byPriority(a, b) || a.due_date.localeCompare(b.due_date));
    return html`<section><div class="title"><h2>${person}</h2><span class="soft small">${list.length} pending</span></div><div class="tasks">${list.map(taskCard)}</div></section>`;
})}`, user, opts);
    }

    // A team member sees only their own marks. The TL, the MD and the Admin see both.
    // fromDay: opened from the Reports page of that day (and fromPeriod); back goes there.
    function historyPage(user, person, fromDay, fromPeriod = 'day') {
        const isTl = team.get(person)?.tl === user || (seesAll(user) && team.has(person));
        if (!isTl && person !== user) return null;
        const weeks = marks.partsOf(person);
        const old = marks.marksOf(person); // marks from 1 to 10, before the 6 parts
        const tasks = readTasks();
        const kinds = isTl ? ['TM', 'TL'] : ['TM'];
        const shown = Object.keys(weeks).sort().reverse();
        const scores = shown.map((w) => weekScore(weekWork(tasks, person, w, now()), weeks[w], sopDone, attendance(person, w)));
        const average = scores.length ? scores.reduce((sum, x) => sum + x.total, 0) / scores.length : null;
        const oldWeeks = Object.keys(old).filter((w) => !weeks[w] && kinds.some((k) => old[w][k])).sort().reverse();
        const title = person === user ? 'My history' : person;
        const since = addDays(toIsoDate(now()), -WORK_DAYS + 1);
        // One line for each task: completed (with the time it took), else started.
        const work = tasks.map((t) => (t.status === 'completed' && t.completed_at && (t.assignee === person || (t.with || []).includes(person)) ? { at: t.completed_at, t, kind: 'Completed' }
            : t.started_at && memberOf(t.started_by) === person ? { at: t.started_at, t, kind: 'Started' } : null))
            .filter((e) => e && toIsoDate(new Date(e.at)) >= since).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 40);
        const workList = html`<div class="title"><h2>${person === user ? 'My work' : 'Work'}</h2><span class="soft small">last ${WORK_DAYS} days</span></div>
${work.length === 0 ? html`<div class="card none">No work started or completed in the last ${WORK_DAYS} days. Send ID + s (01s) when the work starts.</div>`
    : html`<ul class="list work">${work.map((e) => html`<li><a class="row" href="/task?id=${e.t.id}"><span class="sign ${e.kind.toLowerCase()}">${icon(e.kind === 'Started' ? 'history' : 'ok')}</span><div><span class="what">${taskNo(e.t)} · ${e.t.task_text}</span><small><b>${e.kind}</b> ${when(e.at)}${e.kind === 'Completed' ? ` · took ${time(taskMs(e.t))}` : ''}${e.t.area ? ` · ${insights.machineName(e.t.area)}` : ''}</small></div>${icon('go')}</a></li>`)}</ul>`}`;
        // The person at a glance: now, and the last RECENT_DAYS days.
        const row = buildDashboard(tasks, [person], now()).rows[0];
        const recentFrom = addDays(toIsoDate(now()), -RECENT_DAYS + 1);
        const recentDone = tasks.filter((t) => t.status === 'completed' && t.completed_at && toIsoDate(new Date(t.completed_at)) >= recentFrom
            && (t.assignee === person || (t.with || []).includes(person)));
        const reworks = recentDone.filter((t) => t.cameBack).length;
        const together = recentDone.filter((t) => t.assignee !== person || (t.with || []).length > 0).length;
        const open = tasks.filter((t) => t.status === 'pending' && t.assignee === person)
            .sort((a, b) => a.due_date.localeCompare(b.due_date) || a.assigned_at.localeCompare(b.assigned_at));
        const glance = html`<section class="card sum"><div class="sum-top">${ring(row.onTimePct ?? 0, 'On time')}<div><span class="soft">Completed, last ${RECENT_DAYS} days</span><b class="huge">${recentDone.length}</b><span class="soft small">${row.doneWeek} this week · ${row.doneToday} today</span></div></div>
<ul class="facts"><li><b>${row.avgMs === null ? '-' : time(row.avgMs)}</b>Average time</li><li><b>${row.open}</b>Pending now</li><li><b>${row.overdue}</b>Overdue</li><li><b>${reworks}</b>Rework</li><li><b>${together}</b>Done with others</li></ul></section>`;
        const openList = open.length ? html`<div class="title"><h2>Pending now (${open.length})</h2></div><div class="tasks">${open.map(taskCard)}</div>` : '';
        return view(html`<div class="head"><h1>${title}</h1></div>
${glance}${openList}
${workList}
${shown.length === 0 ? html`<div class="card none">${icon('marks')}No marks yet. They are shown here week by week.</div>` : html`<section class="card sum rings">${isTl ? html`${ring(Math.round(average), 'Average', average.toFixed(1))}<div><b>Average mark</b><span class="soft small">of ${shown.length} week${shown.length === 1 ? '' : 's'}, out of ${TOTAL}</span></div>` : html`<div><b>Week by week</b><span class="soft small">The part from your tasks. Your TL gives the rest.</span></div>`}</section>
<div class="title"><h2>Week by week</h2></div>${shown.map((w, i) => html`<section class="card week"><div class="week-name">${weekName(w)}<small>${workLine(weekWork(tasks, person, w, now()))}</small></div>${scoreView(scores[i], !isTl)}</section>`)}`}
${oldWeeks.length === 0 ? '' : html`<div class="title"><h2>Older marks (1 to ${MAX_MARK})</h2></div>${oldWeeks.map((w) => html`<section class="card week"><div class="week-name">${weekName(w)}</div>
${kinds.map((k) => markView(k === 'TL' ? 'TL mark' : person === user ? 'My mark' : 'Own mark (TM)', old[w][k]))}</section>`)}`}`, user, {
            active: fromDay ? 'reports' : person === user ? 'history' : 'marks',
            title,
            back: fromDay ? { href: whoLink(fromPeriod, fromDay, ''), name: 'Reports' } : person === user ? MORE : { href: '/marks', name: 'Marks' },
        });
    }

    const pill = (state, label) => html`<span class="pill ${state.replace(' ', '-')}">${label || state.replace('done', 'completed').replace(/^open$/, 'pending').replace(/^./, (c) => c.toUpperCase())}</span>`;
    const when = (iso) => {
        if (!iso) return '-';
        const d = new Date(iso);
        return `${toShortDate(toIsoDate(d))} ${timeLabel(d)}`; // 01.01.27 8:56 AM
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
<nav class="chips" aria-label="Status">${chip('all', 'All')}${chip('open', 'Pending')}${chip('overdue', 'Overdue')}${chip('done', 'Completed')}${chip('rework', 'Rework')}</nav>
<details class="filters"><summary>${used.length ? `Filter: ${used.join(', ')}` : 'Filter'}</summary><div class="fields">
<label>Person<select name="person">${opt('', 'Everybody', f.person)}${people.map((p) => opt(p, p, f.person))}</select></label>
<label>Machine<select name="area">${opt('', 'All machines', f.area)}${areas.map((a) => opt(a, a, f.area))}</select></label>
<label>Given<select name="days">${insights.PERIODS.map((p) => opt(p, periodName[p], f.days))}</select></label>
<button>Show</button></div></details></form>
<div class="title"><h2>${total} task${total === 1 ? '' : 's'}</h2>${total > rows.length ? html`<span class="soft">first ${rows.length} shown</span>` : ''}</div>
${rows.length === 0 ? html`<div class="card none">No task matches.</div>` : html`<div class="tasks">${rows.map(taskCard)}</div>`}`, user, { active: 'tasks', title: 'Tasks' });
    }

    function taskPage(user, id, back) {
        const t = readTasks().find((x) => String(x.id) === String(id) && x.status !== 'cancelled'
            && (peopleOf(user).includes(x.assignee) || peopleOf(user).includes(memberOf(x.started_by))));
        if (!t) return null;
        const state = insights.stateOf(t, toIsoDate(now()));
        const done = state.startsWith('done');
        const row = (name, value) => html`<div><dt>${name}</dt><dd>${value}</dd></div>`;
        const all = readTasks().filter((x) => x.status !== 'cancelled');
        const old = t.rework_from && all.find((x) => Number(x.id) === Number(t.rework_from));
        const link = (x) => html`<a href="/task?id=${x.id}">${taskNo(x)}</a>`;
        // Who did the work: the credited people, or the WhatsApp name of somebody outside the team.
        const doers = (x) => (x.assignee === OTHER_PERSON ? [x.completed_by || OTHER_PERSON] : [x.assignee, ...(x.with || [])]).join(', ');
        // One line: who did the work before (red), and who has it now.
        const reworkLine = (before, after) => html`<span class="rework-line">${link(before)} done by <b class="before">${doers(before)}</b>${before.completed_at ? ` (${when(before.completed_at)})` : ''} → ${link(after)} ${after.status === 'completed' ? html`done by <b class="${after.cameBack ? 'before' : 'now done'}">${doers(after)}</b> (${when(after.completed_at)})` : html`now with <b class="now">${after.assignee}</b>, not done yet`}</span>`;
        // The work did not hold: the credit is for the people who fixed it in the end.
        const creditOfFix = (x) => {
            let last = x;
            for (let next; last.cameBack && (next = all.find((y) => Number(y.rework_from) === Number(last.id)));) last = next;
            if (last.status !== 'completed') return html`<span class="bad">Nobody yet: the problem came back, ${link(last)} is still open</span>`;
            return html`<span class="credit-names">${doers(last).split(', ').map((p, i) => html`${i ? ', ' : ''}<a href="${tasksLink({ person: p, days: 'all' })}">${p}</a>`)}</span> <span class="soft">(fixed in ${link(last)})</span>`;
        };
        // The whole story of the problem: 93 -> 93-1 -> 93-2, one line for each time it came back.
        const byNo = new Map(all.map((x) => [Number(x.id), x]));
        let root = t;
        for (let i = 0; i < 50 && root.rework_from && byNo.get(Number(root.rework_from)); i++) root = byNo.get(Number(root.rework_from));
        const steps = [];
        const seen = new Set();
        const walk = (x) => {
            if (seen.has(x.id)) return;
            seen.add(x.id);
            for (const next of all.filter((y) => Number(y.rework_from) === Number(x.id))) { steps.push([x, next]); walk(next); }
        };
        walk(root);
        return view(html`<div class="head"><h1>Task ${taskNo(t)}</h1></div>
<section class="card${t.pmt ? ' pmt' : ''}">${pmtPill(t)} ${prio(t)} ${pill(state)}<p class="task-text">${t.task_text}</p></section>
${steps.length ? html`<section class="card note-bad"><b>${old ? html`Rework of ${link(old)}` : 'Rework: the problem came back'}</b>${steps.map(([before, after]) => reworkLine(before, after))}</section>` : ''}<dl class="info">
${row('Assigned to', done ? t.given_to : html`<a href="${tasksLink({ person: t.assignee, days: 'all' })}">${t.assignee}</a>`)}
${done && t.cameBack ? row('Credit', creditOfFix(t)) : ''}
${done && !t.cameBack && t.assignee === OTHER_PERSON ? row('Credit', html`<span class="bad">${t.completed_by || '-'} (not in the team)</span>`) : ''}
${done && !t.cameBack && t.assignee !== OTHER_PERSON ? row('Credit', html`<span class="credit-names">${[t.assignee, ...(t.with || [])].map((p, i) => html`${i ? ', ' : ''}<a href="${tasksLink({ person: p, days: 'all' })}">${p}</a>`)}</span>`) : ''}
${row('Machine', t.area ? html`<a href="${tasksLink({ area: insights.machineName(t.area), days: 'all' })}">${insights.machineName(t.area)}</a>` : '-')}
${row('Given by', t.assigned_by || '-')}
${row('Given on', when(t.assigned_at))}
${row('Target', toShortDate(t.due_date))}
${priorityOf(t) ? row('Priority', `P${priorityOf(t)}, finish first`) : ''}
${t.started_at || done ? row('Started', t.started_at ? html`${when(t.started_at)} by ${[t.started_by || '-', ...helpersOf(t)].join(', ')}` : 'Without S') : ''}
${!done && !t.started_at && t.early_c_by ? row('Not completed', html`<span class="bad">${t.early_c_by} sent C without S. First send ${taskNo(t)}s, then ${taskNo(t)}c.</span>`) : ''}
${done ? row('Completed on', when(t.completed_at)) : ''}
${done ? row('Completed by', [t.completed_by || '-', ...finishersOf(t)].join(', ')) : ''}
${row(done ? 'Time taken' : 'Pending for', `${time(done ? taskMs(t) : taskMs({ ...t, completed_at: now().toISOString() }))} `)}
${row('Todoist', t.todoist_task_id ? html`<a href="https://app.todoist.com/app/task/${t.todoist_task_id}">Open in Todoist</a>` : 'Not in Todoist yet')}
</dl>${marks.sops().length ? html`<a class="button" style="margin-top:14px" href="/work?id=${t.id}">${done ? 'See the SOP ticks' : 'Open the SOP and complete'}</a>` : ''}`, user, { active: 'tasks', title: `Task ${taskNo(t)}`, back });
    }

    // ---- SOP and work in the app ----
    // A task the user may see (the same people as on the task page).
    const visibleTask = (user, id) => readTasks().find((x) => String(x.id) === String(id) && x.status !== 'cancelled'
        && (peopleOf(user).includes(x.assignee) || peopleOf(user).includes(memberOf(x.started_by))
            || helpersOf(x).some((h) => peopleOf(user).includes(memberOf(h)))));
    const canEditSops = (user) => Boolean(rights(user).role || rights(user).tl);
    // The team members who work on a task: who sent S (and the others who sent S too).
    const workersOf = (t) => {
        const names = [t.started_by, ...helpersOf(t)].map((n) => memberOf(n)).filter(Boolean);
        return [...new Set(names.length ? names : [t.assignee])];
    };

    function sopsPage(user, saved) {
        const list = marks.sops();
        return view(html`<div class="head"><h1>SOPs</h1></div>
<p class="soft">When somebody sends S for a task, the app opens the SOP that fits it. The task is completed in the app only when every step is ticked. An SOP fits a task when one of its <b>keywords</b> is in the task or its machine. The SOP without keywords is for all other work.</p>
${saved ? html`<div class="card note-good">Saved.</div>` : ''}
<a class="button" href="/sop">Add a new SOP</a>
<ul class="list" style="margin-top:14px">${list.map((s) => html`<li><a class="row" href="/sop?id=${s.id}"><span class="sign sops">${icon('sops')}</span><div>${s.title}<small>${s.keywords ? `Keywords: ${s.keywords}` : 'For all other work'} · ${s.steps.length} steps</small></div>${icon('go')}</a></li>`)}</ul>`, user, { active: 'sops', title: 'SOPs' });
    }

    function sopForm(user, id, error, typed) {
        const s = typed || (id ? marks.sop(id) : null);
        if (id && !s) return null;
        const steps = Array.isArray(s?.steps) ? s.steps.join('\n') : s?.steps || '';
        return view(html`<div class="head"><h1>${id ? 'Change the SOP' : 'New SOP'}</h1></div>
${error ? html`<div class="card note-bad"><b>${error}</b></div>` : ''}
<form class="mark sop-form" method="post" action="/sop">${id ? html`<input type="hidden" name="id" value="${id}">` : ''}
<label>Name<input name="title" maxlength="100" required value="${s?.title}" placeholder="For example: Steam trap"></label>
<label>Keywords <small>(comma between them; empty = all other work)</small><input name="keywords" maxlength="300" value="${s?.keywords}" placeholder="steam trap, steam"></label>
<label>Steps <small>(one step on each line)</small><textarea name="steps" rows="10" required placeholder="Close the steam valve&#10;Clean the strainer">${steps}</textarea></label>
<button>Save the SOP</button></form>
${id ? html`<form method="post" action="/sop/delete" style="margin-top:18px"><input type="hidden" name="id" value="${id}"><label class="soft small" style="display:flex;gap:10px;align-items:center;margin-bottom:10px"><input type="checkbox" name="sure" required style="width:22px;min-height:0;margin:0">Yes, delete this SOP</label><button class="plain bad">Delete this SOP</button></form>` : ''}`, user, { active: 'sops', title: 'SOP', back: { href: '/sops', name: 'SOPs' } });
    }

    function workPage(user, id, askedSop, error) {
        const t = visibleTask(user, id);
        if (!t) return null;
        const sops = marks.sops();
        const ticks = marks.ticksOf(t.id);
        const sop = (askedSop && marks.sop(askedSop)) || (ticks.sopId && marks.sop(ticks.sopId)) || findSop(t, sops);
        const done = t.status === 'completed';
        const no = taskNo(t);
        const head = html`<div class="head"><h1>Work ${no}</h1></div>
<section class="card${t.pmt ? ' pmt' : ''}">${pmtPill(t)}<p class="task-text">${t.task_text}</p><p class="soft small" style="margin:6px 0 0">${t.area ? `${insights.machineName(t.area)} · ` : ''}${t.started_at ? `Started ${when(t.started_at)} by ${[t.started_by, ...helpersOf(t)].join(', ')}` : 'Not started'}</p></section>`;
        const back = { href: `/task?id=${t.id}`, name: `Task ${no}` };
        const opts = { active: 'tasks', title: `Work ${no}`, back };
        if (!sop) return view(html`${head}<div class="card none">No SOP yet. Ask the TL to write one on the SOPs page.</div>`, user, opts);
        const picker = html`<form class="sop-pick" method="get" action="/work"><input type="hidden" name="id" value="${t.id}"><label>SOP<select name="sop">${sops.map((s) => html`<option value="${s.id}" ${s.id === sop.id ? new Html('selected') : ''}>${s.title}</option>`)}</select></label><button class="plain">Show</button></form>`;
        if (done) {
            return view(html`${head}<section class="card"><h2>${sop.title}</h2><ol class="sop-steps">${sop.steps.map((s, i) => html`<li class="${ticks.steps.has(i) ? 'ticked' : ''}">${s}</li>`)}</ol>
<p class="soft small">Completed ${when(t.completed_at)} by ${t.completed_by || '-'}. Ticked: ${ticks.steps.size} of ${sop.steps.length}.</p></section>`, user, opts);
        }
        const notStarted = !t.started_at;
        return view(html`${head}${picker}
${error ? html`<div class="card note-bad"><b>${error}</b></div>` : ''}
<form class="card sop-work" method="post" action="/work"><input type="hidden" name="id" value="${t.id}"><input type="hidden" name="sop" value="${sop.id}">
<h2>${sop.title}</h2><p class="soft small">Do each step, then tick it.</p>
<ol class="sop-checks">${sop.steps.map((s, i) => html`<li><label><input type="checkbox" name="step${i}" ${ticks.sopId === sop.id && ticks.steps.has(i) ? new Html('checked') : ''}><span>${s}</span></label></li>`)}</ol>
${notStarted ? html`<p class="bad small">First send ${no}s in the WhatsApp group.</p>` : ''}
<div class="sop-buttons"><button class="plain" name="do" value="save">Save the ticks</button><button name="do" value="complete" ${notStarted ? new Html('disabled') : ''}>Complete the task</button></div></form>`, user, opts);
    }

    // The newest task the user started (for the notification text).
    function latestStart(user) {
        const since = now().getTime() - 6 * 3600000;
        const t = readRows().filter((x) => x.status === 'pending' && x.started_at && new Date(x.started_at).getTime() >= since && workersOf(x).includes(user))
            .sort((a, b) => b.started_at.localeCompare(a.started_at))[0];
        if (!t) return { title: look.APP_NAME, body: 'Open the app to see your work.', url: '/' };
        return { title: `${taskNo(t)} started: open the SOP`, body: `${t.area ? `${insights.machineName(t.area)} · ` : ''}${t.task_text}`.slice(0, 180), url: `/work?id=${t.id}`, tag: `task-${t.id}` };
    }

    // Sends a notification to the phones of each person who started a task (once).
    async function notifyStarts() {
        if (!pushKeys) return 0;
        const since = now().getTime() - 6 * 3600000;
        let sent = 0;
        for (const t of readRows()) {
            if (t.status !== 'pending' || !t.started_at || new Date(t.started_at).getTime() < since) continue;
            for (const name of workersOf(t)) {
                if (marks.wasPushed(t.id, name)) continue;
                marks.notePushed(t.id, name, now());
                for (const sub of marks.pushesOf(name)) {
                    const result = await sendPush(sub, pushKeys);
                    if (result === 'gone') marks.removePush(sub.endpoint);
                    if (result === 'ok') sent++;
                }
            }
        }
        return sent;
    }

    // PMT: the repeating checks of the Todoist PMT projects, machine by machine.
    function pmtPage(user, askedProject) {
        const list = readPmt();
        const today = toIsoDate(now());
        const head = html`<div class="head"><h1>PMT checklist</h1></div>`;
        if (!list || !list.projects?.length) {
            return view(html`${head}<div class="card none">No PMT checklist yet. Put the Todoist PMT projects in .env (TODOIST_PMT_PROJECTS).</div>`, user, { active: 'pmt', title: 'PMT', back: MORE });
        }
        const projects = list.projects.map((p, i) => ({ ...p, i, counts: pmtCounts(p.machines.flatMap((m) => m.items), today) }));
        const shown = projects.find((p) => String(p.i) === askedProject) || projects[0];
        const all = pmtCounts(projects.flatMap((p) => p.machines.flatMap((m) => m.items)), today);
        const machines = shown.machines.map((m) => ({ ...m, counts: pmtCounts(m.items, today) }))
            .sort((a, b) => b.counts.overdue - a.counts.overdue || b.counts.dueToday - a.counts.dueToday || a.name.localeCompare(b.name));
        return view(html`${head}
<div class="tiles">${[['Overdue', all.overdue, all.overdue ? 'alert' : ''], ['Due today', all.dueToday, ''], ['Up to date', all.ok, all.ok ? 'ok' : '']].map(([name, n, kind]) => html`<span class="tile ${kind}"><b>${n}</b>${name}</span>`)}</div>
<nav class="chips" aria-label="PMT project">${projects.map((p) => html`<a href="/pmt?project=${p.i}" ${current(p === shown)}>${p.name}${p.counts.overdue ? html` <b>${p.counts.overdue}</b>` : ''}</a>`)}</nav>
<section><div class="title"><h2>${shown.name}</h2><span class="soft small">${shown.counts.overdue} overdue · ${shown.counts.all} checks</span></div>
<ul class="list pmt-machines">${machines.map((m) => html`<li class="row"><span class="sign pmt">${icon('pmt')}</span><div>${m.name}</div>${m.counts.overdue ? html`<span class="pill overdue">${m.counts.overdue} overdue</span>` : m.counts.dueToday ? html`<span class="pill">${m.counts.dueToday} today</span>` : html`<span class="pill done">Up to date</span>`}</li>`)}</ul>
</section>
<p class="soft small foot">From the Todoist PMT projects${list.at ? `, read at ${when(list.at)}` : ''}. A check that is ticked in Todoist moves to its next date. Overdue: its date has passed and it was not ticked.</p>`, user, { active: 'pmt', title: 'PMT', back: MORE });
    }

    // Only the departments first; one opens when it is pressed, or all with All.
    function machinesPage(user, asked) {
        const groups = insights.machineGroups(readTasks(), peopleOf(user), now(), readAreas());
        const id = (category) => category.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        const link = (r) => tasksLink({ area: r.name, days: 'all' });
        const about = (g) => [g.open ? `${g.open} pending` : 'No pending work', g.overdue && `${g.overdue} overdue`].filter(Boolean).join(' · ');
        // One line for each machine: its name, overdue, and the open tasks.
        const line = (r) => html`<li><a class="row mrow ${r.overdue ? 'late' : r.open ? 'busy' : 'free'}" href="${link(r)}"><span class="dot" aria-hidden="true"></span>
<span class="mname">${r.name}</span>${r.overdue ? html`<span class="pill overdue">${r.overdue} overdue</span>` : ''}<b class="count" aria-label="${r.open} pending">${r.open}</b></a></li>`;
        // Only machines with pending work are shown.
        const shown = groups.filter((g) => g.open);
        const pick = asked === 'all' || shown.some((g) => id(g.category) === asked) ? asked : '';
        const opened = pick === 'all' ? shown : shown.filter((g) => id(g.category) === pick);
        const total = shown.reduce((sum, g) => sum + g.open, 0);
        return view(html`<div class="head"><h1>Machines</h1></div>
${shown.length ? html`<nav class="chips" aria-label="Department"><a href="/machines?dept=all" ${current(pick === 'all')}>All <b>${total}</b></a>${shown.map((g) => html`<a href="/machines?dept=${id(g.category)}" ${current(pick === id(g.category))}>${g.category} <b>${g.open}</b></a>`)}</nav>
<p class="soft small mkey"><span><span class="dot late"></span> Overdue</span><span><span class="dot busy"></span> Pending work</span><span>Number: pending tasks</span></p>` : html`<section class="card"><p class="soft">No pending work on any machine.</p></section>`}
${shown.length && !pick ? html`<p class="soft">Press a department to see its machines, or All.</p>` : ''}
${opened.map((g) => html`<section id="${id(g.category)}"><div class="title"><h2>${g.category}</h2><span class="soft small">${about(g)}</span></div>
<ul class="list mlist">${g.rows.filter((r) => r.open).map(line)}</ul></section>`)}
${opened.length ? html`<p class="soft small foot">Most pending work first. Press a machine to see its tasks.</p>` : ''}`, user, { active: 'machines', title: 'Machines' });
    }

    // One day, week or month, person by person: what each one completed, started
    // and was given, one line for each task. from: the first day, to: the day
    // after the last. A week or a month lists the tasks of the person picked.
    const whoLink = (period, from, person) => `/charts?days=${period}&at=${from}${person ? `&person=${encodeURIComponent(person)}` : ''}#who`;
    function whoDidWhat(all, user, { period, from, to }, asked) {
        const oneDay = period === 'day';
        const day = from;
        const dayOf = (iso) => (iso ? toIsoDate(new Date(iso)) : null);
        const inside = (iso) => { const d = dayOf(iso); return Boolean(d) && d >= from && d < to; };
        const span = oneDay ? 'day' : period;
        const inSpan = oneDay ? 'on this day' : `in this ${period}`;
        const people = peopleOf(user).filter((p) => p !== OTHER_PERSON);
        const starters = (t) => [t.started_by, ...helpersOf(t)].map(memberOf).filter(Boolean);
        const rows = people.map((person) => {
            const done = all.filter((t) => t.status === 'completed' && inside(t.completed_at) && (t.assignee === person || (t.with || []).includes(person)))
                .sort((a, b) => a.completed_at.localeCompare(b.completed_at));
            const seen = new Set(done.map((t) => t.id));
            const started = all.filter((t) => !seen.has(t.id) && t.status !== 'cancelled' && inside(t.started_at) && starters(t).includes(person))
                .sort((a, b) => a.started_at.localeCompare(b.started_at));
            started.forEach((t) => seen.add(t.id));
            const given = all.filter((t) => !seen.has(t.id) && t.status === 'pending' && !t.started_at && inside(t.assigned_at) && t.assignee === person)
                .sort((a, b) => a.assigned_at.localeCompare(b.assigned_at));
            return { person, done, started, given, count: done.length + started.length + given.length };
        });
        const busy = rows.filter((r) => r.count > 0).sort((a, b) => b.done.length - a.done.length || b.count - a.count || a.person.localeCompare(b.person));
        const idle = rows.filter((r) => r.count === 0).map((r) => r.person);
        const pick = busy.some((r) => r.person === asked) ? asked : '';
        const link = (person) => whoLink(period, from, person);
        // One day: "9:00 AM"; a week or a month: "16.12 9:00 AM".
        const at = (iso) => (oneDay ? timeLabel(new Date(iso)) : `${toShortDate(dayOf(iso)).slice(0, 5)} ${timeLabel(new Date(iso))}`);
        const line = (t, kind, person) => {
            const others = [t.assignee, ...(t.with || [])].filter((p) => p !== person);
            const onTime = kind === 'done' && dayOf(t.completed_at) <= t.due_date;
            const state = kind === 'done' ? html`<span class="pill ${onTime ? 'done' : 'done-late'}">${onTime ? 'On time' : 'Late'}</span>`
                : kind === 'started' ? html`<span class="pill started">${t.status === 'completed' ? `Completed ${toShortDate(dayOf(t.completed_at)).slice(0, 5)}` : 'Working'}</span>`
                : html`<span class="pill open">Not started</span>`;
            const times = kind === 'done'
                ? [t.started_at ? `S ${inside(t.started_at) ? at(t.started_at) : clock(t.started_at)}` : 'No S', `C ${at(t.completed_at)}`, `took ${time(taskMs(t))}`]
                : kind === 'started' ? [`S ${at(t.started_at)}`, t.status === 'completed' ? `took ${time(taskMs(t))}` : `${time(taskMs({ ...t, completed_at: now().toISOString() }))} so far`, `target ${toShortDate(t.due_date)}`]
                : [`given ${at(t.assigned_at)}`, `target ${toShortDate(t.due_date)}`];
            if (others.length) times.push(`with ${others.join(', ')}`);
            return html`<li><a class="row dayrow k-${kind}" href="/task?id=${t.id}"><div><span class="two"><b>${taskNo(t)}${t.area ? html`<span class="soft"> · ${insights.machineName(t.area)}</span>` : ''}</b><span class="pills">${pmtPill(t)}${t.rework_of || t.cameBack ? html`<span class="pill rework">Rework</span>` : ''}${state}</span></span>
<span class="dtext">${t.task_text}</span><small>${times.join(' · ')}</small></div></a></li>`;
        };
        const part = (name, list, kind, person) => (list.length ? html`<h3 class="dayhead">${name} (${list.length})</h3><ul class="list">${list.map((t) => line(t, kind, person))}</ul>` : '');
        const shown = pick ? busy.filter((r) => r.person === pick) : oneDay ? busy : [];
        return html`<div class="title" id="who"><h2>Who did what</h2><span class="soft small">${busy.length} of ${people.length} people</span></div>
${busy.length > 1 || (!oneDay && busy.length) ? html`<nav class="chips" aria-label="Person">${oneDay ? html`<a href="${link('')}" ${current(!pick)}>Everybody</a>` : ''}${busy.map((r) => html`<a href="${link(r.person)}" ${current(r.person === pick)}>${r.person} <b>${r.done.length}</b></a>`)}</nav>` : ''}
${busy.length === 0 ? html`<div class="card none">Nobody completed, started or was given a task ${inSpan}.</div>` : ''}
${!oneDay && busy.length && !pick ? html`<p class="soft">Press a name to see each task of that person in this ${span}.</p>` : ''}
${shown.map((r) => html`<section class="card person-day"><a class="pd-head" href="/history?person=${encodeURIComponent(r.person)}&day=${day}&period=${period}">${avatar(r.person)}<div><b>${r.person}</b><small>${[`${r.done.length} completed`, r.started.length && `${r.started.length} started`, r.given.length && `${r.given.length} not started`].filter(Boolean).join(' · ')}</small></div><span class="pd-more">Full details${icon('go')}</span></a>
${part('Completed', r.done, 'done', r.person)}${part('Started', r.started, 'started', r.person)}${part('Given, not started', r.given, 'given', r.person)}</section>`)}
${!pick && idle.length ? html`<p class="soft small">Nothing ${inSpan}: ${idle.join(', ')}</p>` : ''}`;
    }

    // The numbers of a report for each person, side by side, and the tasks it
    // counts. period, since, today: from reportData. Used by the page and the Excel file.
    function reportTable(all, user, d) {
        const from = d.since;
        const to = addDays(d.today, 1);
        const dayOf = (iso) => (iso ? toIsoDate(new Date(iso)) : null);
        const inside = (iso) => { const x = dayOf(iso); return Boolean(x) && x >= from && x < to; };
        const people = peopleOf(user).filter((p) => p !== OTHER_PERSON);
        const credited = (t, p) => t.assignee === p || (t.with || []).includes(p);
        const done = all.filter((t) => t.status === 'completed' && inside(t.completed_at)).sort((a, b) => a.completed_at.localeCompare(b.completed_at));
        const nowRows = new Map(buildDashboard(all, people, now()).rows.map((r) => [r.person, r]));
        // Marks: the week of a day or a week, for the TL, the MD and the Admin.
        const markWeek = ['day', 'week'].includes(d.period) && (rights(user).tl || seesAll(user)) ? weekOf(new Date(`${from}T12:00`)) : null;
        const rows = people.map((person) => {
            const mine = done.filter((t) => credited(t, person));
            const onTime = mine.filter((t) => dayOf(t.completed_at) <= t.due_date).length;
            const score = markWeek && team.get(person)?.tl ? scoreOf(person, markWeek, weekWork(all, person, markWeek, now())) : null;
            return {
                person,
                given: all.filter((t) => t.status !== 'cancelled' && t.assignee === person && inside(t.assigned_at)).length,
                done: mine.length,
                onTime,
                late: mine.length - onTime,
                onTimePct: mine.length ? Math.round((onTime / mine.length) * 100) : null,
                avgMs: mine.length ? mine.reduce((sum, t) => sum + taskMs(t), 0) / mine.length : null,
                rework: mine.filter((t) => t.cameBack).length,
                open: nowRows.get(person)?.open || 0,
                overdue: nowRows.get(person)?.overdue || 0,
                mark: score ? { total: score.total, complete: score.complete } : null,
            };
        }).sort((a, b) => b.done - a.done || b.open - a.open || a.person.localeCompare(b.person));
        const open = all.filter((t) => t.status === 'pending' && people.includes(t.assignee)).sort((a, b) => a.due_date.localeCompare(b.due_date));
        return { rows, done: done.filter((t) => people.some((p) => credited(t, p))), open, markWeek, today: toIsoDate(now()) };
    }

    // The report as a file for Excel (CSV): the people side by side, the tasks
    // completed and the tasks pending now.
    function reportCsv(user, askedPeriod, at) {
        const all = readTasks();
        const d = insights.reportData(all, peopleOf(user), now(), askedPeriod, readAreas(), at);
        const r = reportTable(all, user, d);
        const cell = (v) => { const x = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
        const line = (cells) => cells.map(cell).join(',');
        const stamp = (iso) => (iso ? `${toShortDate(toIsoDate(new Date(iso)))} ${timeLabel(new Date(iso))}` : '');
        const out = [
            line([`Report: ${d.name}`, d.period === 'day' ? dayDate(d.since) : `${dayDate(d.since)} to ${dayDate(d.today)}`]),
            line([`Made ${stamp(now().toISOString())}`]),
            '',
            line(['Person', 'Given', 'Completed', 'On time', 'Late', 'On time %', 'Average time', 'Rework', 'Pending now', 'Overdue now', ...(r.markWeek ? [`Mark (week of ${toShortDate(r.markWeek)})`, 'Mark final'] : [])]),
            ...r.rows.map((x) => line([x.person, x.given, x.done, x.onTime, x.late, x.onTimePct ?? '', x.avgMs === null ? '' : time(x.avgMs), x.rework, x.open, x.overdue, ...(r.markWeek ? [x.mark ? x.mark.total : '', x.mark ? (x.mark.complete ? 'Yes' : 'No') : ''] : [])])),
            '',
            line(['Completed', 'ID', 'Task', 'Machine', 'Done by', 'Given', 'Started (S)', 'Completed (C)', 'Time taken', 'Target', 'On time', 'Rework']),
            ...r.done.map((t) => line(['', taskNo(t), t.task_text, t.area ? insights.machineName(t.area) : '', [t.assignee, ...(t.with || [])].join(' + '), stamp(t.assigned_at), stamp(t.started_at), stamp(t.completed_at), time(taskMs(t)), toShortDate(t.due_date), toIsoDate(new Date(t.completed_at)) <= t.due_date ? 'On time' : 'Late', t.cameBack ? 'Came back' : t.rework_of ? 'Rework task' : ''])),
            '',
            line(['Pending now', 'ID', 'Task', 'Machine', 'Person', 'Given', 'Started (S)', 'Target', 'Overdue days']),
            ...r.open.map((t) => line(['', taskNo(t), t.task_text, t.area ? insights.machineName(t.area) : '', t.assignee, stamp(t.assigned_at), stamp(t.started_at), toShortDate(t.due_date), t.due_date < r.today ? insights.daysBetween(t.due_date, r.today) : ''])),
        ];
        return { name: `report-${d.period}-${d.since}.csv`, body: `\ufeff${out.join('\r\n')}\r\n` };
    }

    function reportsPage(user, askedPeriod, at, askedPerson, askedMachine) {
        const all = readTasks();
        const d = insights.reportData(all, peopleOf(user), now(), askedPeriod, readAreas(), at);
        const table = reportTable(all, user, d);
        const { period } = d;
        const yearly = period === 'year';
        const COLORS = { given: '#3987e5', done: '#199e70', late: '#d95926' };
        const legend = (items) => html`<ul class="legend">${items.map(([color, name]) => html`<li><i style="background:${color}"></i>${name}</li>`)}</ul>`;
        const items = d.bars.map((x) => ({ label: x.label, faded: x.sunday || x.future, values: x }));
        const rowName = (x) => (yearly ? `${x.label} ${x.from.slice(0, 4)}` : `${toShortDate(x.from)}${period === 'month' ? '' : ` ${x.label}`}`);
        const go = (key, day) => `/charts?days=${key}${day ? `&at=${day}` : ''}`;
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
        const before = period === 'day' ? 'the day before' : `last ${period}`;
        const compare = change === 0 ? `The same as ${before}` : `${Math.abs(change)} ${change > 0 ? 'more' : 'fewer'} than ${before}`;
        // One line with a bar for each: the longest bar is the most tasks.
        const lines = (list, picture, href) => {
            const max = Math.max(1, ...list.map((x) => x.done));
            return html`<ul class="list">${list.map((x) => html`<li><a class="row" href="${href(x.name)}">${picture ? avatar(x.name) : ''}<div><span class="two"><span>${x.name}</span><b>${x.done}</b></span>
<span class="split" aria-hidden="true"><i class="ok" style="width:${(x.onTime / max) * 100}%"></i><i class="late" style="width:${((x.done - x.onTime) / max) * 100}%"></i></span>
<small>${x.onTimePct}% on time · average ${time(x.avgMs)}</small></div></a></li>`)}</ul>`;
        };
        const shared = { status: 'done', days: 'all' };
        const { categories } = d;
        const here = (extra = {}) => `/charts?${new URLSearchParams({ days: period, at: d.since, ...extra })}`;
        // Now: what is open, whatever time the report shows.
        const openNow = table.rows.reduce((sum, r) => sum + r.open, 0);
        const lateNow = table.rows.reduce((sum, r) => sum + r.overdue, 0);
        const mostLate = table.rows.filter((r) => r.overdue).sort((a, b) => b.overdue - a.overdue).slice(0, 4);
        const nowCard = html`<section class="card now-card"><div class="title" style="margin:0 0 8px"><h2>Now</h2><span class="soft small">${clock(now().toISOString())}</span></div>
<div class="tiles three"><a class="tile" href="${tasksLink({ status: 'open', days: 'all' })}"><b>${openNow}</b>Pending</a><a class="tile ${lateNow ? 'alert' : 'ok'}" href="${tasksLink({ status: 'overdue', days: 'all' })}"><b>${lateNow}</b>Overdue</a><a class="tile" href="/pending"><b>${table.rows.filter((r) => r.open).length}</b>People with work</a></div>
${mostLate.length ? html`<p class="soft small" style="margin:10px 0 0">Most overdue: ${mostLate.map((r, i) => html`${i ? ', ' : ''}<a href="${tasksLink({ status: 'overdue', days: 'all', person: r.person })}">${r.person} ${r.overdue}</a>`)}</p>` : ''}</section>`;
        // All people side by side.
        const pct = (x) => (x === null ? '-' : `${x}%`);
        const compareTable = html`<div class="title"><h2>Compare</h2><span class="soft small">${table.markWeek ? `mark: week of ${toShortDate(table.markWeek)}` : 'this ' + period}</span></div>
<section class="card compare-card"><div class="table-wrap"><table class="compare"><thead><tr><th>Person</th><th class="n">Given</th><th class="n">Done</th><th class="n">On time</th><th class="n">Late</th><th class="n">Avg time</th><th class="n">Rework</th><th class="n">Pending</th><th class="n">Overdue</th>${table.markWeek ? html`<th class="n">Mark</th>` : ''}</tr></thead>
<tbody>${table.rows.filter((r) => r.given || r.done || r.open || r.mark?.total).map((r) => html`<tr><th><a href="${yearly ? tasksLink({ ...shared, person: r.person }) : whoLink(period, d.since, r.person)}">${r.person}</a></th><td class="n">${r.given}</td><td class="n"><b>${r.done}</b></td><td class="n">${pct(r.onTimePct)}</td><td class="n ${r.late ? 'warn' : ''}">${r.late}</td><td class="n">${r.avgMs === null ? '-' : time(r.avgMs)}</td><td class="n ${r.rework ? 'warn' : ''}">${r.rework}</td><td class="n">${r.open}</td><td class="n ${r.overdue ? 'bad' : ''}">${r.overdue}</td>${table.markWeek ? html`<td class="n">${r.mark ? html`<b>${r.mark.total}</b>${r.mark.complete ? '' : '*'}` : '-'}</td>` : ''}</tr>`)}</tbody></table></div>
${table.markWeek ? html`<p class="soft small" style="margin:8px 0 0">Mark out of ${TOTAL}. * the TL has not given every part yet.</p>` : ''}</section>`;
        // One machine: each task on it in this time, how long it took and who did it.
        const machineNames = new Set(all.map((t) => insights.machineName(t.area)));
        const machine = machineNames.has(askedMachine) ? askedMachine : '';
        const onMachine = machine ? all.filter((t) => t.status !== 'cancelled' && insights.machineName(t.area) === machine) : [];
        const dayOf = (iso) => (iso ? toIsoDate(new Date(iso)) : null);
        const inPeriod = (iso) => { const x = dayOf(iso); return Boolean(x) && x >= d.since && x <= d.today; };
        const machineDone = onMachine.filter((t) => t.status === 'completed' && inPeriod(t.completed_at)).sort((a, b) => b.completed_at.localeCompare(a.completed_at));
        const machineOpen = onMachine.filter((t) => t.status === 'pending').sort((a, b) => a.due_date.localeCompare(b.due_date));
        const mRow = (t) => {
            const done = t.status === 'completed';
            const onTime = done && dayOf(t.completed_at) <= t.due_date;
            const state = done ? html`<span class="pill ${onTime ? 'done' : 'done-late'}">${onTime ? 'On time' : 'Late'}</span>` : t.due_date < table.today ? html`<span class="pill overdue">Overdue</span>` : html`<span class="pill ${t.started_at ? 'started' : 'open'}">${t.started_at ? 'Working' : 'Pending'}</span>`;
            const info = done ? [`${[t.assignee, ...(t.with || [])].join(' + ')}`, `C ${clock(t.completed_at)}`, `took ${time(taskMs(t))}`] : [t.assignee, t.started_at ? `S ${clock(t.started_at)}` : 'not started', `target ${toShortDate(t.due_date)}`];
            return html`<li><a class="row dayrow k-${done ? 'done' : t.started_at ? 'started' : 'given'}" href="/task?id=${t.id}"><div><span class="two"><b>${taskNo(t)}</b><span class="pills">${t.rework_of || t.cameBack ? html`<span class="pill rework">Rework</span>` : ''}${state}</span></span><span class="dtext">${t.task_text}</span><small>${info.join(' · ')}</small></div></a></li>`;
        };
        const machineView = machine ? html`<section class="card person-day" id="machine"><div class="pd-head"><span class="sign">${icon('machines')}</span><div><b>${machine}</b><small>${machineDone.length} completed in this ${period} · ${machineOpen.length} pending now</small></div><a class="pd-more" href="${here()}#most">Close</a></div>
${machineDone.length ? html`<h3 class="dayhead">Completed (${machineDone.length})</h3><ul class="list">${machineDone.map(mRow)}</ul>` : ''}${machineOpen.length ? html`<h3 class="dayhead">Pending now (${machineOpen.length})</h3><ul class="list">${machineOpen.map(mRow)}</ul>` : ''}</section>` : '';
        const downloads = html`<div class="report-tools"><a class="button plain" href="${`/charts.csv?${new URLSearchParams({ days: period, at: d.since })}`}">${icon('go')}Excel</a><button class="plain" type="button" data-print>PDF / Print</button><script src="${PRINT_FILE}" defer></script></div>`;

        return view(html`<div class="head"><h1>Reports</h1></div>
<nav class="chips" aria-label="Time">${Object.entries(insights.REPORT_PERIODS).map(([key, p]) => html`<a href="${go(key)}" ${current(key === period)}>${p.name}</a>`)}</nav>
<nav class="pager" aria-label="Choose the ${period}"><a href="${go(period, d.previousAt)}" aria-label="Last ${period}">${icon('back')}</a><div><b>${d.name}</b><span class="soft small">${period === 'day' ? dayDate(d.since) : `${dayDate(d.since)} to ${dayDate(d.today)}`}</span></div>${d.nextAt ? html`<a href="${go(period, d.nextAt)}" aria-label="Next ${period}">${icon('go')}</a>` : html`<span></span>`}</nav>
<section class="card sum"><div class="sum-top">${ring(d.onTimePct ?? 0, 'On time')}<div><span class="soft">Completed</span><b class="huge">${d.done}</b><span class="soft small">${compare}</span></div></div>
<ul class="facts"><li><b>${d.given}</b>Given</li><li><b>${d.done - d.onTime}</b>Completed late</li><li><b>${d.avgMs === null ? '-' : time(d.avgMs)}</b>Average time</li></ul></section>
${downloads}${nowCard}
${period === 'day' ? '' : html`<div class="charts">
<section class="card"><h2>Given and completed</h2>${legend([[COLORS.given, 'Given'], [COLORS.done, 'Completed']])}${both}</section>
<section class="card"><h2>On time and late</h2>${legend([[COLORS.done, 'On time'], [COLORS.late, 'Late']])}${times}</section></div>
<details class="filters"><summary>Show the numbers</summary><table><tr><th>${yearly ? 'Month' : 'Day'}</th><th class="n">Given</th><th class="n">Completed</th><th class="n">On time</th><th class="n">Late</th></tr>
${d.bars.filter((x) => !x.future).map((x) => html`<tr><td>${rowName(x)}</td><td class="n">${x.given}</td><td class="n">${x.done}</td><td class="n">${x.onTime}</td><td class="n">${x.late}</td></tr>`)}</table></details>`}
${yearly ? '' : whoDidWhat(all, user, { period, from: d.since, to: addDays(d.today, 1) }, askedPerson)}
${compareTable}
${d.done === 0 ? (period === 'day' ? '' : html`<div class="card none" style="margin-top:14px">Nothing completed in this time.</div>`) : html`<div class="title"><h2>Team</h2></div>${lines(d.persons, true, (person) => (yearly || person === OTHER_PERSON ? tasksLink({ ...shared, person }) : whoLink(period, d.since, person)))}
${categories.length > 1 ? html`<div class="title"><h2>Department</h2></div>${lines(categories, false, () => '/machines')}` : ''}
<div class="title" id="most"><h2>Most work on</h2><a href="/machines">All machines</a></div>${machineView}${lines(d.machines.slice(0, SHORT_LIST), false, (name) => `${here({ machine: name })}#machine`)}`}
<p class="soft small foot">Number and bar: tasks completed, green on time, orange late. A task counts for the team member who finished it, and for each one who did it with them (S and C). Time: from start (S) to finish (C); up to 12 hours in full (night and Sunday shift too), longer only office hours. Without S, a task that went over 8 pm or 8 am counts only office hours.</p>`, user, { active: 'reports', title: 'Reports' });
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

    const nextPhotoText = (at) => {
        const next = nextPhoto(at);
        if (!next) return '-';
        const date = toIsoDate(next);
        const day = date === toIsoDate(at) ? 'Today' : date === addDays(toIsoDate(at), 1) ? 'Tomorrow' : toShortDate(date);
        return `${day} at ${timeLabel(next)}`;
    };

    function photoPage(user) {
        const at = now();
        const pending = readTasks().filter((t) => t.status === 'pending'
            && (photo ? (photo.groupIds || [photo.groupId]).includes(t.group_id) : peopleOf(user).includes(t.assignee)))
            .sort((a, b) => a.id - b.id); // the same order as the bot, so the numbers are the same
        // The PMT work has its own PMT Report, so it is not in the R7 Report.
        const pmtIds = new Set(photo?.pmtGroups || []);
        const apart = pmtIds.size > 0 && !pmtIds.has(photo.groupId);
        const r7 = apart ? pending.filter((t) => !pmtIds.has(t.group_id)) : pending;
        const pmtList = apart ? pending.filter((t) => pmtIds.has(t.group_id)) : [];
        return view(html`<div class="head"><h1>Pending photo</h1></div>
${photo ? html`<section class="card photo-next"><span class="sign photo">${icon('history')}</span><div><span class="soft small">Next photo to the group</span><strong>${nextPhotoText(at)}</strong><span class="soft small">Every day at ${photo.times.join(' and ')}, not on Sunday</span></div></section>`
        : html`<div class="card none">The photo is off: PENDING_PHOTO_GROUP is empty in .env.</div>`}
<div class="title"><h2>${R7_TITLE} now</h2><span class="soft small">${r7.length} pending</span></div>
<div class="photo-wrap">${new Html(photoCard(r7, at))}</div>
${apart ? html`<div class="title"><h2>${PMT_TITLE} now</h2><span class="soft small">${pmtList.length} pending</span></div>
<div class="photo-wrap">${new Html(photoCard(pmtList, at, PMT_TITLE, pmtChecksOn(readPmt(), addDays(toIsoDate(at), 1))))}</div>` : ''}
<p class="soft small foot">This page only shows the photo. The bot sends it at the time above.</p>`, user, { active: 'photo', title: 'Pending photo', refresh: 60, back: MORE });
    }

    // Every group message and what the bot did with it: a task, S or C, waiting for
    // Gemini, or why nothing happened. For the TL, the MD and the Admin.
    function whatsappPage(user, params) {
        if (!seesAll(user) && membersOf(user).length === 0) return null;
        const at = now();
        const day = ['today', 'yesterday', 'week'].includes(params.get('day')) ? params.get('day') : 'today';
        const show = params.get('show') === 'look' ? 'look' : 'all';
        const today = toIsoDate(at);
        const yesterday = addDays(today, -1);
        const from = day === 'week' ? addDays(today, -6) : day === 'yesterday' ? yesterday : today;
        const to = day === 'yesterday' ? yesterday : today;
        const { messages, voices } = readMessages();
        const tasks = readRows();
        const rows = messages
            .filter((m) => { const d = toIsoDate(new Date(m.sent_at)); return d >= from && d <= to; })
            .map((m) => {
                const voice = m.kind === 'voice' ? voices.find((v) => v.group_id === m.group_id && v.wa_msg_id === m.wa_msg_id) : null;
                const made = tasks.filter((t) => t.group_id === m.group_id && (t.wa_msg_id === m.wa_msg_id || String(t.wa_msg_id || '').startsWith(`${m.wa_msg_id}#`)));
                const result = messageResult(m, voice, made);
                return { m, voice, ...result, made: [...made, ...tasks.filter((t) => result.refs.includes(t.id) && !made.includes(t))] };
            });
        const look = rows.filter((r) => r.kind === 'bad' || r.kind === 'wait');
        const shown = show === 'look' ? look : rows;
        const link = (p) => `/whatsapp?${new URLSearchParams({ day, show, ...p })}`;
        const days = { today: 'Today', yesterday: 'Yesterday', week: 'Last 7 days' };
        const made = rows.filter((r) => r.kind === 'made').length;
        return view(html`<div class="head"><h1>WhatsApp</h1></div>
<nav class="chips" aria-label="Day">${Object.entries(days).map(([key, name]) => html`<a href="${link({ day: key })}" ${current(key === day)}>${name}</a>`)}</nav>
<div class="tiles three">${html`<a class="tile" href="${link({ show: 'all' })}"><b>${rows.length}</b>Messages</a><a class="tile ok" href="${link({ show: 'all' })}"><b>${made}</b>Made a task</a><a class="tile ${look.length ? 'alert' : ''}" href="${link({ show: 'look' })}"><b>${look.length}</b>Need a look</a>`}</div>
<nav class="chips" aria-label="Show">${html`<a href="${link({ show: 'all' })}" ${current(show === 'all')}>All</a><a href="${link({ show: 'look' })}" ${current(show === 'look')}>Need a look</a>`}</nav>
${shown.length === 0 ? html`<div class="card none">${icon('ok')}${show === 'look' ? 'Nothing needs a look.' : 'No messages in the groups.'}</div>`
        : html`<ul class="msgs">${shown.map((r) => html`<li class="msg k-${r.kind}"><div class="from"><b>${r.m.sender || 'Unknown'}</b><span>${r.m.group_name ? `${r.m.group_name} · ` : ''}${clock(r.m.sent_at)}</span></div>
<p class="said">${r.m.kind === 'voice' ? html`<span class="tag">Voice</span> ` : ''}${r.said}</p>
<p class="did"><i></i><span>${r.text}${r.made.map((t) => html` <a class="pill ${t.status === 'completed' ? 'done' : t.status === 'cancelled' ? '' : t.started_at ? 'started' : 'open'}" href="/task?id=${t.id}">${taskNo(t)}${t.status === 'completed' ? ' completed' : t.status === 'cancelled' ? ' deleted' : t.started_at ? ' started' : ''}</a>`)}</span></p></li>`)}</ul>`}
<p class="soft small foot">Messages are kept from the day this page was added. A voice message shows its words when Gemini has read it.</p>`, user, { active: 'whatsapp', title: 'WhatsApp', refresh: 60, back: MORE });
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
        const gzip = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
        if (file) {
            const zipped = gzip && file.gzip;
            res.writeHead(200, {
                'Content-Type': file.type,
                // The style file has a new name when it changes, so it is kept for a year.
                'Cache-Control': file.keep ? 'public, max-age=31536000, immutable' : 'public, max-age=604800',
                'X-Content-Type-Options': 'nosniff',
                Vary: 'Accept-Encoding',
                ...(zipped && { 'Content-Encoding': 'gzip' }),
            });
            return res.end(zipped || file.body);
        }
        const send = (status, body) => {
            res.writeHead(status, {
                'Content-Type': 'text/html; charset=utf-8',
                // no-cache, not no-store: the Back button then shows the page at once.
                'Cache-Control': 'private, no-cache',
                Vary: 'Accept-Encoding, Cookie',
                ...(gzip && { 'Content-Encoding': 'gzip' }),
                'X-Frame-Options': 'DENY',
                'X-Content-Type-Options': 'nosniff',
                'Content-Security-Policy': "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'none'",
            });
            res.end(gzip ? zlib.gzipSync(String(body)) : String(body));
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
            if (url.pathname === '/score') {
                try {
                    const auto = weekScore(weekWork(readTasks(), form.person, form.week, now()), null, sopDone, attendance(form.person, form.week)).parts.filter((part) => part.auto);
                    marks.giveTlParts({
                        by: user, person: form.person, week: form.week, values: form, remark: form.remark || '',
                        // Ticked "correct" and no new number: the auto mark.
                        ok: Object.fromEntries(auto.map((part) => [part.key, Boolean(form[`ok_${part.key}`]) && !String(form[part.key] ?? '').trim()])),
                        autoValues: Object.fromEntries(auto.map((part) => [part.key, part.autoValue])),
                    }, now());
                } catch (error) {
                    return send(400, marksPage(user, form.week, { show: form.person, error: error.message }));
                }
                return go(`/marks?${new URLSearchParams({ week: form.week, saved: form.person })}`);
            }
            if (url.pathname === '/self') {
                try {
                    marks.giveTmParts({ by: user, week: form.week, values: form }, now());
                } catch (error) {
                    return send(400, marksPage(user, form.week, { error: error.message }));
                }
                return go(`/marks?${new URLSearchParams({ week: form.week, saved: user })}`);
            }
            if (url.pathname === '/push/subscribe') {
                if (!pushKeys) return send(404, plainPage('Page not found'));
                try {
                    marks.addPush(user, JSON.parse(form.sub || 'null'), now());
                } catch {
                    return send(400, plainPage('Not saved'));
                }
                return send(200, 'ok');
            }
            if (url.pathname === '/sop' || url.pathname === '/sop/delete') {
                if (!canEditSops(user)) return send(403, view('Only a TL, the MD, the GM or an Admin can change SOPs.', user));
                if (url.pathname === '/sop/delete') {
                    if (!form.sure) return go(`/sop?id=${encodeURIComponent(form.id || '')}`);
                    marks.deleteSop(form.id);
                    return go('/sops?saved=1');
                }
                try {
                    marks.saveSop(form, user, now());
                } catch (error) {
                    return send(400, sopForm(user, form.id, error.message, form));
                }
                return go('/sops?saved=1');
            }
            if (url.pathname === '/work') {
                const t = visibleTask(user, form.id);
                const sop = t && marks.sop(form.sop);
                if (!t || !sop) return send(404, view('Task not found.', user));
                if (t.status !== 'pending') return go(`/work?id=${t.id}`);
                const ticked = sop.steps.map((_, i) => i).filter((i) => form[`step${i}`]);
                marks.saveTicks(t.id, sop.id, ticked, user, now());
                if (form.do !== 'complete') return go(`/work?id=${t.id}&sop=${sop.id}`);
                if (ticked.length < sop.steps.length) {
                    return send(400, workPage(user, t.id, sop.id, `Tick all ${sop.steps.length} steps first. Ticked: ${ticked.length}.`));
                }
                const result = await completeTask(t.id, user);
                if (result?.error) return send(400, workPage(user, t.id, sop.id, result.error));
                return go(`/task?id=${t.id}`);
            }
            if (url.pathname === '/mark') {
                try {
                    marks.giveMark({ ...form, by: user }, now());
                } catch (error) {
                    return send(400, marksPage(user, form.week, { show: form.person, error: error.message }));
                }
                return go(`/marks?${new URLSearchParams({ week: form.week, saved: form.person })}`);
            }
        }
        if (req.method === 'GET') {
            if (url.pathname === '/dashboard') return go('/'); // the old address
            const pages = ['/', '/marks', '/more', '/history', '/pending', '/tasks', '/task', '/machines', '/charts', '/charts.csv', '/photo', '/whatsapp', '/pmt', '/sops', '/sop', '/work', '/push/latest'];
            if (!pages.includes(url.pathname)) return send(404, plainPage('Page not found'));
            if (!user) return send(200, loginPage());
            if (url.pathname === '/') return send(200, homePage(user));
            if (url.pathname === '/more') return send(200, morePage(user));
            if (url.pathname === '/marks') return send(200, marksPage(user, url.searchParams.get('week'), { show: url.searchParams.get('saved'), saved: url.searchParams.has('saved') }));
            if (url.pathname === '/tasks') return send(200, tasksPage(user, url.searchParams));
            if (url.pathname === '/machines') return send(200, machinesPage(user, url.searchParams.get('dept')));
            if (url.pathname === '/pmt') return send(200, pmtPage(user, url.searchParams.get('project')));
            if (url.pathname === '/push/latest') {
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
                return res.end(JSON.stringify(latestStart(user)));
            }
            if (url.pathname === '/sops') return canEditSops(user) ? send(200, sopsPage(user, url.searchParams.has('saved'))) : send(403, view('Only a TL, the MD, the GM or an Admin can change SOPs.', user));
            if (url.pathname === '/sop') {
                if (!canEditSops(user)) return send(403, view('Only a TL, the MD, the GM or an Admin can change SOPs.', user));
                const form = sopForm(user, url.searchParams.get('id'));
                return form ? send(200, form) : send(404, view('SOP not found.', user));
            }
            if (url.pathname === '/work') {
                const work = workPage(user, url.searchParams.get('id'), url.searchParams.get('sop'));
                return work ? send(200, work) : send(404, view('Task not found.', user));
            }
            if (url.pathname === '/charts.csv') {
                const file = reportCsv(user, url.searchParams.get('days'), url.searchParams.get('at'));
                res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.name}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
                return res.end(file.body);
            }
            if (url.pathname === '/charts') return send(200, reportsPage(user, url.searchParams.get('days'), url.searchParams.get('at'), url.searchParams.get('person'), url.searchParams.get('machine')));
            if (url.pathname === '/photo') return send(200, photoPage(user));
            if (url.pathname === '/whatsapp') {
                const chat = whatsappPage(user, url.searchParams);
                return chat ? send(200, chat) : send(403, view('Only a TL can open this page.', user));
            }
            if (url.pathname === '/task') {
                const one = taskPage(user, url.searchParams.get('id'), cameFrom(req));
                return one ? send(200, one) : send(404, view('Task not found.', user));
            }
            if (url.pathname === '/pending') {
                const pending = pendingPage(user);
                return pending ? send(200, pending) : send(403, view('Only a TL can open this page.', user));
            }
            const history = historyPage(user, url.searchParams.get('person'), /^\d{4}-\d\d-\d\d$/.test(url.searchParams.get('day') || '') ? url.searchParams.get('day') : null, ['day', 'week', 'month'].includes(url.searchParams.get('period')) ? url.searchParams.get('period') : 'day');
            return history ? send(200, history) : send(403, view('You cannot see this person.', user));
        }
        return send(404, plainPage('Page not found'));
    }

    const server = http.createServer((req, res) => {
        answer(req, res).catch((error) => {
            console.error('[Error]', error.message);
            if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain' });
            res.end('Something went wrong. Please try again.');
        });
    });
    server.notifyStarts = notifyStarts;
    return server;
}

module.exports = { createMarksServer };
