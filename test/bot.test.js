'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const { parseTask, isCompletion, formatDuration, taskNo } = require('../src/parse');
const { parsePeople } = require('../src/config');
const { openDb } = require('../src/db');
const { createTracker } = require('../src/tracker');
const { buildReport, buildTaskTimes } = require('../src/report');
const { buildExport } = require('../src/pmi-export');
const { startClient } = require('../src/wa-client');
const { isVoice } = require('../src/wa-message');
const { createVoiceReader } = require('../src/voice');

const people = parsePeople({
    VT: { section: 'sec-vt', emp_code: 'JPM0005' },
    RK: { section: 'sec-rk', phone: '+91 98000 00000' },
});
const assigned = new Date(2026, 11, 7, 10, 0);

const parse = (body, mentions = []) => {
    const r = parseTask(body, people, mentions, assigned);
    return r && [r.assignees.map((p) => p.name).join('+'), r.taskText, r.dueDate];
};

test('task parsing', () => {
    const key = 'Get AO mam cabin key from JMD sir';
    const cases = [
        [`@VT ${key} by 08.12.26`, ['VT', key, '2026-12-08']],
        [`@vt ${key} by tomorrow`, ['VT', key, '2026-12-08']],
        [`@VT ${key} by today.`, ['VT', key, '2026-12-07']],
        [`@VT ${key}`, ['VT', key, '2026-12-08']],
        [`@VT ${key} 10/12/2026`, ['VT', key, '2026-12-10']],
        [`${key} @VT by 9.12.26`, ['VT', key, '2026-12-09']],
        ['@VT @RK clean lab\nby 08.12.26', ['VT+RK', 'clean lab', '2026-12-08']],
        ["@VT send today's report", ['VT', "send today's report", '2026-12-08']],
        ['@VT pay bill dated 01.12.26', ['VT', 'pay bill dated 01.12.26', '2026-12-08']],
        ['@VT send 20.12.26 invoice by today', ['VT', 'send 20.12.26 invoice', '2026-12-07']],
        ['@VT clean by 31.02.26', ['VT', 'clean by 31.02.26', '2026-12-08']],
    ];
    for (const [body, expected] of cases) assert.deepEqual(parse(body), expected, body);
    for (const body of ['VT get key', 'mail a@vt.com', '@VTX get key', '@all meeting']) {
        assert.equal(parse(body), null, body);
    }
});

test('people picked from the @ list', () => {
    const expected = ['RK', 'get key', '2026-12-08'];
    const phone = '919800000000';
    assert.deepEqual(parse(`@${phone} get key`, [{ token: phone, phone: null }]), expected);
    assert.deepEqual(parse('@5551234 get key', [{ token: '5551234', phone }]), expected);
    assert.equal(parse('@5551234 get key', [{ token: '5551234', phone: '911111111111' }]), null);
});

test('completion words', () => {
    const yes = [
        'done', 'Done.', 'Completed', 'finished sir', 'mudinjiduchu', 'mudinjuduchu',
        'mudichitten', 'mudichiten', 'ok done', 'Ok, done 👍', 'work completed sir',
        'Key vaangi mudichitten', 'done, not a problem',
    ];
    const no = [
        'ok', 'not done', 'done?', 'not completed yet', 'will be finished tomorrow',
        'innum mudinjiduchu illa', "isn't done", 'abandoned', 'done illa', 'to be done',
    ];
    for (const s of yes) assert.equal(isCompletion(s), true, s);
    for (const s of no) assert.equal(isCompletion(s), false, s);
});

test('duration', () => assert.equal(formatDuration(51 * 3600000 + 55 * 60000), '51 hrs 55 mins'));

test('only office hours (8 am to 8 pm) are counted, not Sunday', () => {
    const { officeMs } = require('../src/parse');
    const at = (day, h, m = 0) => new Date(2026, 11, day, h, m);
    const hours = (a, b) => officeMs(a, b) / 3600000;
    assert.equal(hours(at(7, 9), at(7, 11, 30)), 2.5); // same day
    assert.equal(hours(at(7, 19), at(8, 9)), 2); // 7-8 pm, then 8-9 am
    assert.equal(hours(at(7, 22), at(8, 7)), 0); // all at night
    assert.equal(hours(at(7, 6), at(7, 21)), 12); // a full office day
    assert.equal(hours(at(7, 9), at(10, 9)), 11 + 12 + 12 + 1);
    assert.equal(hours(at(7, 10), at(7, 9)), 0);
    // 12.12.26 is a Saturday: 7-8 pm, no Sunday, then Monday 8-10 am.
    assert.equal(hours(at(12, 19), at(14, 10)), 1 + 2);
    assert.equal(hours(at(13, 9), at(13, 18)), 0);
});

let assigneeIdForTest = null;
function setup({ readVoice, areas, pmtGroups, pmtAreas, pmtHome } = {}) {
    const calls = [];
    const state = { fail: false };
    const step = (name, result) => async (...args) => {
        if (state.fail) throw new Error('offline');
        calls.push([name, ...args]);
        return result;
    };
    const todoist = {
        createTask: step('create', { id: 'T1' }),
        addComment: step('comment'),
        closeTask: step('close'),
        getTask: async () => state.remote,
    };
    const db = openDb(':memory:');
    const tracker = createTracker({ db, todoist, people, readVoice, areas, pmtGroups, pmtAreas, pmtHome, assigneeId: (person) => (typeof assigneeIdForTest === 'function' ? assigneeIdForTest(person) : assigneeIdForTest), log: () => {} });
    const start = assigned.getTime() / 1000;
    const msg = (id, body, hours = 0, quotedId = null, groupId = 'g') => ({
        id, groupId, body, quotedId, sender: 'HOD', timestamp: start + hours * 3600, mentions: [],
    });
    const say = (id, ...rest) => ({ ...msg(id, '', ...rest), voiceId: `full-${id}` });
    return { calls, state, db, tracker, msg, say };
}

test('PMT group: the task has the Todoist label PMT', async () => {
    const { calls, tracker, msg } = setup({ pmtGroups: ['pmt@g.us'] });
    await tracker.handle(msg('p1', '@VT grease the padder', 0, null, 'pmt@g.us'));
    await tracker.handle(msg('p2', '@VT bring the key'));
    const made = calls.filter(([n]) => n === 'create').map(([, d]) => d.labels || []);
    assert.deepEqual(made, [['PMT'], []]);
});

test('PMT group: the task goes to the PMT project, in the section of its machine', async () => {
    const { pmtAreas } = require('../src/pmt');
    const list = pmtAreas({ id: 'P1', name: 'PMT-SOFTFLOW BULK' }, [{ id: 'h6', content: '* 6T', section_id: 'S1' }], [{ id: 'S1', project_id: 'P1', name: 'SOFTFLOW BULK' }]);
    const { calls, tracker, msg } = setup({ pmtGroups: ['pmt@g.us'], pmtAreas: () => list, pmtHome: () => 'P9' });
    await tracker.handle(msg('p1', '@VT 6T, steam trap, leaking', 0, null, 'pmt@g.us'));
    await tracker.handle(msg('p2', '@VT generator oil change', 0, null, 'pmt@g.us'));
    const made = calls.filter(([n]) => n === 'create').map(([, d]) => [d.title.replace(/, \d\d\.\d\d\.\d\d,/, ','), d.parentId, d.sectionId, d.projectId, d.labels]);
    assert.deepEqual(made, [
        ['R5001, 6T, SOFTFLOW BULK, Steam trap, leaking, IDD:', undefined, 'S1', 'P1', ['PMT']],
        ['R5002, General, generator oil change, IDD:', undefined, undefined, 'P9', ['PMT']],
    ]);
});

test('PMT group: its tasks are R5001, R5002, ...; the other groups go on 01, 02', async () => {
    const { db, tracker, msg } = setup({ pmtGroups: ['pmt@g.us'] });
    await tracker.handle(msg('a', '@VT bring the key'));
    await tracker.handle(msg('b', '@VT grease the padder', 0, null, 'pmt@g.us'));
    await tracker.handle(msg('c', '@VT clean the filter'));
    await tracker.handle(msg('d', '@VT change the belt', 0, null, 'pmt@g.us'));
    const ids = db.prepare('SELECT id, group_id FROM tasks ORDER BY assigned_at, wa_msg_id').all().map((r) => taskNo(r.id));
    assert.deepEqual(ids, ['01', 'R5001', '02', 'R5002']);
    await tracker.handle(msg('e', 'R5001s', 1, null, 'pmt@g.us'));
    await tracker.handle(msg('f', 'r5002s', 1, null, 'pmt@g.us'));
    await tracker.handle(msg('g', '5002c', 2, null, 'pmt@g.us'));
    const rows = db.prepare('SELECT id, started_at, status FROM tasks WHERE id > 5000 ORDER BY id').all();
    assert.ok(rows[0].started_at, 'R5001s starts R5001');
    assert.equal(rows[1].status, 'completed', '5002c completes R5002');
});

