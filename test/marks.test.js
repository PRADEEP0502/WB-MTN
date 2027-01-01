'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseTeam, openMarks, weekWork, weekOf } = require('../src/marks');
const { createMarksServer } = require('../src/marks-web');
const { buildDashboard } = require('../src/dashboard');

const team = parseTeam({ VT: { tl: 'BOSS' }, RK: { tl: 'OTHER' }, BOSS: {}, OTHER: {}, CHIEF: { role: 'MD' }, ADMIN: { role: 'Admin' } });
const now = new Date(2026, 11, 16, 12, 0); // Wednesday
const week = '2026-12-14';
const at = (day, hour) => new Date(2026, 11, day, hour).toISOString();
const task = (text, from, due, done = null, status = done ? 'completed' : 'pending') => ({
    assignee: 'VT', task_text: text, assigned_at: from, due_date: due, completed_at: done, status,
});
const tasks = [
    task('old and finished before', at(8, 9), '2026-12-09', at(9, 9)),
    task('from last week, late', at(11, 9), '2026-12-12', at(14, 9)),
    task('on time', at(14, 9), '2026-12-15', at(14, 19)),
    { ...task('overdue', at(14, 9), '2026-12-15'), area: '6T mechine', started_at: at(16, 9), started_by: 'vt' },
    task('open <b>', at(16, 9), '2026-12-17'),
    task('deleted', at(14, 9), '2026-12-15', null, 'cancelled'),
].map((t, i) => ({ ...t, id: i + 1 }));

test('team.json mistakes are found', () => {
    assert.throws(() => parseTeam({ VT: { tl: 'X' } }), /not in the list/);
    assert.throws(() => parseTeam({ VT: { tl: 'VT' } }), /own TL/);
    assert.throws(() => parseTeam({ VT: { role: 'boss' } }), /MD or GM or Admin/);
    assert.throws(() => parseTeam({ VT: { role: 'MD', tl: 'A' }, A: {} }), /cannot have a TL/);
});

test('weeks start on Monday', () => {
    assert.equal(weekOf(new Date(2026, 11, 14)), week);
    assert.equal(weekOf(new Date(2026, 11, 20, 23)), week);
    assert.equal(weekOf(new Date(2026, 11, 21)), '2026-12-21');
});

test('the work of one week', () => {
    const w = weekWork(tasks, 'VT', week, now);
    assert.deepEqual([w.given, w.done, w.onTime, w.open, w.overdue], [3, 2, 1, 2, 1]);
    // Office hours only: 24 hours (Friday 9 am to Monday 9 am, no Sunday) and 10 hours.
    assert.equal(w.avgMs, ((24 + 10) / 2) * 3600000);
    // Looking back: the task that was finished on Monday was still open on Sunday.
    const last = weekWork(tasks, 'VT', '2026-12-07', now);
    assert.deepEqual([last.given, last.done, last.open, last.overdue], [2, 1, 1, 1]);
});

test('the dashboard numbers', () => {
    const d = buildDashboard(tasks, ['VT', 'BOSS'], now);
    const vt = d.rows[0];
    assert.deepEqual([vt.open, vt.overdue, vt.dueToday, vt.doneToday, vt.doneWeek, vt.onTimePct], [2, 1, 0, 0, 2, 67]);
    assert.equal(vt.avgMs, ((12 + 24 + 10) * 3600000) / 3);
    assert.deepEqual(d.rows[1], { person: 'BOSS', open: 0, overdue: 0, dueToday: 0, doneToday: 0, doneWeek: 0, onTimePct: null, avgMs: null });
    assert.deepEqual(d.overdue.map((t) => t.task_text), ['overdue']);
    assert.deepEqual([d.totals.open, d.totals.overdue, d.totals.onTimePct], [2, 1, 67]);
    assert.deepEqual(buildDashboard(tasks, ['RK'], now).rows[0].open, 0);
});

test('who can give which mark', () => {
    const marks = openMarks(team, ':memory:');
    const give = (by, person, mark, w = week) => marks.giveMark({ by, person, week: w, mark }, now);
    give('VT', 'VT', 9);
    give('VT', 'VT', '8');
    for (const bad of [0, 11, 7.5, '', 'x']) assert.throws(() => give('VT', 'VT', bad), /1 to 10/);
    assert.throws(() => give('OTHER', 'VT', 5), /cannot give/);
    assert.throws(() => give('VT', 'RK', 5), /cannot give/);
    assert.throws(() => give('BOSS', 'BOSS', 5), /cannot give/);
    assert.throws(() => give('VT', 'VT', 5, '2026-11-30'), /closed/);
    give('BOSS', 'VT', 6);
    assert.throws(() => give('VT', 'VT', 10), /already gave/);
    const given = marks.marksOf('VT')[week];
    assert.deepEqual([given.TM.mark, given.TL.mark], [8, 6]);
    marks.close();
});

