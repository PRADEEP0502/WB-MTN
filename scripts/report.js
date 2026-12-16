'use strict';

// Prints the task report for each person. Run with: npm run report

const { openDb } = require('../src/db');
const { buildReport, buildTaskTimes } = require('../src/report');
const { toIsoDate } = require('../src/parse');

const db = openDb();
const rows = buildReport(db, toIsoDate(new Date()));
const times = buildTaskTimes(db);
db.close();

if (rows.length === 0) {
    console.log('No tasks yet.');
} else {
    console.table(Object.fromEntries(rows.map(({ Person, ...rest }) => [Person, rest])));
    console.log('Pending includes overdue tasks.');
    if (times.length > 0) {
        console.log('\nTime taken for each completed task:');
        console.table(times);
    }
}