test('two people send S for one task: both are saved', async () => {
    const { db, tracker, msg } = setup();
    await tracker.handle(msg('a', '@VT fix the pump'));
    await tracker.handle({ ...msg('b', '01s', 1), sender: 'Ravi' });
    await tracker.handle({ ...msg('c', '01s', 1), sender: 'Kumar' });
    await tracker.handle({ ...msg('d', '01s', 1), sender: 'kumar' });
    await tracker.handle({ ...msg('e', '01c', 2), sender: 'Ravi' });
    const t = db.prepare('SELECT * FROM tasks').get();
    assert.equal(t.started_by, 'Ravi');
    assert.deepEqual(JSON.parse(t.helpers), ['Kumar']);
    assert.equal(t.status, 'completed');
    assert.deepEqual(JSON.parse(t.finishers), []);
    // Kumar sends C too: both sent S and C. Somebody without S, or a second C, adds nobody.
    await tracker.handle({ ...msg('f', '01c', 3), sender: 'Kumar' });
    await tracker.handle({ ...msg('g', '01c', 4), sender: 'KUMAR' });
    await tracker.handle({ ...msg('h', '01c', 5), sender: 'Raja' });
    await tracker.handle({ ...msg('i', '01c', 6), sender: 'Ravi' });
    assert.deepEqual(JSON.parse(db.prepare('SELECT * FROM tasks').get().finishers), ['Kumar']);
});

test('the app completes a started task (SOP ticked), through the bot API', async (t) => {
    const { db, tracker, msg, calls } = setup();
    await tracker.handle(msg('a', '@VT fix the pump'));
    await tracker.handle(msg('b', '@VT clean the filter'));
    assert.deepEqual(await tracker.completeFromApp(1, 'VT'), { error: 'First send 01s in the WhatsApp group.' });
    await tracker.handle(msg('c', '01s', 1));
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const { startBotApi, completeViaBot } = require('../src/bot-api');
    const file = path.join(os.tmpdir(), `wb-api-${process.pid}.json`);
    const api = startBotApi((id, by) => tracker.completeFromApp(id, by), { file, port: 0, log: () => {} });
    t.after(() => { api.close(); fs.rmSync(file, { force: true }); });
    for (let i = 0; i < 50 && !fs.existsSync(file); i++) await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(await completeViaBot(1, 'VT', file), { ok: true, no: '01' });
    assert.deepEqual(await completeViaBot(1, 'VT', file), { error: '01 is already completed.' });
    const row = db.prepare('SELECT status, completed_by FROM tasks WHERE id = 1').get();
    assert.deepEqual({ ...row }, { status: 'completed', completed_by: 'VT' });
    assert.ok(calls.some(([n]) => n === 'close'), 'closed in Todoist');
    // A wrong secret is refused.
    const { port } = JSON.parse(fs.readFileSync(file, 'utf8'));
    const bad = await fetch(`http://127.0.0.1:${port}/complete`, { method: 'POST', headers: { 'x-wb-token': 'x' }, body: '{"id":2,"by":"VT"}' });
    assert.equal(bad.status, 403);
    assert.deepEqual(await completeViaBot(2, 'VT', file + '.none'), { error: 'The bot is not running. Try again in a minute.' });
});

test('task is created once, then closed by a quoted done', async () => {
    const { calls, db, tracker, msg } = setup();
    const task = msg('m1', '@VT get key by 08.12.26');
    await tracker.handle(task);
    await tracker.handle(task);
    await tracker.handle(msg('m2', '@VT any update?', 1, 'm1'));
    await tracker.handle(msg('m3', 'done', 1));
    await tracker.handle(msg('m4', 'done', 1, 'm1', 'other-group'));
    assert.deepEqual(calls, [
        ['create', { title: '01, 07.12.26, General, get key, IDD:', description: 'From HOD', sectionId: 'sec-vt', dueDate: '2026-12-08', label: 'VT' }],
    ]);

    await tracker.handle(msg('m5', 'ok done', 27, 'm1'));
    await tracker.handle(msg('m6', 'done', 50, 'm1'));
    assert.deepEqual(calls.slice(1), [
        ['comment', 'T1', 'Completed in 15 hrs 0 mins'],
        ['close', 'T1'],
    ]);
    assert.equal(db.prepare('SELECT status FROM tasks').get().status, 'completed');
});

test('Todoist failure is retried', async () => {
    const { calls, state, tracker, msg } = setup();
    state.fail = true;
    await tracker.handle(msg('m1', '@VT get key'));
    await tracker.handle(msg('m2', 'done', 2, 'm1'));
    assert.equal(calls.length, 0);
    state.fail = false;
    await tracker.sync();
    await tracker.sync();
    assert.deepEqual(calls.map((c) => c[0]), ['create', 'comment', 'close']);
});

test('report', async () => {
    const { db, tracker, msg } = setup();
    await tracker.handle(msg('a', '@VT one by 08.12.26'));
    await tracker.handle(msg('b', '@VT two by 20.12.26'));
    await tracker.handle(msg('c', '@VT three'));
    await tracker.handle(msg('d', 'done', 30, 'c'));
    assert.deepEqual(buildReport(db, '2026-12-09'), [
        { Person: 'VT', Total: 3, Completed: 1, Pending: 2, Overdue: 1, 'Avg completion time': '18 hrs 0 mins' },
    ]);
    const [time] = buildTaskTimes(db);
    assert.deepEqual([time.Task, time['Time taken'], time['On time']], ['three', '18 hrs 0 mins', 'Yes']);
});

test('a stuck WhatsApp start is tried again', async () => {
    const fake = (stuckTimes, stuckAfterLogin = false) => Object.assign(new EventEmitter(), {
        started: 0,
        closed: 0,
        async initialize() {
            this.pupPage = {};
            const stuck = ++this.started <= stuckTimes;
            if (stuck && !stuckAfterLogin) await new Promise(() => {});
            this.emit('authenticated');
            if (!stuck) setTimeout(() => this.emit('ready'), 1);
        },
        async destroy() {
            this.closed++;
        },
    });
    const limits = { tries: 3, limitMs: 20 };

    const recovers = fake(1);
    await startClient(recovers, limits);
    assert.deepEqual([recovers.started, recovers.closed], [2, 1]);

    const neverReady = fake(1, true);
    await startClient(neverReady, limits);
    assert.deepEqual([neverReady.started, neverReady.closed], [2, 1]);
    assert.equal(neverReady.listenerCount('ready') + neverReady.listenerCount('qr'), 0);

    const reloaded = fake(1, true);
    let injected = 0;
    reloaded.inject = async () => {
        injected++;
        reloaded.emit('ready');
    };
    const initialize = reloaded.initialize;
    reloaded.initialize = async function () {
        await initialize.call(this);
        this.pupPage = { evaluate: async () => {} };
    };
    await startClient(reloaded, { tries: 1, limitMs: 500, readyMs: 5 });
    assert.deepEqual([reloaded.started, reloaded.closed, injected], [1, 0, 1]);

    const neverLoads = fake(9);
    await assert.rejects(startClient(neverLoads, limits), /did not load/);
    assert.deepEqual([neverLoads.started, neverLoads.closed], [3, 2]);
});

test('sending on WhatsApp is blocked', () => {
    const { Client, Message } = require('whatsapp-web.js');
    assert.throws(() => Client.prototype.sendMessage('x', 'y'), /read-only/);
    assert.throws(() => Message.prototype.reply('x'), /read-only/);
});

test('tasks completed or deleted in Todoist', async () => {
    const { db, state, tracker, msg } = setup();
    const row = () => db.prepare('SELECT * FROM tasks ORDER BY id DESC').get();
    await tracker.handle(msg('a', '@VT one'));
    state.remote = { checked: false, is_deleted: false };
    await tracker.checkTodoist();
    assert.equal(row().status, 'pending');
    state.remote = { checked: true, completed_at: '2026-12-07T09:00:00.000000Z' };
    await tracker.checkTodoist();
    assert.deepEqual(
        [row().status, row().completed_at, row().completed_by, row().todoist_closed],
        ['completed', '2026-12-07T09:00:00.000Z', 'Todoist', 1],
    );

    await tracker.handle(msg('b', '@VT two'));
    state.remote = { is_deleted: true };
    await tracker.checkTodoist();
    assert.equal(row().status, 'cancelled');
    assert.equal(buildReport(db, '2026-12-30')[0].Total, 1);
});

