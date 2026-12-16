'use strict';

// Makes a new login PIN for one person. Run with: npm run pin -- VT

const { loadTeam, openMarks } = require('../src/marks');

try {
    const team = loadTeam();
    const name = process.argv.slice(2).join(' ');
    if (!name) throw new Error(`Write a name, for example: npm run pin -- ${[...team.keys()][0]}`);
    const marks = openMarks(team);
    console.log(`New PIN for ${name}: ${marks.newPin(name)}`);
    console.log('Give it only to this person. It is not shown again. The old PIN does not work any more.');
    marks.close();
} catch (error) {
    console.error('Error:', error.message);
    process.exitCode = 1;
}
