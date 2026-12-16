'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parsePeople } = require('../src/config');
const { openDb } = require('../src/db');
const { createTracker } = require('../src/tracker');
const {
    parseList,
    parseDoneNumbers,
    buildPendingText,
    parsePendingText,
} = require('../src/list');

test('work lists', () => {
    const cases = [
        ['1. V3 filter clean\n2. AIIMS gasket\n3. Report', ['V3 filter clean', 'AIIMS gasket', 'Report']],
        ['Good morning sir\nToday work\n1) fit 2-way valve\n2) pay 5. 500 bill\nThank you', ['fit 2-way valve', 'pay 5. 500 bill']],
        ['1. V3 filter clean  2. AIIMS gasket  3. Report', ['V3 filter clean', 'AIIMS gasket', 'Report']],
        ['- filter clean\n- gasket change', ['filter clean', 'gasket change']],
        ["Today's work:\nfilter clean\ngasket change", ['filter clean', 'gasket change']],
        ['1. Filter clean\nnear the gate\n2. Gasket', ['Filter clean near the gate', 'Gasket']],
        ['1. Only one work', ['Only one work']],
        ['இன்றைய வேலை\nfilter clean', ['filter clean']],
    ];
    for (const [body, expected] of cases) assert.deepEqual(parseList(body), expected, body);
    for (const body of ['ok sir', 'Meeting at 10.30\nCome soon', 'bill 1.12.26', '- one', 'today work pannala sir', '2 done']) {
        assert.equal(parseList(body), null, body);
    }
});

test('numbers in a done reply', () => {
    const cases = [
        ['1 done', [1]], ['1,3 done', [1, 3]], ['1 and 2 completed sir', [1, 2]], ['done 2', [2]],
        ['1. done\n2. pending\n3. done', [1, 3]], ['2 not done', []], ['1 done, 2 innum illa', [1]],
        ['task no 2 mudinjiduchu', [2]],
        ['done', null], ['1 done?', null], ['done at 5 pm', null], ['1 done 2', null],
    ];
    for (const [body, expected] of cases) assert.deepEqual(parseDoneNumbers(body), expected, body);
});

function setup() {
    const people = parsePeople({ VT: 's1', RK: 's2' });
    const db = openDb(':memory:');
    let n = 0;
    const todoist = {
        createTask: async () => ({ id: `T${++n}` }),
        addComment: async () => {},
        closeTask: async () => {},
    };
    const logs = [];
    const tracker = createTracker({ db, todoist, people, log: (line) => logs.push(line) });
    const send = (id, person, body, { day = 14, hour = 9, quotedId = null } = {}) =>
        tracker.handle({
            id, groupId: 'g', body, quotedId, mentions: [], person, sender: person || 'Guest',
            senderPhone: '911', timestamp: new Date(2026, 11, day, hour) / 1000,
        });
    const all = () => db.prepare('SELECT * FROM tasks ORDER BY id').all();
    const rows = () => all().map((t) => `${t.assignee}: ${t.task_text} ${t.due_date} ${t.status}`);
    const open = () => all().filter((t) => t.status === 'pending').map((t) => t.task_text);
    return { send, rows, open, all, logs };
}

test('a morning list becomes tasks for the sender, due the same day', async () => {
    const { send, rows, open, logs } = setup();
    await send('a', 'VT', '1. Filter clean\n2. Gasket by 16.12.26\n3. Report\n4. Wash car');
    await send('a', 'VT', '1. Filter clean\n2. Gasket by 16.12.26\n3. Report\n4. Wash car');
    assert.deepEqual(rows(), [
        'VT: Filter clean 2026-12-14 pending', 'VT: Gasket 2026-12-16 pending',
        'VT: Report 2026-12-14 pending', 'VT: Wash car 2026-12-14 pending',
    ]);
    await send('b', 'VT', '1,3 done', { hour: 12, quotedId: 'a' });
    assert.deepEqual(open(), ['Gasket', 'Wash car']);
    await send('c', 'VT', 'cleaning done', { hour: 13, quotedId: 'a' }); // not clear which one
    assert.deepEqual(open(), ['Gasket', 'Wash car']);
    await send('d', 'VT', 'car wash done', { hour: 13, quotedId: 'a' });
    assert.deepEqual(open(), ['Gasket']);
    await send('e', 'RK', '2 done', { hour: 14 }); // RK has no list today
    await send('f', 'VT', '2 done', { hour: 14 }); // without a reply
    assert.deepEqual(open(), []);

    await send('x', null, '1. Buy milk\n2. Buy rice');
    assert.equal(rows().length, 4);
    assert.match(logs.at(-1), /Guest \(phone 911\)/);
});

test('done without a number closes the whole list', async () => {
    const { send, open } = setup();
    await send('a', 'VT', '1. Filter clean\n2. Gasket');
    await send('b', 'VT', 'ok all work done sir', { quotedId: 'a' });
    assert.deepEqual(open(), []);
});

test('a task that is written again the next day stays one task', async () => {
    const { send, open, all } = setup();
    await send('a', 'VT', '1. Filter clean\n2. Gasket');
    await send('b', 'VT', '1. New work\n2. filter  clean.', { day: 15 });
    assert.deepEqual(open(), ['Filter clean', 'Gasket', 'New work']);
    await send('c', 'VT', '2 done', { day: 15, hour: 11, quotedId: 'b' });
    assert.deepEqual(open(), ['Gasket', 'New work']);
    assert.equal(new Date(all()[0].completed_at) - new Date(all()[0].assigned_at), 26 * 3600000);
    await send('d', 'VT', '1. New work - done\n2. Gasket - pending', { day: 15, hour: 18 });
    assert.deepEqual(open(), ['Gasket']);
});

test('a TL can give a list to somebody', async () => {
    const { send, rows } = setup();
    await send('a', null, '@VT\n1. Filter clean\n2. Gasket by today');
    assert.deepEqual(rows(), ['VT: Filter clean 2026-12-15 pending', 'VT: Gasket 2026-12-14 pending']);
});

test('the pending list in the group can be answered', async () => {
    const { send, open, all } = setup();
    await send('a', 'VT', '1. Filter clean\n2. Gasket', { day: 13 });
    await send('b', 'RK', '1. Report\n2. Wash car');
    const text = buildPendingText(all(), '2026-12-14');
    assert.match(text, /^\*Pending tasks 14\.12\.26\*\n\n\*RK\*\n1\. Report\n2\. Wash car\n\n\*VT\*\n3\. Filter clean \(target 13\.12\.26\)/);
    assert.equal(parsePendingText(text).length, 4);
    assert.equal(parsePendingText('Pending tasks enna?'), null);

    await send('p', null, text, { hour: 20 });
    assert.equal(all().length, 4);
    await send('q', 'VT', '4 done', { hour: 21, quotedId: 'p' });
    assert.deepEqual(open(), ['Filter clean', 'Report', 'Wash car']);
    await send('r', null, 'done', { hour: 21, quotedId: 'p' }); // whose tasks?
    assert.equal(open().length, 3);
    await send('s', 'RK', 'done', { hour: 21, quotedId: 'p' });
    assert.deepEqual(open(), ['Filter clean']);
});