test('the web page', async (t) => {
    const marks = openMarks(team, ':memory:');
    const pins = Object.fromEntries([...team.keys()].map((name) => [name, marks.newPin(name)]));
    const server = createMarksServer({ team, marks, readTasks: () => tasks, now: () => now });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => {
        server.close();
        marks.close();
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = (path, form, headers = {}) =>
        fetch(base + path, { method: 'POST', body: new URLSearchParams(form), headers, redirect: 'manual' });
    const logIn = async (name) => {
        const res = await post('/login', { name, pin: pins[name] });
        const cookie = res.headers.get('set-cookie').split(';')[0];
        return {
            cookie,
            get: async (path) => {
                const r = await fetch(base + path, { headers: { cookie } });
                return [r.status, await r.text()];
            },
            score: (form, headers) => post('/score', { week, ...form }, { cookie, ...headers }),
            self: (form) => post('/self', { week, ...form }, { cookie }),
        };
    };

    const loginBody = await (await fetch(base)).text();
    assert.equal(loginBody.includes('open &#60;b') || loginBody.includes('finished before'), false);
    assert.equal(loginBody.includes('BOSS'), false); // no names for strangers
    assert.match(await (await fetch(`${base}/tasks`)).text(), /Log in/);

    // Through an https address: login works, and the cookie is only for https.
    const host = new URL(base).host;
    const https = await post('/login', { name: ' vt ', pin: pins.VT }, { origin: `https://${host}` });
    assert.equal(https.status, 303);
    assert.match(https.headers.get('set-cookie'), /^wb_session=[0-9a-f]{64}; HttpOnly; SameSite=Lax; Max-Age=2592000; Path=\/; Secure$/);
    assert.equal((await post('/login', { name: 'VT', pin: pins.VT }, { origin: 'https://evil.test' })).status, 403);

    // Known and unknown names get the same answers, and both are blocked.
    for (const name of ['RK', 'nobody']) {
        for (let i = 0; i < 5; i++) assert.match(await (await post('/login', { name, pin: 'x' })).text(), /Wrong name or PIN/);
        assert.match(await (await post('/login', { name, pin: pins[name] || 'x' })).text(), /Too many wrong PINs/);
    }
    const vt = await logIn('VT');
    const boss = await logIn('BOSS');
    const other = await logIn('OTHER');

    // The auto parts: the TL ticks "correct" or changes them. Punctuality,
    // Ownership and Team work are given; the TM gives Ownership and Team work first.
    const parts = { punctuality: 12, ownership: 10, teamwork: 14, ok_duration: 'on', ok_sop: 'on', ok_rework: 'on', ok_communication: 'on' };
    assert.equal((await vt.score({ person: 'VT', ...parts })).status, 400); // not the TL
    assert.equal((await boss.score({ person: 'VT', ...parts, ownership: 16 })).status, 400);
    assert.equal((await boss.score({ person: 'VT', ...parts, ok_rework: '' })).status, 400); // not correct, no new mark
    assert.equal((await vt.self({ ownership: 11, teamwork: 13 })).status, 303);
    assert.match((await vt.get('/marks'))[1], /Ownership<i>TM \+ TL<\/i>[\s\S]*?<b>11<small>\/15/);
    assert.equal((await boss.score({ person: 'VT', ...parts, rework: 9, remark: '<script>x secret reason' })).status, 303);
    assert.equal((await vt.self({ ownership: 15, teamwork: 15 })).status, 400); // the TL gave them
    const [, bossHome] = await boss.get('/marks');
    assert.match(bossHome, /Rework<i>auto<\/i>[\s\S]*?<b>9<small>\/15[\s\S]*?changed by the TL/);
    assert.match(bossHome, /Ownership<i>TM \+ TL<\/i>[\s\S]*?<b>10<small>\/15[\s\S]*?The TM gave 11/);
    assert.match(bossHome, /Duration<i>auto/);
    assert.match(bossHome, /&#60;script&#62;x secret reason/);
    assert.match(bossHome, /open &#60;b&#62;/);
    assert.equal(bossHome.includes('<script'), false);
    assert.equal((await other.score({ person: 'VT', ...parts })).status, 400);
    assert.match((await boss.get(`/marks?week=${week}&saved=VT`))[1], /The marks are saved/);
    assert.equal((await boss.score({ person: 'VT', ...parts }, { origin: 'http://evil.test' })).status, 403);
    const vtHistory = (await boss.get('/history?person=VT'))[1];
    assert.match(vtHistory, /secret reason/);
    // The work VT started and completed, newest first.
    assert.match(vtHistory, /04 · overdue<\/span><small><b>Started<\/b> 16\.12\.26 9:00 AM · 6T machine[\s\S]*<b>Completed<\/b> 14\.12\.26 7:00 PM/);
    assert.match((await boss.get('/'))[1], /Working now: 1[\s\S]*pill started[\s\S]*9:00 AM by VT/);

    // MD and Admin see everybody and both marks, but give no marks.
    for (const name of ['CHIEF', 'ADMIN']) {
        const top = await logIn(name);
        const [, home] = await top.get('/marks');
        assert.match(home, /secret reason/);
        assert.equal(home.includes('action="/score"'), false);
        assert.equal(home.includes('My history'), false);
        assert.match((await top.get('/history?person=VT'))[1], /secret reason/);
        assert.match((await top.get('/'))[1], /href="\/task\?id=4"/);
        assert.equal((await top.get('/task?id=4'))[0], 200);
        assert.equal((await top.get('/pending'))[0], 200);
        assert.equal((await top.score({ person: 'VT', ...parts })).status, 400);
    }

    // The TM and other TLs do not see the TL mark.
    for (const path of ['/', '/marks', '/history?person=VT']) {
        const [status, body] = await vt.get(path);
        assert.equal(status, 200);
        assert.equal(body.includes('secret reason') || body.includes('changed by the TL') || body.includes('TL: correct'), false, path);
    }
    // After the TL gave every part, the TM sees the final total out of 100.
    const bossTotal = bossHome.match(/score-total"><b>([\d.]+)<\/b><span>\/ 100/)[1];
    assert.match((await vt.get('/marks'))[1], new RegExp(`score-total"><b>${bossTotal.replace('.', '\\.')}</b><span>/ 100<small>Final mark from your TL`));
    assert.equal((await other.get('/history?person=VT'))[0], 403);
    assert.equal((await vt.get('/history?person=RK'))[0], 403);

    // Only the TL can prepare the pending list. Tasks for later days are not in it.
    const [, pending] = await boss.get('/pending');
    assert.match(pending, /class="huge">1<\/b>/);
    assert.match(pending, /wa\.me\/\?text=\*Pending%20tasks%2016\.12\.26\*/);
    assert.match(pending, /1\. overdue \(target 15\.12\.26\)/);
    assert.equal((await vt.get('/pending'))[0], 403);

    // All tasks, one task, machines, charts and the photo preview.
    const [, all] = await boss.get('/tasks?days=all');
    assert.match(all, /5 tasks/);
    assert.match(all, /href="\/task\?id=4"/);
    assert.match(all, /Overdue 1 day</);
    const [, found] = await boss.get('/tasks?q=OPEN&status=open');
    assert.match(found, /1 task</);
    assert.match(found, /open &#60;b&#62;/);
    const [, late] = await boss.get('/tasks?status=overdue');
    assert.match(late, /1 task</);
    assert.match(late, /6T machine/);
    const [status4, one] = await boss.get('/task?id=4');
    assert.equal(status4, 200);
    assert.match(one, /6T machine/);
    assert.match(one, /pill overdue/);
    assert.equal((await other.get('/task?id=4'))[0], 404);
    assert.equal((await boss.get('/task?id=6'))[0], 404); // cancelled
    // First only the departments; All opens every machine.
    const [, closed] = await boss.get('/machines');
    assert.match(closed, /Press a department/);
    assert.doesNotMatch(closed, /class="mname"/);
    const [, machines] = await boss.get('/machines?dept=all');
    assert.match(machines, /6T machine/);
    assert.match(machines, /No machine/);
    const [, charts] = await boss.get('/charts');
    assert.match(charts, /<svg class="chart"/);
    assert.match(charts, /Wed: Given 1, Completed 0/);
    assert.match(charts, /This week/);
    assert.equal((await boss.get('/charts?days=91'))[0], 200);
    const [, lastMonth] = await boss.get('/charts?days=month&at=2026-11-05');
    assert.match(lastMonth, /Nov 2026/);
    assert.match(lastMonth, /days=month&[^"]*at=2026-10-01/); // last month
    assert.match(lastMonth, /days=month&[^"]*at=2026-12-01/); // next month
    const [, year] = await boss.get('/charts?days=year');
    assert.match(year, /This year/);
    assert.match(year, /Dec: Given 5, Completed 3/);
    assert.equal((await boss.get('/charts?days=constructor'))[0], 200);
    // One day, person by person: what each one completed, started and was given.
    const [, monday] = await boss.get('/charts?days=day&at=2026-12-14');
    assert.match(monday, /Who did what[\s\S]*href="\/history\?person=VT&day=2026-12-14&period=day">[\s\S]*?<b>VT<\/b><small>2 completed<\/small>[\s\S]*?Full details[\s\S]*Completed \(2\)[\s\S]*Late<\/span>[\s\S]*from last week, late[\s\S]*took[\s\S]*On time<\/span>[\s\S]*>on time</);
    assert.match(monday, /Nothing on this day: BOSS/);
    // A week: press a name to see that person's tasks of the week.
    const [, weekView] = await boss.get('/charts?days=week&at=2026-12-14');
    assert.match(weekView, /Who did what[\s\S]*Press a name[\s\S]*href="\/charts\?days=week&#38;at=2026-12-14&#38;person=VT#who"/);
    assert.equal(weekView.includes('person-day'), false);
    const [, weekVt] = await boss.get('/charts?days=week&at=2026-12-14&person=VT');
    assert.match(weekVt, /<b>VT<\/b><small>2 completed · 1 started · 1 not started[\s\S]*C 14\.12 7:00 PM/);
    assert.match((await boss.get('/history?person=VT&day=2026-12-14&period=week'))[1], /href="\/charts\?days=week&#38;at=2026-12-14#who"/);
    const [, vtPage] = await boss.get('/history?person=VT&day=2026-12-14');
    assert.match(vtPage, /href="\/charts\?days=day&#38;at=2026-12-14#who"[\s\S]*Reports[\s\S]*Completed, last 30 days[\s\S]*Pending now \(2\)/);
    const [, today] = await boss.get('/charts?days=day&at=2026-12-16&person=VT');
    assert.match(today, /1 started · 1 not started[\s\S]*Started \(1\)[\s\S]*overdue[\s\S]*so far[\s\S]*Given, not started \(1\)[\s\S]*open &#60;b&#62;/);
    assert.equal(/<script(?! src="\/app\/print-[0-9a-f]{10}\.js" defer><\/script>)/.test(charts), false); // only the print button's file
    // Reports: now, side by side, one machine, Excel and PDF.
    const [, report] = await boss.get('/charts?days=week&at=2026-12-14');
    assert.match(report, /href="\/charts\.csv\?days=week&#38;at=2026-12-14"[\s\S]*data-print[\s\S]*<h2>Now<\/h2>[\s\S]*<b>2<\/b>Pending[\s\S]*<b>1<\/b>Overdue[\s\S]*Most overdue: <a[^>]*>VT 1<\/a>/);
    assert.match(report, /<h2>Compare<\/h2>[\s\S]*<th class="n">Mark<\/th>[\s\S]*<th><a[^>]*>VT<\/a><\/th><td class="n">[\s\S]*?<td class="n bad">1<\/td><td class="n"><b>[\d.]+<\/b>\*?<\/td>/);
    const [, machineWeek] = await boss.get('/charts?days=week&at=2026-12-14&machine=6T%20machine');
    assert.match(machineWeek, /id="machine"[\s\S]*<b>6T machine<\/b><small>0 completed in this week · 1 pending now[\s\S]*Pending now \(1\)[\s\S]*overdue/);
    assert.equal((await boss.get('/charts?days=week&at=2026-12-14&machine=nothing'))[0], 200);
    const csv = await fetch(`${base}/charts.csv?days=week&at=2026-12-14`, { headers: { cookie: boss.cookie } });
    assert.match(csv.headers.get('content-disposition'), /attachment; filename="report-week-2026-12-14\.csv"/);
    const csvBytes = Buffer.from(await csv.arrayBuffer());
    assert.deepEqual([...csvBytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]); // so Excel reads it as UTF-8
    const csvText = csvBytes.toString('utf8').slice(1);
    assert.match(csvText, /^Report: This week/);
    assert.match(csvText, /\r\nPerson,Given,Completed,On time,Late,On time %,Average time,Rework,Pending now,Overdue now,Mark \(week of 14\.12\.26\),Mark final\r\nVT,/);
    assert.match(csvText, /Pending now,ID,Task[\s\S]*"open <b>"|Pending now,ID,Task[\s\S]*open <b>/);
    const printJs = report.match(/src="(\/app\/print-[0-9a-f]{10}\.js)"/)[1];
    assert.match(await (await fetch(base + printJs)).text(), /window\.print\(\)/);
    const [, photoPage] = await boss.get('/photo');
    assert.match(photoPage, /PENDING_PHOTO_GROUP is empty/);
    assert.match(photoPage, /class="no">\d\d</); // the task ID, not 1, 2, 3
    assert.match(photoPage, /open &lt;b&gt;/); // target is tomorrow: also in the photo
    assert.match(photoPage, />Tomorrow</);

    // The TL sees the team on Home. Others see only themselves.
    const [dashStatus, dash] = await boss.get('/');
    assert.equal(dashStatus, 200);
    assert.match(dash, /person=VT/);
    assert.match(dash, /Overdue: 1</);
    assert.match(dash, /http-equiv="refresh"/);
    assert.equal((await other.get('/'))[1].includes('VT'), false);
    assert.match((await boss.get('/dashboard'))[1], /Overdue: 1</); // the old address still works
    assert.match((await boss.get('/more'))[1], /Pending tasks/);

    // The phone can read the icons and the manifest before logging in.
    const manifest = await (await fetch(`${base}/manifest.webmanifest`)).json();
    assert.deepEqual([manifest.name, manifest.display], ['PMI - MTN', 'standalone']);
    for (const { src } of [...manifest.icons, { src: '/apple-touch-icon.png' }]) {
        const icon = await fetch(base + src);
        assert.deepEqual([icon.status, icon.headers.get('content-type')], [200, 'image/png'], src);
    }

    // A login is in the file, so it stays after a restart. Log out and a new PIN end it.
    const again = createMarksServer({ team, marks, readTasks: () => tasks, now: () => now });
    await new Promise((resolve) => again.listen(0, '127.0.0.1', resolve));
    t.after(() => again.close());
    const login = await post('/login', { name: 'BOSS', pin: pins.BOSS });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const home = async () => (await fetch(`http://127.0.0.1:${again.address().port}/`, { headers: { cookie } })).text();
    assert.match(await home(), /Good afternoon/);
    await post('/logout', {}, { cookie });
    assert.match(await home(), /name="pin"/);
    marks.newPin('OTHER');
    assert.match((await other.get('/'))[1], /name="pin"/);

    // After 5 wrong PINs even the right PIN is refused for some time.
    for (let i = 0; i < 5; i++) assert.equal((await post('/login', { name: 'RK', pin: 'bad' })).status, 401);
    assert.match(await (await post('/login', { name: 'RK', pin: pins.RK })).text(), /Too many/);
});

test('machines, task search and chart numbers', () => {
    const insights = require('../src/insights');
    const { niceMax } = require('../src/charts');
    const areas = [{ name: 'STENTER -1', section: 'FINISHING' }, { name: '6T', section: 'SOFTFLOW' }];
    const groups = insights.machineGroups(tasks, ['VT'], now, areas);
    assert.equal(groups.length, 12); // every department, also without machines
    assert.deepEqual(groups.filter((g) => g.rows.length).map((g) => [g.category, g.open, g.overdue, g.rows.map((r) => r.name)]),
        [['Dyeing', 1, 1, ['6T machine']], ['Finishing', 0, 0, ['Stenter 1']], ['Others', 1, 0, ['No machine']]]);
    const places = insights.machineGroups([], ['VT'], now, [{ name: 'TANK 1', section: 'TANK SIDE' }, { name: 'DMS WORK', section: 'DMS' }]);
    assert.deepEqual(places.filter((g) => g.rows.length).map((g) => g.category), ['Tank Side', 'Others']);
    assert.deepEqual(['24.07.26 6T machine', 'A mechine', 'SLIT OPEN-2', 'OIL BOILER', 'DMS WORK', 'MTN'].map(insights.machineName),
        ['6T machine', 'A machine', 'Slit Open 2', 'Oil Boiler', 'DMS Work', 'MTN']);
    const f = (q) => insights.readFilters(new URLSearchParams(q), ['VT']);
    assert.deepEqual(f('status=bad&days=5&person=X'), { q: '', person: '', area: '', status: 'all', days: '30' });
    const find = (q) => insights.findTasks(tasks, ['VT'], f(q), now).rows.map((t) => t.task_text);
    assert.deepEqual(find('status=done&days=7'), ['on time', 'from last week, late']);
    assert.deepEqual(find('status=done&days=all').length, 3);
    assert.deepEqual(find('area=6T mechine'), ['overdue']);
    assert.deepEqual(find('area=6T machine'), ['overdue']); // written in another way
    assert.deepEqual(find('area=No machine&status=open'), ['open <b>']);
    // This week: Monday 14 to Sunday 20. The days after today are empty.
    const d = insights.reportData(tasks, ['VT', 'RK'], now, 'week', areas);
    assert.equal(d.bars.length, 7);
    assert.deepEqual(d.bars[0], { from: '2026-12-14', label: 'Mon', future: false, sunday: false, given: 2, done: 2, onTime: 1, late: 1 });
    assert.deepEqual([d.bars[6].sunday, d.bars[6].future], [true, true]);
    assert.deepEqual([d.name, d.given, d.done, d.onTimePct, d.doneBefore, d.previousAt, d.nextAt], ['This week', 3, 2, 50, 1, '2026-12-07', null]);
    const lastWeek = insights.reportData(tasks, ['VT', 'RK'], now, 'week', areas, '2026-12-09');
    assert.deepEqual([lastWeek.name, lastWeek.done, lastWeek.nextAt], ['Week from 07.12.26', 1, '2026-12-14']);
    const month = insights.reportData(tasks, ['VT', 'RK'], now, 'month', areas);
    assert.deepEqual([month.name, month.bars.length, month.done, month.bars.reduce((s, b) => s + b.done, 0)], ['This month', 31, 3, 3]);
    const year = insights.reportData(tasks, ['VT', 'RK'], now, 'year', areas);
    assert.deepEqual([year.bars.length, year.bars[11].label, year.bars[11].done, year.given], [12, 'Dec', 3, 5]);
    assert.equal(insights.reportData(tasks, ['VT'], now, '7', areas).period, 'week'); // the old address
    assert.deepEqual(month.persons.map((p) => [p.name, p.done, p.onTimePct]), [['VT', 3, 67]]);
    assert.deepEqual(niceMax(0), { top: 4, step: 1 });
    assert.deepEqual(niceMax(7), { top: 8, step: 2 });
    assert.deepEqual(niceMax(37), { top: 40, step: 10 });
});

test('credit goes to the team member who finished the task', (t) => {
    const before = process.env.SENDER_NAMES;
    t.after(() => { process.env.SENDER_NAMES = before ?? ''; });
    process.env.SENDER_NAMES = 'Boy 1=Gobinath';
    const { creditTasks, teamMember } = require('../src/credit');
    const { taskMs } = require('../src/parse');
    const people = ['PandiyaRajan', 'Adaikala Raj', 'Srinivasan', 'Meenakshi Sundaram', 'Gobinath'];
    assert.deepEqual(['adaikalaraj. A', 'pandia rajan', 'Srinivasan Marimuthu', 'Meenachi Sundaram', 'Pradeep', 'Raj', '919000000000', null].map((n) => teamMember(n, people)),
        ['Adaikala Raj', 'PandiyaRajan', 'Srinivasan', 'Meenakshi Sundaram', null, null, null, null]);
    assert.equal(teamMember('BOY 1', people), 'Gobinath');
    const row = { status: 'completed', assignee: 'Meenakshi Sundaram', assigned_at: at(14, 9), started_at: at(14, 15), completed_at: at(14, 17) };
    const who = (started_by, completed_by, status = 'completed') => creditTasks([{ ...row, started_by, completed_by, status }], people)[0];
    assert.equal(who('adaikalaraj. A', 'adaikalaraj. A').assignee, 'Adaikala Raj');
    assert.equal(who('adaikalaraj. A', 'pandia rajan').assignee, 'PandiyaRajan');
    assert.equal(who('adaikalaraj. A', 'Boss').assignee, 'Adaikala Raj');
    assert.equal(who('Boss', 'Boss').assignee, 'Other person');
    assert.equal(who('adaikalaraj. A', null, 'pending').assignee, 'Meenakshi Sundaram');
    assert.equal(who('adaikalaraj. A', 'adaikalaraj. A').given_to, 'Meenakshi Sundaram');
    // Two people sent S and C: both did the work, both get the full credit in the marks.
    const both = { ...row, due_date: '2026-12-14', started_by: 'adaikalaraj. A', helpers: '["pandia rajan","Boss"]', completed_by: 'adaikalaraj. A' };
    const together = creditTasks([{ ...both, finishers: '["pandia rajan"]' }], people)[0];
    // Only one sent C: only that one. A task from before this (no finishers): all who sent S.
    assert.deepEqual(creditTasks([{ ...both, finishers: '[]' }], people)[0].with, []);
    assert.deepEqual(creditTasks([both], people)[0].with, ['PandiyaRajan']);
    // The helper sent C first: the starter gets it only by sending C too.
    const helperFirst = { ...both, completed_by: 'pandia rajan', finishers: '[]' };
    assert.equal(creditTasks([helperFirst], people)[0].assignee, 'PandiyaRajan');
    assert.deepEqual(creditTasks([helperFirst], people)[0].with, []);
    assert.deepEqual(creditTasks([{ ...helperFirst, finishers: '["adaikalaraj. A"]' }], people)[0].with, ['Adaikala Raj']);
    assert.equal(together.assignee, 'Adaikala Raj');
    assert.deepEqual(together.with, ['PandiyaRajan']);
    assert.deepEqual(who('adaikalaraj. A', 'adaikalaraj. A').with, []);
    for (const person of ['Adaikala Raj', 'PandiyaRajan']) assert.equal(weekWork([together], person, '2026-12-14', new Date(at(20, 9))).done, 1, person);
    assert.equal(weekWork([together], 'Srinivasan', '2026-12-14', new Date(at(20, 9))).done, 0);
    // Reports, Team: the task done together counts for both.
    const teamRows = require('../src/insights').reportData([together], people, new Date(at(16, 12)), 'week').persons;
    assert.deepEqual(teamRows.map((r) => [r.name, r.done]), [['Adaikala Raj', 1], ['PandiyaRajan', 1]]);
    // The problem came back: the first work gives no credit, only the rework part counts it.
    const first = { ...row, id: 1, due_date: '2026-12-14', started_by: 'Srinivasan', completed_by: 'Srinivasan' };
    const again = { ...row, id: 2, due_date: '2026-12-16', rework_from: 1, started_by: 'Gobinath', completed_by: 'Gobinath', assigned_at: at(15, 9), completed_at: at(15, 10) };
    const chain = creditTasks([first, again], people);
    assert.deepEqual(chain.map((x) => x.cameBack), [true, false]);
    const sri = weekWork(chain, 'Srinivasan', '2026-12-14', new Date(at(20, 9)));
    assert.deepEqual([sri.done, sri.rework.length], [0, 1]);
    assert.equal(weekWork(chain, 'Gobinath', '2026-12-14', new Date(at(20, 9))).done, 1);
    assert.equal(taskMs(row), 2 * 3600000); // from the start, not from 9 am
    // Night shift and Sunday shift count in full; a long wait counts office hours only.
    const night = { assigned_at: at(14, 9), started_at: '2026-12-14T22:00:00', completed_at: '2026-12-15T01:00:00' };
    assert.equal(taskMs(night), 3 * 3600000);
    const sunday = { assigned_at: '2026-12-13T09:00:00', completed_at: '2026-12-13T13:30:00' }; // a Sunday
    assert.equal(taskMs(sunday), 4.5 * 3600000);
    const waited = { assigned_at: '2026-12-14T19:00:00', completed_at: '2026-12-15T09:00:00' };
    assert.equal(taskMs(waited), 2 * 3600000);
    // Without S: given in the evening and done in the morning waited the night.
    const overnight = { assigned_at: '2026-12-21T19:29:00', completed_at: '2026-12-22T07:22:00' };
    assert.equal(taskMs(overnight), 31 * 60000);
    const nightOnly = { assigned_at: '2026-12-21T22:00:00', completed_at: '2026-12-21T23:30:00' };
    assert.equal(taskMs(nightOnly), 1.5 * 3600000);
});

test('the WhatsApp page shows each message and what the bot did', async (t) => {
    const marks = openMarks(team, ':memory:');
    const pins = Object.fromEntries([...team.keys()].map((name) => [name, marks.newPin(name)]));
    const sent = (h) => new Date(2026, 11, 16, h).toISOString();
    const message = (id, h, body, notes, kind = 'text') => ({ group_id: 'g', wa_msg_id: id, group_name: 'L3', sent_at: sent(h), sender: 'Sri', kind, body, notes: JSON.stringify(notes) });
    const messages = [
        message('m1', 9, 'fix 6T <pump>', []),
        message('m2', 10, '04s', ['[ID] 04 started by Sri: overdue']),
        message('m3', 11, 's', ['[Reply] "s" from Sri is not a reply to a known task (it answers: "old work"). Send ID + s, for example 07s']),
        message('v1', 11, '', [], 'voice'),
        message('m4', 12, 'good morning', ['[Text] Not a task, ignored: "good morning"']),
        { ...message('m0', 9, 'yesterday work', []), sent_at: new Date(2026, 11, 15, 9).toISOString() },
    ].reverse();
    const voices = [{ group_id: 'g', wa_msg_id: 'v1', status: 'new', tries: 2, answer: null }];
    const rows = tasks.map((x) => (x.id === 1 ? { ...x, group_id: 'g', wa_msg_id: 'm1' } : x));
    const server = createMarksServer({ team, marks, readTasks: () => rows, readMessages: () => ({ messages, voices }), now: () => now });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => {
        server.close();
        marks.close();
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    const as = async (name, path) => {
        const res = await fetch(`${base}/login`, { method: 'POST', body: new URLSearchParams({ name, pin: pins[name] }), redirect: 'manual' });
        const r = await fetch(base + path, { headers: { cookie: res.headers.get('set-cookie').split(';')[0] } });
        return [r.status, await r.text()];
    };
    const [status, page] = await as('BOSS', '/whatsapp');
    assert.equal(status, 200);
    assert.match(page, /fix 6T &#60;pump&#62;/);
    assert.match(page, /k-made[\s\S]*Task made:[\s\S]*href="\/task\?id=1">01 completed/);
    assert.match(page, /k-action[\s\S]*Task 04 started[\s\S]*href="\/task\?id=4">04 started/);
    assert.match(page, /k-bad[\s\S]*the task is not known \(it answers: &#34;old work&#34;\)/);
    assert.match(page, /k-wait[\s\S]*Waiting for Gemini to read it \(tried 2 times\)/);
    assert.match(page, /Not a work message, so no task/);
    assert.equal(page.includes('yesterday work'), false);
    assert.match(page, /<b>5<\/b>Messages/);
    assert.match(page, /<b>2<\/b>Need a look/);
    const look = (await as('BOSS', '/whatsapp?show=look'))[1];
    assert.equal(look.includes('good morning'), false);
    assert.match((await as('BOSS', '/whatsapp?day=yesterday'))[1], /yesterday work/);
    assert.match((await as('CHIEF', '/more'))[1], /href="\/whatsapp"/);
    assert.equal((await as('VT', '/whatsapp'))[0], 403);
});

test('weekly mark: 7 parts out of 100', () => {
    const { weekScore, TOTAL } = require('../src/marks');
    const H = 3600000;
    const work = {
        list: [{ id: 1, done: true, ms: 1 * H, started: true }, { id: 2, done: true, ms: 6 * H, started: false }, { done: false }],
        done: 2, onTime: 1, overdue: 1, rework: [{ no: '05-1' }],
    };
    const sopDone = (id) => id === 1;
    const value = (score) => Object.fromEntries(score.parts.map((p) => [p.key, p.value]));
    // Nothing given: the auto parts count as they are. Duration (1 + 0.5) / 2 of 15,
    // SOP 1 of 2, Rework 15 - 5, Communication 1 of 2 with S.
    const none = weekScore(work, null, sopDone);
    assert.deepEqual(value(none), { duration: 11.3, punctuality: null, sop: 7.5, rework: 10, ownership: null, teamwork: null, communication: 5 });
    assert.deepEqual([none.total, none.complete], [33.8, false]);
    // The TL mark is the final one.
    const given = {
        TL: { duration: { value: 11.3, ok: 1 }, punctuality: { value: 12 }, sop: { value: 7.5, ok: 1 }, rework: { value: 9, ok: 0 }, ownership: { value: 10 }, teamwork: { value: 14 }, communication: { value: 5, ok: 1 } },
        TM: { ownership: { value: 11 }, teamwork: { value: 13 } },
        remark: 'ok',
    };
    const score = weekScore(work, given, sopDone);
    assert.deepEqual(value(score), { duration: 11.3, punctuality: 12, sop: 7.5, rework: 9, ownership: 10, teamwork: 14, communication: 5 });
    assert.deepEqual([score.total, score.complete, score.parts.find((p) => p.key === 'ownership').tm], [68.8, true, 11]);
    assert.equal(TOTAL, 100);
});
