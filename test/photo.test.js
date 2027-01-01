'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const wwebjs = require('whatsapp-web.js');
const { enforceReadOnly, allowPhotoTo, sendGroupPhoto } = require('../src/read-only');
const { loadPendingPhoto } = require('../src/config');
const { buildPendingHtml } = require('../src/pending-photo');
const { buildPendingText, parsePendingText } = require('../src/list');

enforceReadOnly();

test('pending photo: numbers match the caption, text is escaped', () => {
    const now = new Date(2026, 11, 16, 19, 0);
    const tasks = [
        { assignee: 'VT', task_text: 'Change <gasket>', due_date: '2026-12-14', area: 'V3 mechine' },
        { assignee: 'Arun', task_text: 'Clean filter', due_date: '2026-12-16' },
        { assignee: 'VT', task_text: 'Oil check', due_date: '2026-12-16' },
    ];
    const html = buildPendingHtml(tasks, now);
    assert.match(html, /16\.12\.26 · 7:00 PM/);
    assert.match(html, /P-VT, R7 REPORT/);
    assert.match(html, /<b>3<\/b><span>Pending<\/span><\/div><div class="stat late"><b>1<\/b>/);
    assert.match(html, /<img class="logo" src="data:image\/png;base64,/);
    assert.match(html, /Change &lt;gasket&gt;/);
    assert.match(html, /Overdue 2 days/);
    // Arun comes first (sorted), so VT's tasks are 2 and 3, as in the caption.
    assert.match(html, /<td class="no">2<\/td><td>Change &lt;gasket&gt;<\/td><td class="mc">V3 machine<\/td>/);
    const items = parsePendingText(buildPendingText(tasks, '2026-12-16'));
    assert.deepEqual(items.map((i) => [i.number, i.text]), [[1, 'Clean filter'], [2, 'Change <gasket>'], [3, 'Oil check']]);
    assert.match(buildPendingHtml([], now), /Nothing is pending/);
});

test('PMT work: PMT mark in the photo, own title, own caption', () => {
    const { photoCaption, isPhotoCaption } = require('../src/pending-photo');
    const now = new Date(2026, 11, 16, 19, 0);
    const tasks = [{ id: 7, assignee: 'VT', task_text: 'Grease the padder', due_date: '2026-12-16', pmt: true }];
    const html = buildPendingHtml(tasks, now, 'P-RT, R7 REPORT');
    assert.match(html, /<h1>P-RT, R7 REPORT<\/h1>/);
    assert.match(html, /<tr class="pmt"><td class="no">07<\/td><td><span class="tag pmt">&#9881; PMT<\/span>Grease the padder/);
    assert.match(buildPendingHtml(tasks, now), /<h1>P-VT, R7 REPORT<\/h1>/);
    const caption = photoCaption(tasks, now, 'PMT pending works');
    assert.match(caption, /^\*PMT pending works 16\.12\.26/);
    assert.equal(isPhotoCaption(caption), true);
    // Tomorrow's PMT checks under their person, without a number; a person with only checks too.
    const checks = [{ who: 'VT', text: 'Air leak should check', machine: '6T', due: '2026-12-17' }, { who: 'VT', text: 'Vibration', machine: '6T', due: '2026-12-17' }, { who: 'RK', text: 'Belt <tight>', machine: '', due: '2026-12-17' }, { who: null, text: 'Oil level', machine: 'S1', due: '2026-12-17' }];
    const withChecks = buildPendingHtml(tasks, now, 'P-RT, R7 REPORT', checks);
    assert.match(withChecks, /VT <span>· 1 work · 2 checks tomorrow<\/span>[\s\S]*Grease the padder[\s\S]*<td class="no">&#10003;<\/td><td><span class="tag check">PMT check<\/span><b>2 checks<\/b><\/td><td class="mc">6T<\/td>[\s\S]*Tomorrow/);
    assert.match(withChecks, /RK <span>· 1 check tomorrow<\/span>[\s\S]*<b>1 check<\/b><\/td><td class="mc none">—<[\s\S]*Not assigned <span>· 1 check tomorrow[\s\S]*<b>1 check<\/b><\/td><td class="mc">S1</);
    assert.equal(withChecks.includes('Air leak should check'), false); // only the count
    assert.match(withChecks, /<b>4<\/b><span>Checks tmrw/);
    assert.match(photoCaption(tasks, now, 'PMT pending works', checks), /PMT checks tomorrow: VT 2, RK 1, Not assigned 1\nStart/);
    assert.match(buildPendingHtml([], now, 'P-RT, R7 REPORT', checks), /<b>2 checks<\/b><\/td><td class="mc">6T/);
});

test('tasks with a Todoist priority stand first in the photo', () => {
    const { photoCaption } = require('../src/pending-photo');
    const now = new Date(2026, 11, 16, 19, 0);
    const task = (id, assignee, task_text, priority) => ({ id, assignee, task_text, priority, due_date: '2026-12-16', status: 'pending' });
    const tasks = [task(1, 'Arun', 'Oil check', null), task(2, 'Arun', 'Belt', '3'), task(3, 'VT', 'Felt gap', '1')];
    const html = buildPendingHtml(tasks, now);
    const order = ['FINISH FIRST', 'Felt gap', 'Belt', 'Arun <span>· 1 work<', 'Oil check'].map((x) => html.indexOf(x));
    assert.ok(order.every((at, i) => at > (order[i - 1] ?? 0)), String(order));
    assert.ok(!html.includes('VT <span>')); // no empty group
    assert.match(photoCaption(tasks, now), /Finish first: 03 \(P1\), 02 \(P3\)/);
    const none = tasks.map((t) => ({ ...t, priority: null }));
    assert.ok(!buildPendingHtml(none, now).includes('FINISH FIRST'));
    assert.ok(!photoCaption(none, now).includes('Finish first'));
});

test('pending photo settings', () => {
    const old = { ...process.env };
    try {
        delete process.env.PENDING_PHOTO_GROUP;
        assert.equal(loadPendingPhoto(['a@g.us']), null);
        process.env.PENDING_PHOTO_GROUP = 'a@g.us';
        delete process.env.PENDING_PHOTO_TIMES;
        assert.deepEqual(loadPendingPhoto(['a@g.us']), { groupId: 'a@g.us', groupIds: ['a@g.us'], times: ['07:00', '19:00'], pmtGroups: [] });
        assert.throws(() => loadPendingPhoto(['b@g.us']), /WA_GROUP_IDS/);
        process.env.PENDING_PHOTO_TIMES = '7:00,25:00';
        assert.throws(() => loadPendingPhoto(['a@g.us']), /25:00/);
    } finally {
        process.env = old;
    }
});

test('read-only guard: only a PNG photo to the allowed group', async () => {
    const sent = [];
    const client = Object.create(wwebjs.Client.prototype);
    client.pupPage = { evaluate: async (...args) => { sent.push(args); return null; } };
    const png = new wwebjs.MessageMedia('image/png', 'AAAA', 'p.png');
    assert.throws(() => client.sendMessage('x@g.us', 'hi'), /read-only/);
    await assert.rejects(sendGroupPhoto(client, 'x@g.us', png, 'c'), /not allowed/);
    allowPhotoTo('x@g.us');
    await assert.rejects(sendGroupPhoto(client, 'x@g.us', 'hello', 'c'), /PNG/);
    await assert.rejects(sendGroupPhoto(client, 'x@g.us', new wwebjs.MessageMedia('image/jpeg', 'A'), 'c'), /PNG/);
    await sendGroupPhoto(client, 'x@g.us', png, 'c');
    assert.ok(sent.length >= 1);
});

test('pending photo caption is a short note', () => {
    const { photoCaption, isPhotoCaption } = require('../src/pending-photo');
    const now = new Date(2026, 11, 16, 19, 0);
    const tasks = [
        { assignee: 'VT', task_text: 'Change gasket', due_date: '2026-12-14' },
        { assignee: 'Arun', task_text: 'Clean filter', due_date: '2026-12-16' },
        { assignee: 'VT', task_text: 'Oil check', due_date: '2026-12-15' },
    ];
    const caption = photoCaption(tasks, now);
    assert.equal(caption, '*Maintenance pending works 16.12.26 · 7:00 PM*\n3 pending · 2 overdue\nOverdue: VT 2\n'
        + 'Start: first send ID + s (01s). Completed: then send ID + c (01c)');
    assert.match(photoCaption([{ ...tasks[0], id: 5, early_c_by: 'VT' }], now), /S was not sent: 05\n/);
    assert.ok(!caption.includes('Clean filter'));
    assert.ok(isPhotoCaption(caption));
    assert.ok(!isPhotoCaption('@VT pending work 16.12.26'));
    assert.match(photoCaption([], now), /Nothing is pending/);
});
