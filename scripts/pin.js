'use strict';

// Makes a new login PIN.
//   npm run pin -- VT        a new PIN for VT
//   npm run pin -- --all     a PIN for everybody in team.json who has none yet
// The login ID is the name, as written in team.json (capitals do not matter).

const { loadTeam, openMarks } = require('../src/marks');

try {
    const team = loadTeam();
    const name = process.argv.slice(2).join(' ').trim();
    if (!name) throw new Error(`Write a name, for example: npm run pin -- ${[...team.keys()][0]}, or --all for everybody`);
    const marks = openMarks(team);
    if (name === '--all') {
        const lines = [];
        for (const person of team.keys()) {
            lines.push(marks.hasPin(person) ? `${person}: has a PIN already` : `${person}  PIN: ${marks.newPin(person)}`);
        }
        console.log(lines.join('\n'));
        console.log('\nID = the name above. Give each PIN only to that person. It is not shown again.');
        console.log('Somebody forgot the PIN: npm run pin -- NAME');
    } else {
        console.log(`New PIN for ${name}: ${marks.newPin(name)}`);
        console.log('Give it only to this person. It is not shown again. The old PIN does not work any more.');
    }
    marks.close();
} catch (error) {
    console.error('Error:', error.message);
    process.exitCode = 1;
}
