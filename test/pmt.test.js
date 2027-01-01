'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { pmtAreas, pmtChecklist, pmtCounts, pmtChecksOn, shortProjectName } = require('../src/pmt');

const project = { id: 'P1', name: '🇨🇦 PMT-SOFTFLOW BULK ♻️♻️' };
const sections = [{ id: 'S1', project_id: 'P1', name: 'SOFTFLOW BULK' }, { id: 'X', project_id: 'other', name: 'NO' }];
const tasks = [
    { id: 'h6', content: '* 6T', section_id: 'S1', due: { date: '2026-12-21', is_recurring: true, string: 'every Monday' } },
    { id: 'a', parent_id: 'h6', content: 'Vibration should check', due: { date: '2026-12-21', is_recurring: true, string: 'every Monday' } },
    { id: 'b', parent_id: 'h6', responsible_uid: 77, content: 'Air leak should check', due: { date: '2026-12-30', is_recurring: true, string: 'every Wednesday' } },
    { id: 'c', parent_id: 'h6', content: 'Safety valve', due: { date: '2027-03-01', is_recurring: true, string: 'every 3 months' } },
    { id: 'l', content: '13.05.23, Slit opener nozzle clean', due: { date: '2026-12-28', is_recurring: true, string: 'every Monday' } },
];

test('PMT: machines and checklist from the Todoist PMT projects', () => {
    const areas = pmtAreas(project, tasks, sections);
    assert.deepEqual(areas.map((a) => [a.name, a.sectionId, a.projectId, a.section]), [['6T', 'S1', 'P1', 'SOFTFLOW BULK']]);
    assert.equal(shortProjectName(project.name), 'Softflow Bulk');
    assert.equal(shortProjectName('🇨🇦 PMT- FINISHING & COMMON ♻️♻️'), 'Finishing & Common');
    const list = pmtChecklist([project], () => tasks, sections);
    const [p] = list.projects;
    assert.equal(p.name, 'Softflow Bulk');
    assert.deepEqual(p.machines.map((m) => [m.name, m.items.length]), [['6T', 3], ['Other', 1]]);
    assert.deepEqual(p.machines[1].items[0], { text: 'Slit opener nozzle clean', due: '2026-12-28', every: 'every Monday', who: null });
    assert.deepEqual(pmtCounts(p.machines[0].items, '2026-12-30'), { overdue: 1, dueToday: 1, ok: 1, all: 3 });
    // The person a check is assigned to in Todoist, for the PMT Report of the day before.
    const named = pmtChecklist([project], () => tasks, sections, (uid) => (uid === '77' ? 'VT' : null));
    assert.deepEqual(pmtChecksOn(named, '2026-12-30'), [{ who: 'VT', text: 'Air leak should check', machine: '6T', project: 'Softflow Bulk', due: '2026-12-30' }]);
    assert.deepEqual(pmtChecksOn(named, '2026-12-28').map((c) => [c.who, c.machine]), [[null, '']]);
    assert.deepEqual(pmtChecksOn(null, '2026-12-28'), []);
});