test('PMI export', async () => {
    const { db, tracker, msg } = setup();
    await tracker.handle(msg('a', '@VT one by 08.12.26'));
    await tracker.handle(msg('b', '@RK no employee code'));
    await tracker.handle(msg('c', '@VT test group', 0, null, 'old-group'));
    await tracker.handle({ ...msg('d', 'done', 2, 'a'), sender: 'VT' });
    assert.deepEqual(buildExport(db, people, ['g']), [
        {
            source_id: 'wa:g:a:VT',
            emp_code: 'JPM0005',
            title: 'one',
            assigned_at: assigned.toISOString(),
            due_date: '2026-12-08',
            completed_at: new Date(assigned.getTime() + 2 * 3600000).toISOString(),
            status: 'completed',
            assigned_by: 'HOD',
            completed_by: 'VT',
        },
    ]);
});

test('reading does not keep the database locked', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'wa-test-'));
    const file = path.join(dir, 'tasks.db');
    const bot = openDb(file);
    bot.prepare('INSERT INTO last_seen VALUES (?, ?)').run('g', 1);
    assert.equal(bot.prepare('SELECT * FROM last_seen').get().timestamp, 1);
    assert.equal(fs.existsSync(`${file}.lock`), false);
    const report = openDb(file);
    assert.equal(report.prepare('SELECT * FROM last_seen').all().length, 1);
    report.close();
    bot.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

// Fake Gemini: answers[<message id>] is the answer, or an error to throw.
function setupVoice(answers, extra = {}) {
    const asked = [];
    const readVoice = async (voiceId, info) => {
        const id = voiceId.replace('full-', '');
        asked.push([id, info.isReply]);
        if (answers[id] instanceof Error) throw answers[id];
        return { transcript: `words ${id}`, completed: false, tasks: [], ...answers[id] };
    };
    const s = setup({ readVoice, ...extra });
    const rows = () => s.db
        .prepare('SELECT * FROM tasks ORDER BY id').all()
        .map((t) => [t.assignee, t.task_text, t.due_date, t.status]);
    const status = (id) => s.db.prepare('SELECT status FROM voice WHERE wa_msg_id = ?').get(id).status;
    return { ...s, asked, rows, status };
}
const job = (text, names = [], dueDate = null) => ({ text, people: names, heardName: '', dueDate });

test('voice: spoken names make tasks, done closes them', async () => {
    const { asked, calls, rows, tracker, msg, say } = setupVoice({
        v1: { tasks: [job('clean filter', ['VT'], '2026-12-10'), job('bring key', ['VT', 'RK'])] },
    });
    await tracker.handle(say('v1'));
    await tracker.handle(say('v1')); // seen again after a restart
    assert.deepEqual(asked, [['v1', false]]);
    assert.deepEqual(rows(), [
        ['VT', 'clean filter', '2026-12-10', 'pending'],
        ['VT', 'bring key', '2026-12-08', 'pending'],
        ['RK', 'bring key', '2026-12-08', 'pending'],
    ]);
    assert.equal(calls[0][1].description, 'From HOD');
    await tracker.handle(msg('m2', 'done', 5, 'v1'));
    assert.deepEqual(rows().map((r) => r[3]), ['completed', 'completed', 'completed']);
});

test('voice: no name waits for an @name reply', async () => {
    const { rows, status, tracker, msg, say } = setupVoice({
        v1: { tasks: [job('clean filter')] },
        v2: { tasks: [job('bring key', [], '2026-12-11')] },
    });
    await tracker.handle(say('v1'));
    await tracker.handle(msg('m1', 'ok sir', 1, 'v1'));
    assert.deepEqual([rows().length, status('v1')], [0, 'waiting']);
    await tracker.handle(msg('m2', '@VT by 20.12.26', 1, 'v1'));
    assert.equal(status('v1'), 'done');
    await tracker.handle(say('v2'));
    await tracker.handle(msg('m3', '@RK', 1, 'v2'));
    await tracker.handle(say('v3')); // no task found, but a person says it is one
    assert.equal(status('v3'), 'other');
    await tracker.handle(msg('m4', '@VT', 1, 'v3'));
    assert.deepEqual(rows(), [
        ['VT', 'clean filter', '2026-12-20', 'pending'],
        ['RK', 'bring key', '2026-12-11', 'pending'],
        ['VT', 'words v3', '2026-12-08', 'pending'],
    ]);
});

test('voice: with DEFAULT_PERSON, no name goes to that person', async () => {
    const { db, rows, status, tracker, say } = setupVoice({
        v1: { tasks: [job('clean filter')] },
        v2: { tasks: [job('bring key', ['RK'])] },
    });
    await tracker.handle(say('v1'));
    assert.equal(status('v1'), 'waiting');
    // Set later: the waiting message gets its task too.
    const t2 = createTracker({ db, todoist: { createTask: async () => ({ id: 'T9' }) }, people, defaultPerson: 'VT', readVoice: async () => ({ transcript: 'x', completed: false, tasks: [job('bring key', ['RK'])] }), log: () => {} });
    await t2.retryVoice();
    assert.equal(status('v1'), 'done');
    await t2.handle(say('v2'));
    assert.deepEqual(rows().map((r) => r.slice(0, 2)), [['VT', 'clean filter'], ['RK', 'bring key']]);
});

test('text without @name: work goes to the named person or DEFAULT_PERSON', async () => {
    const { isWorkText } = require('../src/parse');
    for (const s of [
        '2T bearing check pannanum', 'Floor light needs to be installed', 'stenter 1 oil leakage iruku',
        'V3 machine not working', '5T belt maathanum sir', '2T மெஷின் செக் பண்ணுங்க', 'பெல்ட் மாத்தணும் சார்',
    ]) assert.equal(isWorkText(s), true, s);
    for (const s of [
        'ok sir', 'Good morning sir', 'no problem sir ok', '2T check pannitten sir', 'bearing changed in 2T',
        '2T check panniyachu sir', '5T work completed', '2T check pannanuma sir?', 'today leave venum sir', 'sari sir naan varen',
    ]) assert.equal(isWorkText(s), false, s);

    const { db, msg } = setup();
    const make = (defaultPerson) => createTracker({ db, todoist: { createTask: async () => ({ id: 'T9' }) }, people, defaultPerson, log: () => {} });
    const rows = () => db.prepare('SELECT assignee, task_text, due_date FROM tasks ORDER BY id').all().map((t) => Object.values(t));
    await make(null).handle(msg('a0', '2T bearing check pannanum'));
    assert.deepEqual(rows(), []); // off without DEFAULT_PERSON
    const t = make('VT');
    await t.handle(msg('a1', '2T bearing check pannanum'));
    await t.handle(msg('a1', '2T bearing check pannanum')); // read again
    await t.handle(msg('a2', 'RK 5T belt change pannunga by 10.12.26'));
    await t.handle(msg('a3', 'good morning sir'));
    await t.handle(msg('a4', 'seekiram check pannunga sir', 1, 'a1')); // a reply is talk
    await t.handle(msg('a5', '1. 6T filter clean pannanum\n2. V3 oil check'));
    assert.deepEqual(rows(), [
        ['VT', '2T bearing check pannanum', '2026-12-08'],
        ['RK', 'RK 5T belt change pannunga', '2026-12-10'],
        ['VT', '6T filter clean pannanum', '2026-12-08'],
        ['VT', 'V3 oil check', '2026-12-08'],
    ]);
    await t.handle(msg('a6', 'done', 2, 'a1'));
    assert.equal(db.prepare('SELECT status FROM tasks WHERE id = 1').get().status, 'completed');
});

test('voice: only "@name" just after a voice message names its person', async () => {
    const { rows, tracker, msg, say } = setupVoice({
        v1: { tasks: [job('clean filter')] },
        v2: { tasks: [job('bring key')] },
    });
    await tracker.handle(say('v1'));
    await tracker.handle({ ...msg('m1', '@VT', 0.01), sender: 'Other person' });
    await tracker.handle(msg('m2', '@VT', 1)); // too late
    assert.equal(rows().length, 0);
    await tracker.handle(say('v2', 2));
    await tracker.handle(msg('m3', '@VT', 2.01));
    assert.deepEqual(rows(), [['VT', 'bring key', '2026-12-08', 'pending']]);
});

