'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHrms, countWeek, punctualityOf } = require('../src/hrms');
const { parseTeam, weekScore, weekWork } = require('../src/marks');

const rows = [
    { date: '2026-12-14', ticket: '1234', late_min: 0, status: '' },
    { date: '2026-12-15', ticket: '1234', late_min: 12, status: '' },
    { date: '2026-12-16', ticket: '1234', late_min: 0, status: 'ABSENT' },
    { date: '2026-12-17', ticket: '1234', late_min: 5, status: 'INCOMPLETE' }, // a punch is missing: late, not absent
    { date: '2026-12-21', ticket: '1234', late_min: 30, status: '' }, // the next week
    { date: '2026-12-15', ticket: '999', late_min: 50, status: '' }, // somebody else
];

test('HRMS: late and absent days of one week, and the Punctuality mark', () => {
    const count = countWeek(rows, '1234', '2026-12-14');
    assert.deepEqual(count, { days: 4, late: 2, absent: 1, lateDays: ['2026-12-15', '2026-12-17'], absentDays: ['2026-12-16'] });
    assert.equal(countWeek(rows, '1234', '2026-12-07'), null); // no day in the HRMS
    assert.deepEqual(punctualityOf(count, 15), { value: 10, why: 'HRMS, 4 days: 2 late, 1 absent (1 less each late, 3 each absent)' });
    assert.equal(punctualityOf({ days: 6, late: 3, absent: 5 }, 15).value, 0); // never below 0
});

test('HRMS: read from HRMS_URL, only our tickets; Punctuality becomes auto', async () => {
    const team = parseTeam({ VT: { tl: 'BOSS', hrms: 1234 }, RK: { tl: 'BOSS' }, BOSS: {} });
    const asked = [];
    const sent = [];
    const hrms = createHrms({
        url: 'http://hrms.test/', user: 'admin', password: 'pw', team, now: () => new Date(2026, 11, 17, 10),
        fetchJson: async (address, headers) => { asked.push(address); sent.push(headers); return { records: rows }; },
    });
    assert.equal(hrms.on, true);
    await hrms.start();
    assert.deepEqual(asked, ['http://hrms.test/api/records?from=2026-12-07&to=2026-12-17']);
    assert.deepEqual(sent, [{ Authorization: `Basic ${Buffer.from('admin:pw').toString('base64')}` }]); // the HRMS sign-in
    assert.equal(hrms.weekOf('VT', '2026-12-14').late, 2);
    assert.equal(hrms.weekOf('RK', '2026-12-14'), null); // no ticket in team.json
    assert.equal(createHrms({ url: '', team }).on, false);
    // The HRMS cannot be reached: nothing breaks, it says so once.
    const said = [];
    const down = createHrms({ url: 'http://x', team, fetchJson: async () => { throw new Error('refused'); }, log: (m) => said.push(m) });
    await down.start();
    assert.equal(down.weekOf('VT', '2026-12-14'), null);
    assert.deepEqual(said, ['[HRMS] Attendance not read: refused']);

    const work = weekWork([], 'VT', '2026-12-14', new Date(2026, 11, 17, 10));
    const part = (score) => score.parts.find((p) => p.key === 'punctuality');
    const withHrms = weekScore(work, null, () => false, hrms.weekOf('VT', '2026-12-14'));
    assert.deepEqual([part(withHrms).how, part(withHrms).auto, part(withHrms).value], ['auto', true, 10]);
    assert.match(part(withHrms).why, /^HRMS, 4 days: 2 late, 1 absent .* · TL has not checked it$/);
    const without = weekScore(work, null, () => false, null);
    assert.deepEqual([part(without).how, part(without).value], ['tl', null]);
    // The TL changed it: the TL mark is final.
    const changed = weekScore(work, { TL: { punctuality: { value: 12, ok: 0 } }, TM: {} }, () => false, hrms.weekOf('VT', '2026-12-14'));
    assert.deepEqual([part(changed).value, part(changed).autoValue], [12, 10]);
});

test('HRMS: the TL ticks the Punctuality from the HRMS as correct', async (t) => {
    const { openMarks } = require('../src/marks');
    const { createMarksServer } = require('../src/marks-web');
    const team = parseTeam({ VT: { tl: 'BOSS', hrms: '1234' }, BOSS: {} });
    const marks = openMarks(team, ':memory:');
    const pin = marks.newPin('BOSS');
    const now = new Date(2026, 11, 17, 10);
    const attendance = (person, week) => (person === 'VT' ? countWeek(rows, '1234', week) : null);
    const server = createMarksServer({ team, marks, readTasks: () => [], now: () => now, attendance });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => { server.close(); marks.close(); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = (path, form, headers = {}) => fetch(base + path, { method: 'POST', body: new URLSearchParams(form), headers, redirect: 'manual' });
    const cookie = (await post('/login', { name: 'BOSS', pin })).headers.get('set-cookie').split(';')[0];
    const page = await (await fetch(`${base}/marks`, { headers: { cookie } })).text();
    assert.match(page, /name="ok_punctuality"[^>]*>[^<]*<span>Punctuality: auto <b>10<\/b>\/15 is correct/);
    const ticks = { ok_duration: 'on', ok_sop: 'on', ok_rework: 'on', ok_communication: 'on', ok_punctuality: 'on', ownership: 10, teamwork: 10 };
    assert.equal((await post('/score', { week: '2026-12-14', person: 'VT', ...ticks }, { cookie })).status, 303);
    assert.deepEqual([marks.partsOf('VT')['2026-12-14'].TL.punctuality.value, marks.partsOf('VT')['2026-12-14'].TL.punctuality.ok], [10, 1]);
});
