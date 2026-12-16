'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseTeam, openMarks, weekWork, weekOf } = require('../src/marks');
const { createMarksServer } = require('../src/marks-web');
const { buildDashboard } = require('../src/dashboard');

const team = parseTeam({ VT: { tl: 'BOSS' }, RK: { tl: 'OTHER' }, BOSS: {}, OTHER: {} });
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
    task('overdue', at(14, 9), '2026-12-15'),
    task('open <b>', at(16, 9), '2026-12-17'),
    task('deleted', at(14, 9), '2026-12-15', null, 'cancelled'),
];

test('team.json mistakes are found', () => {
    assert.throws(() => parseTeam({ VT: { tl: 'X' } }), /not in the list/);
    assert.throws(() => parseTeam({ VT: { tl: 'VT' } }), /own TL/);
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
    assert.deepEqual(d.overdue, [{ person: 'VT', text: 'overdue', dueDate: '2026-12-15', daysLate: 1 }]);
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
            get: async (path) => {
                const r = await fetch(base + path, { headers: { cookie } });
                return [r.status, await r.text()];
            },
            mark: (form, headers) => post('/mark', { week, ...form }, { cookie, ...headers }),
        };
    };

    assert.equal((await (await fetch(base)).text()).includes('overdue'), false);
    const vt = await logIn('VT');
    const boss = await logIn('BOSS');
    const other = await logIn('OTHER');

    assert.equal((await vt.mark({ person: 'VT', mark: 9, remark: '<script>x' })).status, 303);
    const [, bossHome] = await boss.get('/');
    assert.match(bossHome, /9 \/ 10/);
    assert.match(bossHome, /&#60;script&#62;x/);
    assert.match(bossHome, /open &#60;b&#62;/);
    assert.equal(bossHome.includes('<script'), false);

    assert.equal((await boss.mark({ person: 'VT', mark: 4, remark: 'secret reason' })).status, 303);
    assert.equal((await other.mark({ person: 'VT', mark: 1 })).status, 400);
    assert.equal((await boss.mark({ person: 'VT', mark: 1 }, { origin: 'http://evil.test' })).status, 403);
    assert.match((await boss.get('/history?person=VT'))[1], /secret reason/);

    // The TM and other TLs do not see the TL mark.
    for (const path of ['/', '/history?person=VT']) {
        const [status, body] = await vt.get(path);
        assert.equal(status, 200);
        assert.equal(body.includes('secret reason') || body.includes('4 / 10'), false, path);
    }
    assert.equal((await other.get('/history?person=VT'))[0], 403);
    assert.equal((await vt.get('/history?person=RK'))[0], 403);

    // Only the TL can prepare the pending list. Tasks for later days are not in it.
    const [, pending] = await boss.get('/pending');
    assert.match(pending, /Pending tasks: 1</);
    assert.match(pending, /wa\.me\/\?text=\*Pending%20tasks%2016\.12\.26\*/);
    assert.match(pending, /1\. overdue \(target 15\.12\.26\)/);
    assert.equal((await vt.get('/pending'))[0], 403);

    // The TL sees the team on the dashboard. Others see only themselves.
    const [dashStatus, dash] = await boss.get('/dashboard');
    assert.equal(dashStatus, 200);
    assert.match(dash, /<td>VT<\/td>/);
    assert.match(dash, /Overdue: 1</);
    assert.match(dash, /http-equiv="refresh"/);
    assert.equal((await other.get('/dashboard'))[1].includes('<td>VT</td>'), false);

    // After 5 wrong PINs even the right PIN is refused for some time.
    for (let i = 0; i < 5; i++) assert.equal((await post('/login', { name: 'RK', pin: 'bad' })).status, 401);
    assert.match(await (await post('/login', { name: 'RK', pin: pins.RK })).text(), /Too many/);
});