test('voice: which messages are voice messages', () => {
    const is = (type, mimetype) => isVoice({ type, rawData: { mimetype } });
    assert.equal(is('ptt', 'audio/ogg; codecs=opus'), true);
    assert.equal(is('audio', 'audio/ogg; codecs=opus'), true);
    assert.equal(is('audio', 'audio/mpeg'), false);
    assert.equal(is('chat', undefined), false);
});

test('voice: a spoken reply can complete a task, never make one', async () => {
    const { asked, db, rows, tracker, msg, say } = setupVoice({
        r1: { tasks: [job('do it fast', ['VT'])] },
        r2: { completed: true },
        r3: { completed: true },
    });
    await tracker.handle(msg('m1', '@VT get key'));
    await tracker.handle(say('r1', 1, 'm1'));
    await tracker.handle(say('r2', 2)); // not a reply
    assert.deepEqual(rows(), [['VT', 'get key', '2026-12-08', 'pending']]);
    await tracker.handle(say('r3', 3, 'm1'));
    assert.deepEqual(asked, [['r1', true], ['r2', false], ['r3', true]]);
    const task = db.prepare('SELECT * FROM tasks').get();
    assert.deepEqual([task.status, new Date(task.completed_at) - assigned], ['completed', 3 * 3600000]);
});

test('voice: s and c sent before the voice message is read are used later', async () => {
    const answers = { v1: new Error('busy') };
    const { db, rows, tracker, msg, say } = setupVoice(answers);
    const now = Math.floor(Date.now() / 1000);
    await tracker.handle({ ...say('v1'), timestamp: now });
    await tracker.handle({ ...msg('m1', 'c', 0, 'v1'), timestamp: now + 1 }); // no s yet: nothing
    await tracker.handle({ ...msg('m2', 'S', 0, 'v1'), sender: 'Srini', timestamp: now + 60 });
    answers.v1 = { tasks: [job('fix pump', ['VT'])] };
    await tracker.retryVoice({ now: true });
    const task = () => db.prepare('SELECT * FROM tasks').get();
    assert.deepEqual([task().status, task().started_by, task().started_at], ['pending', 'Srini', new Date((now + 60) * 1000).toISOString()]);
    await tracker.handle({ ...msg('m3', 'c', 0, 'v1'), timestamp: now + 120 });
    assert.deepEqual(rows().map((r) => r[3]), ['completed']);
});

test('voice: replies are kept when Gemini is not reachable', async () => {
    const answers = { v1: new Error('offline') };
    const { asked, rows, status, tracker, msg, say } = setupVoice(answers);
    // Use the real time, because voice messages older than 7 days are given up.
    const now = Math.floor(Date.now() / 1000);
    await tracker.handle({ ...say('v1'), timestamp: now });
    await tracker.handle({ ...msg('m1', '@VT', 0, 'v1'), timestamp: now + 1 });
    await tracker.handle({ ...msg('m2', 'done', 0, 'v1'), timestamp: now + 2 });
    assert.deepEqual([rows().length, status('v1')], [0, 'new']);
    answers.v1 = { tasks: [job('clean filter')] };
    await tracker.retryVoice(); // too early
    assert.equal(asked.length, 1);
    await tracker.retryVoice({ now: true });
    assert.deepEqual(rows().map((r) => [r[0], r[1], r[3]]), [['VT', 'clean filter', 'completed']]);
});

test('voice: without a key, messages are only saved', async () => {
    const { calls, db, tracker, say } = setup();
    await tracker.handle(say('v1'));
    await tracker.retryVoice();
    assert.equal(db.prepare('SELECT status FROM voice').get().status, 'new');
    assert.equal(calls.length, 0);
});

test('voice: the Gemini request and answer', async (t) => {
    let sent;
    const reply = {
        transcript: 'VT, filter clean pannidu',
        completed: false,
        tasks: [
            { people: ['VT', 'VT', 'Nobody'], heard_name: 'VT', text: ' Clean  filter ', machine: ' 6T ', due_date: '2026-12-09', area: '6T mechine' },
            { people: [], heard_name: '', text: 'not a real date', due_date: '2026-11-31', area: 'none' },
            { people: [], heard_name: '', text: 'past date', due_date: '2026-12-01', area: 'Made up' },
        ],
    };
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        sent = JSON.parse(options.body);
        const steps = [
            { type: 'thought' },
            { type: 'model_output', content: [{ type: 'text', text: JSON.stringify(reply) }] },
        ];
        return new Response(JSON.stringify({ status: 'completed', steps }));
    });
    const areas = () => [{ id: 'a1', name: '6T mechine', key: '6t', section: 'SOFTFLOW' }];
    const read = createVoiceReader({ apiKey: 'k', words: ['AIIMS', 'V3'], people, areas });
    const audio = { data: 'QUJD', mimetype: 'audio/ogg; codecs=opus' };
    const answer = await read(audio, { sentAt: assigned, isReply: false });
    assert.deepEqual([sent.store, sent.input[1].mime_type], [false, 'audio/ogg']);
    assert.match(sent.input[0].text, /Monday, 2026-12-07/);
    assert.match(sent.input[0].text, /often said: AIIMS, V3\./);
    assert.match(sent.input[0].text, /- 6T mechine \(SOFTFLOW\)/);
    assert.deepEqual(sent.response_format.schema.properties.tasks.items.properties.area.enum, ['6T mechine', 'none']);
    assert.deepEqual(answer.tasks, [
        { people: ['VT'], heardName: 'VT', text: 'Clean filter', dueDate: '2026-12-09', area: '6T mechine', machine: '6T' },
        { people: [], heardName: '', text: 'not a real date', dueDate: null, area: null, machine: '' },
        { people: [], heardName: '', text: 'past date', dueDate: null, area: null, machine: '' },
    ]);
});

test('voice: the free plan limit is explained', async (t) => {
    const body = '{"error":{"message":"Rate limit exceeded (limit: 20 requests per day on Free Tier)"}}';
    t.mock.method(globalThis, 'fetch', async () => new Response(body, { status: 429 }));
    const read = createVoiceReader({ apiKey: 'k', people });
    const audio = { data: '', mimetype: 'audio/ogg' };
    await assert.rejects(read(audio, { sentAt: assigned, isReply: false }), /429 \(free plan limit/);
});

test('voice: a model whose free limit is over rests till Google opens it', async (t) => {
    const asked = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        const name = JSON.parse(options.body).model;
        asked.push(name);
        const body = `{"error":{"message":"Rate limit exceeded for model ${name} (limit: 20 requests per day on Free Tier). Please retry in 2h30m5.5s"}}`;
        return new Response(body, { status: 429 });
    });
    const read = createVoiceReader({ apiKey: 'k', model: 'main', people });
    const ask = () => read({ data: '', mimetype: 'audio/ogg' }, { sentAt: assigned, isReply: false });
    const before = Date.now();
    const error = await ask().catch((e) => e);
    assert.equal(asked.length, 9); // every model asked once
    assert.match(error.message, /429 \(free plan limit/);
    const wait = error.retryAt - before;
    assert.ok(wait >= 9005500 && wait < 9005500 + 5000, String(wait));
    // Now no model is asked at all, and checkOpen says the same.
    await assert.rejects(ask(), /opens again/);
    assert.throws(() => read.checkOpen(), /opens again/);
    assert.equal(asked.length, 9);
});

test('voice: when Gemini is closed for the day, the voice message waits till it opens', async () => {
    const retryAt = Date.now() + 3 * 3600000;
    const closed = Object.assign(new Error('Gemini free limit is over for today'), { status: 429, retryAt });
    const { db, tracker, say } = setup({ readVoice: async () => { throw closed; } });
    const sentNow = (Date.now() - assigned.getTime()) / 3600000; // a voice message of now
    await tracker.handle(say('v1', sentNow));
    assert.equal(db.prepare('SELECT next_try FROM voice').get().next_try >= retryAt, true);
});

test('voice: busy models are replaced by the next backup, a wrong key is not', async (t) => {
    const asked = [];
    let status = 429;
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        asked.push(JSON.parse(options.body).model);
        if (asked.length <= 2) return new Response('{}', { status: asked.length === 2 ? 503 : status });
        const text = JSON.stringify({ transcript: 'hi', completed: false, tasks: [] });
        const steps = [{ type: 'model_output', content: [{ type: 'text', text }] }];
        return new Response(JSON.stringify({ status: 'completed', steps }));
    });
    const read = createVoiceReader({ apiKey: 'k', model: 'main', people });
    const ask = () => read({ data: '', mimetype: 'audio/ogg' }, { sentAt: assigned, isReply: false });
    assert.equal((await ask()).model, 'gemini-3.7-flash');
    assert.deepEqual(asked, ['main', 'gemini-3.8-flash', 'gemini-3.7-flash']);
    asked.length = 0;
    status = 400;
    await assert.rejects(ask(), /Gemini error 400/);
    assert.deepEqual(asked, ['main']);
});

