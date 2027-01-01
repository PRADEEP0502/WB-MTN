'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { findSop, stepsFrom, SAMPLE_SOPS } = require('../src/sop');
const { parseTeam, openMarks } = require('../src/marks');
const { createMarksServer } = require('../src/marks-web');
const { loadKeys, vapidHeader } = require('../src/push');

const sops = SAMPLE_SOPS.map((s, i) => ({ ...s, id: i + 1 }));

test('SOP: the one with the most keyword words fits the task', () => {
    const title = (text, machine) => findSop({ task_text: text, machine }, sops)?.title;
    assert.equal(title('Steam trap leaking near the dryer', 'Dryer'), 'Steam trap (sample)');
    assert.equal(title('Dosing pump not working', 'S1'), 'Pump (sample)');
    assert.equal(title('Padder air regulator problem', 'Stenter 1'), 'Padder and air cylinder (sample)');
    assert.equal(title('Change the tube light', 'Office'), 'General work (sample)');
    assert.equal(title('Pumps are noisy', ''), 'Pump (sample)'); // plural
    assert.equal(findSop({ task_text: 'x' }, []), null);
    assert.deepEqual(stepsFrom('1. Close the valve\n- Clean it\n\n  3) Open  '), ['Close the valve', 'Clean it', 'Open']);
});

test('push: the VAPID header is signed with the key of the server', () => {
    const keys = loadKeys(null);
    const header = vapidHeader('https://fcm.googleapis.com/fcm/send/abc', keys);
    const [head, body, sig] = /t=([^,]+)/.exec(header)[1].split('.');
    const spki = Buffer.concat([Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex'), Buffer.from(keys.publicKey, 'base64url')]);
    const pub = crypto.createPublicKey({ key: spki, format: 'der', type: 'spki' });
    assert.ok(crypto.verify('sha256', Buffer.from(`${head}.${body}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
    assert.equal(JSON.parse(Buffer.from(body, 'base64url').toString()).aud, 'https://fcm.googleapis.com');
    assert.match(header, new RegExp(`k=${keys.publicKey}$`));
});

test('app: SOP, ticks, complete only with every step ticked, notifications', async (t) => {
    const team = parseTeam({ VT: { tl: 'BOSS' }, RK: { tl: 'BOSS' }, BOSS: {}, CHIEF: { role: 'MD' } });
    const marks = openMarks(team, ':memory:');
    const pins = Object.fromEntries([...team.keys()].map((name) => [name, marks.newPin(name)]));
    const now = new Date(2026, 11, 30, 10, 0);
    const rows = [
        { id: 41, status: 'pending', assignee: 'VT', task_text: 'Dosing pump not working', assigned_at: new Date(2026, 11, 30, 8).toISOString(), due_date: '2026-12-31', started_at: new Date(2026, 11, 30, 9, 50).toISOString(), started_by: 'VT', helpers: '["RK"]', machine: 'S1' },
        { id: 42, status: 'pending', assignee: 'RK', task_text: 'Fix the door', assigned_at: new Date(2026, 11, 30, 8).toISOString(), due_date: '2026-12-31' },
    ];
    const completed = [];
    const pushed = [];
    const server = createMarksServer({
        team, marks, readTasks: () => rows, now: () => now,
        completeTask: async (id, by) => { completed.push([id, by]); return { ok: true }; },
        pushKeys: loadKeys(null),
        sendPush: async (sub) => { pushed.push(sub.endpoint); return sub.endpoint.endsWith('/gone') ? 'gone' : 'ok'; },
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => { server.close(); marks.close(); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const logIn = async (name) => {
        const res = await fetch(`${base}/login`, { method: 'POST', body: new URLSearchParams({ name, pin: pins[name] }), redirect: 'manual' });
        const cookie = res.headers.get('set-cookie').split(';')[0];
        return {
            get: async (path) => { const r = await fetch(base + path, { headers: { cookie } }); return [r.status, await r.text()]; },
            post: (path, form) => fetch(base + path, { method: 'POST', body: new URLSearchParams(form), headers: { cookie }, redirect: 'manual' }),
        };
    };

    // SOPs: a TL or the MD changes them, a team member cannot.
    const vt = await logIn('VT');
    const boss = await logIn('BOSS');
    assert.equal((await vt.get('/sops'))[0], 403);
    assert.equal((await vt.post('/sop', { title: 'x', steps: 'a' })).status, 403);
    assert.match((await boss.get('/sops'))[1], /Pump \(sample\)/);
    assert.equal((await boss.post('/sop', { title: 'Dosing pump', keywords: 'dosing pump', steps: 'Stop the pump\nClean the valve' })).status, 303);
    const mine = marks.sops().find((s) => s.title === 'Dosing pump');
    // The sample pump SOP is replaced by the real one.
    const sample = marks.sops().find((s) => s.title === 'Pump (sample)');
    await boss.post('/sop/delete', { id: sample.id }); // without the tick: kept
    assert.ok(marks.sop(sample.id));
    assert.equal((await boss.post('/sop/delete', { id: sample.id, sure: 'on' })).status, 303);
    assert.equal(marks.sop(sample.id), undefined);
    assert.deepEqual(mine.steps, ['Stop the pump', 'Clean the valve']);
    assert.match((await boss.post('/sop', { title: '', steps: '' }).then((r) => r.text())), /Write a name/);

    // The work page opens the SOP that fits.
    const [, work] = await vt.get('/work?id=41');
    assert.match(work, /Dosing pump<\/h2>/);
    assert.match(work, /name="step1"/);
    // One step ticked: not completed.
    const half = await vt.post('/work', { id: 41, sop: mine.id, step0: 'on', do: 'complete' });
    assert.equal(half.status, 400);
    assert.match(await half.text(), /Tick all 2 steps first. Ticked: 1/);
    assert.deepEqual(completed, []);
    assert.match((await vt.get('/work?id=41'))[1], /name="step0" checked/); // the tick is kept
    // Every step ticked: the bot completes it, for the person who did it.
    const full = await vt.post('/work', { id: 41, sop: mine.id, step0: 'on', step1: 'on', do: 'complete' });
    assert.equal(full.status, 303);
    assert.deepEqual(completed, [[41, 'VT']]);
    // Not started: no Complete.
    const rk = await logIn('RK');
    assert.match((await rk.get('/work?id=42'))[1], /First send 42s/);
    assert.equal((await vt.get('/work?id=42'))[0], 404); // not VT's task

    // Notifications: the phones of everybody who sent S, once.
    assert.equal((await vt.post('/push/subscribe', { sub: JSON.stringify({ endpoint: 'https://push.example/vt' }) })).status, 200);
    assert.equal((await vt.post('/push/subscribe', { sub: '{"endpoint":"http://bad"}' })).status, 400);
    marks.addPush('RK', { endpoint: 'https://push.example/gone' });
    assert.equal(await server.notifyStarts(), 1);
    assert.deepEqual(pushed.sort(), ['https://push.example/gone', 'https://push.example/vt']);
    assert.equal(marks.hasPush('RK'), false); // the phone left: removed
    assert.equal(await server.notifyStarts(), 0); // not again
    const latest = JSON.parse((await vt.get('/push/latest'))[1]);
    assert.deepEqual([latest.title, latest.url], ['41 started: open the SOP', '/work?id=41']);
    assert.match((await vt.get('/more'))[1], /id="push" data-key="/);
    assert.match((await vt.get('/'))[1], /data-hide-when-on="1"[\s\S]*id="push" data-key="/); // on top of the home page too
    const sw = await fetch(`${base}/sw.js`);
    assert.match(await sw.text(), /showNotification/);
});
