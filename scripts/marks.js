'use strict';

// Opens the performance marks page. Run with: npm run marks

const os = require('os');
const { loadGroupIds, loadPendingPhoto, loadPmtGroups } = require('../src/config'); // also reads .env
const fs = require('fs');
const { DB_FILE, openDb, readAreas, readPmt } = require('../src/db');
const { loadTeam, openMarks } = require('../src/marks');
const { createMarksServer } = require('../src/marks-web');
const { completeViaBot } = require('../src/bot-api');
const { loadKeys } = require('../src/push');
const { createHrms } = require('../src/hrms');

// A new start of a task: a notification to the phones of its people.
const NOTIFY_MS = 20000;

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
// Opening the file takes about 0.2 seconds, so the rows are kept until the bot
// changes the file.
function cached(what) {
    let stamp = '';
    let rows;
    return () => {
        let now = '';
        try {
            const s = fs.statSync(DB_FILE);
            now = `${s.mtimeMs}:${s.size}`;
        } catch {
            // no file yet: openDb makes it
        }
        if (!now || now !== stamp) {
            rows = read(what);
            stamp = now;
        }
        return rows;
    };
}
// A task from a PMT group (PMT_GROUP_IDS) has pmt: true.
const pmtGroups = new Set(loadPmtGroups());
const readTasks = cached((db) => db.prepare('SELECT * FROM tasks ORDER BY assigned_at').all()
    .map((t) => ({ ...t, pmt: pmtGroups.has(t.group_id) })));
const readAreaList = cached(readAreas);
const readPmtList = cached(readPmt);
// The last MESSAGE_DAYS days of group messages, with their voice rows.
const MESSAGE_DAYS = 8;
const readMessages = cached((db) => {
    const since = new Date(Date.now() - MESSAGE_DAYS * 86400000).toISOString();
    return {
        messages: db.prepare('SELECT * FROM messages WHERE sent_at >= ? ORDER BY sent_at DESC').all(since),
        voices: db.prepare('SELECT group_id, wa_msg_id, status, tries, answer FROM voice WHERE sent_at >= ?').all(since),
    };
});

try {
    const team = loadTeam();
    const photo = process.env.WA_GROUP_IDS ? loadPendingPhoto(loadGroupIds()) : null;
    // Punctuality from our HRMS (HRMS_URL in .env, "hrms" ticket numbers in team.json).
    const hrms = createHrms({ url: process.env.HRMS_URL, user: process.env.HRMS_USER, password: process.env.HRMS_PASSWORD, team });
    if (hrms.on) {
        hrms.start()?.then(() => console.log(`HRMS attendance: ${hrms.readAt() ? 'read' : 'not read yet'}`));
    } else if (process.env.HRMS_URL) {
        console.log('HRMS_URL is set, but nobody in team.json has an "hrms" ticket number. Punctuality is given by the TL.');
    }
    const server = createMarksServer({ team, marks: openMarks(team), readTasks, readAreas: readAreaList, readPmt: readPmtList, readMessages, photo, completeTask: completeViaBot, pushKeys: loadKeys(), attendance: (person, week) => hrms.weekOf(person, week) });
    let notifying = false;
    setInterval(() => {
        if (notifying) return;
        notifying = true;
        server.notifyStarts().catch((error) => console.error('[Notify]', error.message)).finally(() => { notifying = false; });
    }, NOTIFY_MS);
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