test('done as a reply to an answer below the task', async () => {
    const { rows, tracker, msg, say } = setupVoice({
        v1: { tasks: [job('clean filter')] },
        v2: { tasks: [job('bring key', ['VT'])] },
        v3: { completed: true },
    });
    const states = () => rows().map((r) => r[3]);
    await tracker.handle(say('v1'));
    await tracker.handle(msg('m1', '@VT', 0.1, 'v1'));
    await tracker.handle(msg('m2', 'ok sir', 1, 'm1'));
    assert.deepEqual(states(), ['pending']);
    await tracker.handle(msg('m3', 'Done', 2, 'm2'));
    assert.deepEqual(states(), ['completed']);

    // "@VT" as the next message, when the name was already spoken.
    await tracker.handle(say('v2', 3));
    await tracker.handle(msg('m4', '@VT', 3.01));
    await tracker.handle(say('v3', 4, 'm4')); // spoken "mudinjiduchu"
    assert.deepEqual(states(), ['completed', 'completed']);

    // A new task that is written as a reply to an answer is still a new task.
    await tracker.handle(msg('m5', '@RK wash car', 5, 'm1'));
    await tracker.handle(msg('m6', 'done', 6, 'm5'));
    assert.deepEqual(rows()[2], ['RK', 'wash car', '2026-12-08', 'completed']);
});

test('machines: a task for a machine goes under it in Todoist', async () => {
    const { parseAreas } = require('../src/areas');
    const areaList = parseAreas(
        [
            { id: 'p6', content: '* **24.07.26,6T mechine**', section_id: 's1' },
            { id: 'ps1', content: '* **STENTER -1**', section_id: 's2' },
            { id: 'x', content: 'a normal task', section_id: 's1' },
        ],
        [{ id: 's1', name: 'SOFTFLOW' }, { id: 's2', name: 'FINISHING' }],
    );
    assert.deepEqual(areaList.map((a) => [a.name, a.section]), [['6T mechine', 'SOFTFLOW'], ['STENTER -1', 'FINISHING']]);

    const { calls, state, tracker, msg, say } = setupVoice(
        {
            v1: { tasks: [{ ...job('change the belt', ['VT']), area: '6T mechine' }] },
            v2: { tasks: [{ ...job('fix the pipe leak behind S3', ['VT']), area: '6T mechine', machine: 'S3' }] },
        },
        { areas: () => areaList },
    );
    const where = () => calls.map(([, d]) => [d.parentId, d.sectionId]);
    await tracker.handle(say('v1'));
    await tracker.handle(msg('m1', '@VT stenter 1 chain oil'));
    await tracker.handle(msg('m2', '@VT bring the key'));
    assert.deepEqual(where(), [['p6', 'sec-vt'], ['ps1', 'sec-vt'], [undefined, 'sec-vt']]);
    // Title: date, machine, location, main subject, sub subject. No target date.
    assert.deepEqual(calls.map(([, d]) => d.title.replace(/^\d{2,}, \d\d\.\d\d\.\d\d, /, '').replace(/, IDD:$/, '')),
        ['6T, Dyeing, Belt, change the belt', 'STENTER -1, Finishing, Chain, chain oil', 'General, bring the key']);
    // The machine as it was said comes before the place.
    await tracker.handle(say('v2', 1));
    assert.match(calls[3][1].title, /^04, \d\d\.\d\d\.\d\d, S3, Dyeing, Pipe, fix the pipe leak behind S3, IDD:$/);
    assert.equal('parentId' in calls[2][1], false);

    void state;

    // The machine's header task was deleted: the task goes to the person's section.
    const tried = [];
    const todoist = {
        createTask: async (d) => {
            tried.push(d.parentId);
            if (d.parentId) throw Object.assign(new Error('Todoist error 404'), { status: 404 });
            return { id: 'T9' };
        },
    };
    const db = openDb(':memory:');
    const t2 = createTracker({ db, todoist, people, areas: () => areaList, log: () => {} });
    await t2.handle(msg('m3', '@VT 6T machine filter'));
    assert.deepEqual(tried, ['p6', undefined]);
    assert.equal(db.prepare('SELECT todoist_task_id FROM tasks').get().todoist_task_id, 'T9');
});

test('SENDER_NAMES shows a WhatsApp name as another name', () => {
    const { loadSenderNames } = require('../src/config');
    const old = process.env.SENDER_NAMES;
    process.env.SENDER_NAMES = 'BOSS=Full Name, bad, =x, Ram = Rama Krishnan';
    try {
        assert.deepEqual(loadSenderNames(), { boss: 'Full Name', ram: 'Rama Krishnan' });
    } finally {
        if (old === undefined) delete process.env.SENDER_NAMES;
        else process.env.SENDER_NAMES = old;
    }
});

test('pending photo: caption is not a task, "2 done" reply closes task 2 of the photo', async () => {
    const { db, tracker, msg } = setup();
    await tracker.handle(msg('m1', '@VT get key by 08.12.26'));
    await tracker.handle(msg('m2', '@VT oil check by 08.12.26'));
    const tasks = db.prepare('SELECT * FROM tasks ORDER BY id').all();
    tracker.linkPhoto('g', 'p1', new Date(), tasks);
    await tracker.handle(msg('p1', '*Pending work 08.12.26 · 7:00 PM*\n2 pending\nFinished? Reply to this photo with the number, for example: 1 done', 1));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, 2);
    await tracker.handle(msg('r1', '2 done', 2, 'p1'));
    assert.deepEqual(db.prepare('SELECT task_text, status FROM tasks ORDER BY id').all().map((t) => [t.task_text, t.status]),
        [['get key', 'pending'], ['oil check', 'completed']]);
});

test('pending photo shows all watched groups, and an ID code works from another group', async () => {
    const { createPendingPhoto } = require('../src/pending-photo');
    const { allowPhotoTo } = require('../src/read-only');
    const { db, tracker, msg } = setup();
    await tracker.handle(msg('m1', '@VT get key by 08.12.26', 0, null, 'L2'));
    await tracker.handle(msg('m2', '@VT oil check by 09.12.26', 0, null, 'L3'));
    await tracker.handle(msg('m3', '@VT other work by 08.12.26', 0, null, 'old'));
    let html = '';
    const page = {
        setViewport: async () => {}, setContent: async (h) => { html = h; }, close: async () => {},
        $: async () => ({ screenshot: async () => Buffer.from('png') }),
    };
    allowPhotoTo('L3');
    // The send itself is not tested here: it stops at the fake client.
    const send = createPendingPhoto({
        client: { pupBrowser: { newPage: async () => page } }, db, groupId: 'L3', groupIds: ['L2', 'L3'],
        linkPhoto: () => {}, now: () => new Date(2026, 11, 8, 19), log: () => {},
    });
    await send().catch(() => {});
    assert.match(html, /get key/);
    assert.match(html, /oil check/); // target is tomorrow
    assert.match(html, />Tomorrow</);
    assert.doesNotMatch(html, /other work/);
    await tracker.handle(msg('m4s', '01s', 1, null, 'L3')); // task 01 is from L2
    await tracker.handle(msg('m4', '01d', 1, null, 'L3')); // task 01 is from L2
    assert.equal(db.prepare('SELECT status FROM tasks WHERE id = 1').get().status, 'completed');
});

test('every task is assigned to TODOIST_ASSIGNEE', async () => {
    assigneeIdForTest = 'U42';
    try {
        const { calls, tracker, msg } = setup();
        await tracker.handle(msg('m1', '@VT get key by 08.12.26'));
        assert.equal(calls[0][1].responsibleUid, 'U42');
    } finally {
        assigneeIdForTest = null;
    }
});

