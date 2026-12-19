'use strict';

// Opens the performance marks page. Run with: npm run marks

const os = require('os');
const { loadGroupIds, loadPendingPhoto } = require('../src/config'); // also reads .env
const { openDb, readAreas } = require('../src/db');
const { loadTeam, openMarks } = require('../src/marks');
const { createMarksServer } = require('../src/marks-web');

const PORT = Number(process.env.MARKS_PORT) || 3000;
// 127.0.0.1 = only this computer. 0.0.0.0 = also phones on the office Wi-Fi.
const HOST = (process.env.MARKS_HOST || '').trim() || '127.0.0.1';

// Opens the bot's database only for a moment, so the bot is never blocked.
function read(what) {
    const db = openDb();
    try {
        return what(db);
    } finally {
        db.close();
    }
}
const readTasks = () => read((db) => db.prepare('SELECT * FROM tasks ORDER BY assigned_at').all());

try {
    const team = loadTeam();
    const photo = process.env.WA_GROUP_IDS ? loadPendingPhoto(loadGroupIds()) : null;
    const server = createMarksServer({ team, marks: openMarks(team), readTasks, readAreas: () => read(readAreas), photo });
    server.on('error', (error) => {
        const inUse = error.code === 'EADDRINUSE';
        console.error('Error:', inUse ? `Port ${PORT} is in use. Is the page already open?` : error.message);
        process.exit(1);
    });
    server.listen(PORT, HOST, () => {
        console.log(`Performance marks page: http://localhost:${PORT}`);
        if (HOST === '0.0.0.0') {
            const addresses = Object.values(os.networkInterfaces())
                .flat()
                .filter((a) => a.family === 'IPv4' && !a.internal);
            for (const a of addresses) console.log(`On a phone (same Wi-Fi):  http://${a.address}:${PORT}`);
        }
        console.log('Keep this terminal open. Press Ctrl+C to stop.');
    });
} catch (error) {
    console.error('Error:', error.message);
    process.exitCode = 1;
}