test('ID codes: 01s starts a task, 01D (alone or as a reply) completes it', async () => {
    const { parseIdCodes } = require('../src/list');
    assert.deepEqual(parseIdCodes('01S, 02 d ok 1003d'), [
        { no: 1, kind: 'start' }, { no: 2, kind: 'done' }, { no: 1003, kind: 'done' },
    ]);
    assert.deepEqual(parseIdCodes('01C, 02c ok completed').map((c) => [c.no, c.kind]), [[1, 'done'], [2, 'done']]);
    for (const s of ['temperature 60c', '60 C', '3T 130c ku set pannunga', '60°C']) assert.deepEqual(parseIdCodes(s), [], s);
    assert.deepEqual(parseIdCodes('20 days, 5s, 2s, 01sx, a01d, 10 dryer'), []);

    const { calls, db, tracker, msg } = setup();
    await tracker.handle(msg('m1', '@VT get key by 08.12.26'));
    await tracker.handle(msg('m2', '@VT oil check by 08.12.26'));
    await tracker.handle(msg('m3', '01s', 1));
    const row = (id) => db.prepare('SELECT status, started_at, started_by, completed_by FROM tasks WHERE id = ?').get(id);
    assert.equal(row(1).started_by, 'HOD');
    assert.equal(row(1).status, 'pending');
    assert.ok(calls.some(([name, , text]) => name === 'comment' && /^Started on \d\d\.\d\d\.\d\d \d\d:\d\d by HOD$/.test(text)));
    await tracker.handle(msg('m4', 'work finished 01D', 2, 'm2'));
    assert.equal(row(1).status, 'completed');
    assert.equal(row(2).status, 'pending'); // the reply was to task 02, but the ID says 01
    await tracker.handle(msg('m5', '02c', 3)); // no S before it
    assert.equal(row(2).status, 'pending');
    assert.equal(db.prepare('SELECT early_c_by FROM tasks WHERE id = 2').get().early_c_by, 'HOD');
    await tracker.handle(msg('m6', '02s 02c', 4));
    assert.equal(row(2).status, 'completed');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, 2);
});

test('a reply with only "s" starts the task, only "c" (or the older "d") completes it', async () => {
    const { calls, db, tracker, msg } = setup();
    const row = (id) => db.prepare('SELECT status, started_by FROM tasks WHERE id = ?').get(id);
    await tracker.handle(msg('m1', '@VT get key by 08.12.26'));
    await tracker.handle(msg('m2', 'S', 1, 'm1'));
    assert.deepEqual([row(1).status, row(1).started_by], ['pending', 'HOD']);
    await tracker.handle(msg('m3', 'c', 2)); // not a reply
    await tracker.handle(msg('m4', 'c', 2, 'unknown')); // not a reply to a task
    assert.equal(row(1).status, 'pending');
    await tracker.handle(msg('m5', 'C ', 3, 'm2')); // a reply to the "S" below the task
    assert.equal(row(1).status, 'completed');
    assert.ok(calls.some(([name]) => name === 'close'));

    // Two tasks in one message: the ID is needed.
    await tracker.handle(msg('m6', '@VT\n1. oil check\n2. clean filter', 4));
    await tracker.handle(msg('m7', 'D', 5, 'm6'));
    assert.deepEqual([row(2).status, row(3).status], ['pending', 'pending']);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, 3);
    await tracker.handle(msg('m8', '02s', 6));
    await tracker.handle(msg('m8b', '02c', 6));
    await tracker.handle(msg('m9', '@VT get rope', 7));
    await tracker.handle(msg('m10', 'd', 8, 'm9')); // no S before it
    assert.equal(row(4).status, 'pending');
    await tracker.handle(msg('m11', 's', 9, 'm9'));
    await tracker.handle(msg('m12', 'd', 10, 'm9'));
    assert.deepEqual([row(2).status, row(3).status, row(4).status], ['completed', 'pending', 'completed']);

    // A reply to a message the bot does not know, with the text of one open task
    // (given in Todoist, also written in the group): that task.
    db.prepare("INSERT INTO tasks (wa_msg_id, group_id, assignee, task_text, assigned_at, due_date) VALUES ('todoist:9', 'g', 'VT', 'Felt gap setting check on compacting', '2026-12-08T09:00:00Z', '2026-12-09')").run();
    await tracker.handle({ ...msg('m13', 's', 11, 'other'), quotedText: 'Pls do Felt gap setting check on compacting today' });
    assert.ok(row(5).started_by);
    await tracker.handle({ ...msg('m14', 's', 11, 'other2'), quotedText: 'check' }); // too short: nothing
    assert.equal(row(3).started_by, null);
});

test('a task is assigned to the person who must do it, if their Todoist login is known', async () => {
    assigneeIdForTest = (person) => ({ RK: 'U-RK' })[person] || 'U-BOSS';
    try {
        const { calls, tracker, msg } = setup();
        await tracker.handle(msg('m1', '@RK get key by 08.12.26'));
        await tracker.handle(msg('m2', '@VT oil check by 08.12.26'));
        assert.deepEqual(calls.map(([, d]) => [d.label, d.responsibleUid]), [['RK', 'U-RK'], ['VT', 'U-BOSS']]);
    } finally {
        assigneeIdForTest = null;
    }
});

test('tasks assigned by hand in Todoist are imported; done there is counted', async () => {
    const { db, tracker } = setup();
    let remote = [
        { id: 'X1', content: '15.12.26,IR3,IR3 machine is not working, IDD:', responsible_uid: 'U-RK', assigned_by_uid: 'U-B',
          added_at: '2026-12-15T04:00:00Z', due: { date: '2026-12-16' }, parent_id: null, checked: false },
        { id: 'X2', content: '* **STENTER -1**', responsible_uid: 'U-RK', added_at: '2026-12-15T04:00:00Z' },
        { id: 'X3', content: 'not our team', responsible_uid: 'U-OTHER', added_at: '2026-12-15T04:00:00Z' },
    ];
    const t2 = createTracker({
        db, people, log: () => {},
        todoist: { listTasks: async () => remote, getTask: async () => ({ checked: true, completed_at: '2026-12-15T10:00:00Z', completed_by_uid: 'U-RK' }) },
        memberName: (uid) => ({ 'U-B': 'Boss', 'U-RK': 'RK Todoist' })[uid] || null,
    });
    void tracker;
    const personOf = (uid) => (uid === 'U-RK' ? 'RK' : null);
    await t2.importTodoist({ projectId: 'p', groupId: 'g', personOf });
    await t2.importTodoist({ projectId: 'p', groupId: 'g', personOf }); // only once
    const rows = db.prepare('SELECT * FROM tasks').all();
    assert.deepEqual(rows.map((t) => [t.assignee, t.task_text, t.due_date, t.assigned_by, t.todoist_task_id, t.status]),
        [['RK', 'IR3,IR3 machine is not working', '2026-12-16', 'Boss', 'X1', 'pending']]);

    // The IDD written in Todoist is the target, then the due date there.
    const due = () => db.prepare('SELECT due_date, task_text FROM tasks').get();
    for (const [content, date, expected] of [
        ['15.12.26,IR3,IR3 machine is not working, IDD:20.12.26', '2026-12-16', '2026-12-20'],
        ['15.12.26,IR3,IR3 machine is not working, IDD:', '2026-12-22', '2026-12-22'],
        ['15.12.26,IR3,IR3 machine is not working.21/12/26', undefined, '2026-12-21'],
    ]) {
        Object.assign(remote[0], { content, due: date && { date } });
        await t2.importTodoist({ projectId: 'p', groupId: 'g', personOf });
        assert.deepEqual({ ...due() }, { due_date: expected, task_text: 'IR3,IR3 machine is not working' });
    }

    // The priority of Todoist (4 = P1, 1 = none) is followed, also when it is removed.
    for (const [priority, expected] of [[3, 2], [4, 1], [1, null]]) {
        remote[0].priority = priority;
        await t2.importTodoist({ projectId: 'p', groupId: 'g', personOf });
        const saved = db.prepare('SELECT priority FROM tasks').get().priority;
        assert.equal(saved === null ? null : Number(saved), expected);
    }

    // Moved to another person in Todoist: also moved here. The usual owner of all
    // new tasks (U-B) changes nothing, unless the task was moved before.
    const owner = () => db.prepare('SELECT assignee FROM tasks').get().assignee;
    const both = (uid) => ({ 'U-RK': 'RK', 'U-VT': 'VT' })[uid] || null;
    const usual = { uid: 'U-B', person: 'BOSS' };
    for (const [uid, expected] of [['U-B', 'RK'], ['U-OTHER', 'RK'], ['U-VT', 'VT'], ['U-B', 'BOSS'], [null, 'BOSS'], ['U-RK', 'RK']]) {
        remote[0].responsible_uid = uid;
        db.prepare("UPDATE tasks SET todoist_uid = NULL WHERE ? IN ('U-B', 'U-OTHER') AND assignee = 'RK'").run(uid);
        await t2.importTodoist({ projectId: 'p', groupId: 'g', personOf: both, usual });
        assert.equal(owner(), expected, String(uid));
    }
    await t2.checkTodoist();
    const done = db.prepare('SELECT status, completed_by FROM tasks').get();
    assert.deepEqual([done.status, done.completed_by], ['completed', 'RK Todoist']);
});

test('the target date written in a Todoist task', () => {
    const { readTarget } = require('../src/parse');
    const read = (text, given = '2026-12-05T05:00:00Z') => readTarget(text, new Date(given));
    assert.deepEqual(read('Flow meter on the machine.IDD 20.12.26'), { text: 'Flow meter on the machine', date: '2026-12-20' });
    assert.deepEqual(read('(Sintex)idd.21.12.26'), { text: '(Sintex)', date: '2026-12-21' });
    assert.deepEqual(read('bellow line.1912/26'), { text: 'bellow line', date: '2026-12-19' });
    assert.equal(read('center belt.idd 10.01.26').date, '2027-01-10'); // the old year, in December
    assert.equal(read('not working properly.idd 4.01.24').date, '2027-01-04');
    assert.deepEqual(read('01, 18.12.26, 5T, crack and leakage., IDD:'), { text: '01, 18.12.26, 5T, crack and leakage', date: null });
    assert.deepEqual(read('Replace belt 45.13.26').date, null);
    assert.deepEqual(read('Change 2 filters on 5T'), { text: 'Change 2 filters on 5T', date: null });
});

test('every group message is kept with what the bot did', async () => {
    const { db, tracker, msg, say } = setup();
    await tracker.handle({ ...msg('m1', '@VT get key'), groupName: 'L3' });
    await tracker.handle(msg('m2', '01s', 1));
    await tracker.handle(msg('m3', 's', 2, 'unknown'));
    await tracker.handle(msg('m3', 's', 2, 'unknown')); // read again after a restart: the first answer stays
    await tracker.handle(say('v1', 3));
    const rows = db.prepare('SELECT wa_msg_id, group_name, kind, body, notes FROM messages ORDER BY sent_at').all();
    assert.deepEqual(rows.map((r) => [r.wa_msg_id, r.kind]), [['m1', 'text'], ['m2', 'text'], ['m3', 'text'], ['v1', 'voice']]);
    assert.equal(rows[0].group_name, 'L3');
    assert.match(JSON.parse(rows[1].notes)[0], /^\[ID\] 01 started by HOD/);
    assert.match(JSON.parse(rows[2].notes)[0], /not a reply to a known task/);
});

test('voice: "s" to a voice message with no task found makes it a task', async () => {
    const db = openDb(':memory:');
    const answers = { v1: { tasks: [] }, v2: new Error('busy') };
    const readVoice = async (voiceId) => {
        const id = voiceId.replace('full-', '');
        if (answers[id] instanceof Error) throw answers[id];
        return { transcript: `oil pump ${id} problem`, completed: false, tasks: [], ...answers[id] };
    };
    const tracker = createTracker({ db, todoist: { createTask: async () => ({ id: 'T9' }) }, people, defaultPerson: 'VT', readVoice, log: () => {} });
    const now = Math.floor(Date.now() / 1000);
    const text = (id, body, quotedId, s) => ({ id, groupId: 'g', body, quotedId, sender: 'Srini', timestamp: now + s, mentions: [] });
    const voice = (id, s) => ({ ...text(id, '', null, s), voiceId: `full-${id}` });
    const rows = () => db.prepare('SELECT assignee, task_text, status, started_by FROM tasks ORDER BY id').all().map(Object.values);

    // Read first, "s" after it.
    await tracker.handle(voice('v1', 0));
    assert.equal(rows().length, 0);
    await tracker.handle(text('m1', 's', 'v1', 60));
    assert.deepEqual(rows(), [['VT', 'oil pump v1 problem', 'pending', 'Srini']]);
    await tracker.handle(text('m2', 'c', 'v1', 120));
    assert.equal(rows()[0][2], 'completed');

    // "s" first, while Gemini is busy; then no task is found in it.
    await tracker.handle(voice('v2', 200));
    await tracker.handle(text('m3', 'S', 'v2', 260));
    answers.v2 = { tasks: [] };
    await tracker.retryVoice({ now: true });
    assert.deepEqual(rows()[1], ['VT', 'oil pump v2 problem', 'pending', 'Srini']);

    // An old one, read and kept as "no task" before this rule: made at the next retry.
    db.prepare(`INSERT INTO voice (group_id, wa_msg_id, full_id, sent_at, sender, status, answer, start_at, start_by)
        VALUES ('g', 'v3', 'full-v3', ?, 'Srini', 'other', ?, ?, 'Srini')`)
        .run(new Date().toISOString(), JSON.stringify({ transcript: 'boiler pump 2', tasks: [] }), new Date().toISOString());
    await tracker.retryVoice();
    assert.deepEqual(rows()[2], ['VT', 'boiler pump 2', 'pending', 'Srini']);
    await tracker.retryVoice();
    assert.equal(rows().length, 3);
});

test('voice: Gemini busy makes the task at once, its words come later', async () => {
    const db = openDb(':memory:');
    const calls = [];
    let next = 0;
    const todoist = {
        createTask: async (d) => { calls.push(['create', d.title]); return { id: `T${++next}` }; },
        updateTask: async (id, d) => { calls.push(['update', id, d.title]); },
        deleteTask: async (id) => { calls.push(['delete', id]); },
        addComment: async () => {},
        closeTask: async () => {},
    };
    const answers = { v1: new Error('busy'), v2: new Error('busy'), v3: new Error('busy'), v4: new Error('busy'), v5: new Error('busy') };
    const readVoice = async (voiceId) => {
        const id = voiceId.replace('full-', '');
        if (answers[id] instanceof Error) throw Object.assign(answers[id], { status: 503 });
        return { transcript: `words ${id}`, completed: false, tasks: [], ...answers[id] };
    };
    const tracker = createTracker({ db, todoist, people, defaultPerson: 'VT', readVoice, log: () => {} });
    const now = Math.floor(Date.now() / 1000);
    const text = (id, body, quotedId, s) => ({ id, groupId: 'g', body, quotedId, sender: 'Srini', timestamp: now + s, mentions: [] });
    const voice = (id, s, quotedId = null) => ({ ...text(id, '', quotedId, s), voiceId: `full-${id}` });
    const rows = () => db.prepare('SELECT id, assignee, task_text, status, started_by FROM tasks ORDER BY id').all().map(Object.values);

    // Busy: the task is there at once, in Todoist too, and "s" starts it.
    await tracker.handle(voice('v1', 0));
    assert.deepEqual(rows(), [[1, 'VT', 'Voice message from Srini, not read yet', 'pending', null]]);
    assert.match(calls[0][1], /^01, .*Voice message from Srini, not read yet/);
    await tracker.handle(text('m1', 's', 'v1', 60));
    assert.equal(rows()[0][4], 'Srini');

    // Read later: the same task gets the words and the person, also in Todoist.
    answers.v1 = { tasks: [job('fix pump', ['RK'])] };
    await tracker.retryVoice({ now: true });
    assert.deepEqual(rows()[0], [1, 'RK', 'fix pump', 'pending', 'Srini']);
    assert.deepEqual(calls.at(-1).slice(0, 2), ['update', 'T1']);
    assert.match(calls.at(-1)[2], /^01, .*fix pump/);

    // No work in it and nobody started it: removed, also in Todoist.
    await tracker.handle(voice('v2', 120));
    answers.v2 = { tasks: [] };
    await tracker.retryVoice({ now: true });
    assert.equal(rows()[1][3], 'cancelled');
    assert.deepEqual(calls.at(-1), ['delete', 'T2']);

    // No work found, but somebody sent "s": it stays, with the words.
    await tracker.handle(voice('v3', 180));
    await tracker.handle(text('m3', 's', 'v3', 190));
    answers.v3 = { tasks: [] };
    await tracker.retryVoice({ now: true });
    assert.deepEqual(rows()[2], [3, 'VT', 'words v3', 'pending', 'Srini']);

    // Completed in Todoist before it was read, no work found: it stays, with the words.
    await tracker.handle(voice('v5', 200));
    db.prepare("UPDATE tasks SET status = 'completed' WHERE id = 4").run();
    answers.v5 = { tasks: [] };
    await tracker.retryVoice({ now: true });
    assert.deepEqual(rows()[3], [4, 'VT', 'words v5', 'completed', null]);

    // A voice reply to a task is never a new task.
    await tracker.handle(voice('v4', 240, 'v1'));
    assert.equal(rows().length, 4);
    const created = calls.filter((c) => c[0] === 'create').length;
    await tracker.sync();
    assert.equal(calls.filter((c) => c[0] === 'create').length, created); // nothing more to send
});

test('rework: the same problem again becomes 35-1, also in the marks', async () => {
    const { parseRework, parseIdCodes } = require('../src/list');
    const { sameProblem } = require('../src/parse');
    assert.deepEqual(parseRework('35 rework'), { no: 35 });
    assert.deepEqual(parseRework('@VT 35-1 rework, still leaking'), { no: 35, sub: 1 });
    assert.deepEqual(parseRework('Rework 07 @VT'), { no: 7 });
    assert.deepEqual(parseRework('35 again not working'), { no: 35 });
    for (const s of ['stenter 12 again stopped', 'rework on 17.12.26', 'again 3T', 'check 12 rework2']) assert.equal(parseRework(s), null, s);
    assert.deepEqual(parseIdCodes('35-1s 07c'), [{ no: 35, sub: 1, kind: 'start' }, { no: 7, kind: 'done' }]);
    assert.equal(sameProblem('6T pump leak', '6T pump leaking again', ['6t']), true);
    assert.equal(sameProblem('6T machine check pannanum', '6T filter clean', ['6t']), false);
    // One shared word in two long texts is two problems.
    assert.equal(sameProblem('Source a new chemical pipe for Stenter 1 because the old one is leaking',
        'Dismantle the motor gearbox and check because the top feeding roller is not rotating', ['stenter']), false);
    assert.equal(sameProblem('motor not working', 'right motor not working', []), true);
    // The same place, another fault: half of the words is not enough.
    assert.equal(sameProblem('Padder air hose, air hose is cut, change it',
        'Stenter 1, 1st & 2nd padder, dancing cylinder, air regulator problem, change new', ['stenter']), false);
    assert.equal(sameProblem('padder air regulator leak', 'padder air regulator not holding pressure', []), true);
    const { buildTitle } = require('../src/parse');
    assert.equal(buildTitle(new Date(2026, 11, 28, 10), 'Stenter 1, padder leak', 'Stenter 1', 5), '05, 28.12.26, Stenter 1, Padder, padder leak, IDD:');
    assert.equal(buildTitle(new Date(2026, 11, 28, 10), 'Stenter 12 leak', 'Stenter 1', 5), '05, 28.12.26, Stenter 1, General, Stenter 12 leak, IDD:');
    assert.equal(buildTitle(new Date(2026, 11, 28, 10), 'Stenter 1, 1st & 2nd padder, air regulator problem', 'STENTER -1', 54, 'Finishing'),
        '54, 28.12.26, STENTER -1, Finishing, 1st & 2nd padder, air regulator problem, IDD:');

    const { parseAreas } = require('../src/areas');
    const areaList = parseAreas([{ id: 'p6', content: '* **6T mechine**', section_id: 's1' }], [{ id: 's1', name: 'SOFTFLOW' }]);
    const { calls, db, tracker, msg } = setup({ areas: () => areaList });
    const row = (id) => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
    const titles = () => calls.filter(([n]) => n === 'create').map(([, d]) => d.title.replace(/, \d\d\.\d\d\.\d\d,/, ','));
    await tracker.handle(msg('m1', '@VT 6T pump leak arrange'));
    await tracker.handle(msg('m2', '01s', 1));
    await tracker.handle(msg('m3', '01c', 2));
    assert.equal(row(1).status, 'completed');

    // Written as "01 rework": a new task 01-1 for the same person, with the same text.
    await tracker.handle(msg('m4', '01 rework', 20));
    assert.equal(row(2).rework_of, 1);
    assert.equal(row(2).assignee, 'VT');
    assert.deepEqual(titles().slice(-1), ['01-1, 6T, Dyeing, Pump, pump leak arrange, IDD:']);
    assert.match(calls.filter(([n]) => n === 'create').at(-1)[1].description, /Rework of 01, done by HOD/);
    await tracker.handle(msg('m5', '01-1s', 21));
    await tracker.handle(msg('m6', '01-1c', 22));
    assert.equal(row(2).status, 'completed');

    // A reply "again" to the task message of 01-1 makes 01-2, for the person tagged.
    await tracker.handle(msg('m7', 'same problem again @RK', 30, 'm4'));
    assert.deepEqual([row(3).rework_of, row(3).rework_no, row(3).rework_from, row(3).assignee], [1, 2, 2, 'RK']);
    await tracker.handle(msg('m7s', '01-2s', 31));
    await tracker.handle(msg('m7c', '01-2c', 32));
    assert.equal(row(3).status, 'completed');

    // Not said: the bot finds it, the same machine and problem, at any time.
    await tracker.handle(msg('m8', '@VT 6T pump leaking', 40));
    assert.deepEqual([row(4).rework_of, row(4).rework_no, row(4).rework_from], [1, 3, 3]);
    // Another problem of the machine is no rework.
    await tracker.handle(msg('m9', '@VT 6T filter clean pannanum', 41));
    assert.equal(row(5).rework_of, null);
    // A task still open cannot have a rework.
    await tracker.handle(msg('m10', '05 rework', 42));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, 5);
    // A month later it is still a rework, and the number goes up.
    await tracker.handle(msg('m12', '01-3s', 43));
    await tracker.handle(msg('m13', '01-3c', 44));
    await tracker.handle(msg('m14', '@VT 6T pump leak again', 24 * 30));
    assert.deepEqual([row(6).rework_of, row(6).rework_no, row(6).rework_from], [1, 4, 4]);
    // Said again while 05 is still pending: no new task, not in Todoist.
    const made = titles().length;
    await tracker.handle(msg('m15', '@VT 6T filter clean pannanum, still not done', 24 * 30 + 1));
    assert.equal(row(7).status, 'cancelled');
    assert.equal(row(7).rework_of, null);
    assert.equal(titles().length, made);

    const { weekWork, weekOf } = require('../src/marks');
    const tasks = db.prepare('SELECT * FROM tasks').all();
    const work = weekWork(tasks, 'VT', weekOf(assigned), new Date(assigned.getTime() + 50 * 3600000));
    assert.deepEqual(work.rework.map((r) => [r.no, r.of]), [['01-1', '01'], ['01-2', '01-1']]);
    assert.deepEqual(weekWork(tasks, 'RK', weekOf(assigned), new Date(assigned.getTime() + 50 * 3600000)).rework.map((r) => [r.no, r.of]), [['01-3', '01-2']]);
});

test('SENDER_PLACES: work from the lab phone goes under its place', async () => {
    const { parseAreas } = require('../src/areas');
    const areaList = parseAreas(
        [{ id: 'mtn', content: '* **MTN**', section_id: 'lab' }, { id: 'p6', content: '* **6T mechine**', section_id: 's1' }],
        [{ id: 'lab', name: 'LAB' }, { id: 's1', name: 'SOFTFLOW' }],
    );
    const made = [];
    const db = openDb(':memory:');
    const tracker = createTracker({ db, todoist: { createTask: async (d) => { made.push(d.parentId); return { id: 'T' + made.length }; } }, people, areas: () => areaList, senderPlaces: { 'junior process': 'MTN' }, log: () => {} });
    const msg = (id, body, sender) => ({ id, groupId: 'g', body, sender, timestamp: assigned.getTime() / 1000, mentions: [] });
    await tracker.handle(msg('m1', '@VT change the ceiling light', 'junior Process'));
    await tracker.handle(msg('m2', '@VT 6T filter clean', 'junior Process')); // a machine in the text wins
    await tracker.handle(msg('m3', '@VT bring the key', 'HOD'));
    assert.deepEqual(made, ['mtn', 'p6', undefined]);
    assert.equal(db.prepare("SELECT area FROM tasks WHERE wa_msg_id = 'm1'").get().area, 'MTN');
});

test('voice files are saved, read back and removed after 60 days', () => {
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const { saveVoice, loadVoice, removeOldVoices } = require('../src/voice-files');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbv-'));
    saveVoice('3EB0/..AB', { data: Buffer.from('sound').toString('base64') }, dir);
    assert.deepEqual(fs.readdirSync(dir), ['3EB0AB.ogg']);
    assert.equal(Buffer.from(loadVoice('3EB0/..AB', dir).data, 'base64').toString(), 'sound');
    assert.equal(loadVoice('nothing', dir), null);
    removeOldVoices(Date.now() + 61 * 86400000, dir);
    assert.deepEqual(fs.readdirSync(dir), []);
    fs.rmSync(dir, { recursive: true });
});
