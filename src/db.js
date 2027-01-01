'use strict';

// Uses node-sqlite3-wasm, not better-sqlite3: Windows application control can
// block better-sqlite3's native file. The database file format is the same, and
// prepare() below keeps the better-sqlite3 style, so switching back is easy.

const fs = require('fs');
const path = require('path');
const { Database } = require('node-sqlite3-wasm');

const DB_FILE = path.join(__dirname, '..', 'data', 'tasks.db');
const STALE_LOCK_MS = 30000;

// assigned_at and completed_at are ISO times (UTC). due_date is a local YYYY-MM-DD.
// area is the machine or place said in a voice message (see areas.js).
// status is 'pending', 'completed' or 'cancelled' (deleted in Todoist). todoist_commented / todoist_closed record
// which Todoist steps are finished, so failed steps can be retried safely.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS tasks (
    id                INTEGER PRIMARY KEY,
    wa_msg_id         TEXT NOT NULL,
    group_id          TEXT NOT NULL,
    assignee          TEXT NOT NULL,
    task_text         TEXT NOT NULL,
    assigned_at       TEXT NOT NULL,
    due_date          TEXT NOT NULL,
    todoist_task_id   TEXT,
    status            TEXT NOT NULL DEFAULT 'pending',
    completed_at      TEXT,
    assigned_by       TEXT,
    completed_by      TEXT,
    todoist_commented INTEGER NOT NULL DEFAULT 0,
    todoist_closed    INTEGER NOT NULL DEFAULT 0,
    UNIQUE (group_id, wa_msg_id, assignee)
);
CREATE TABLE IF NOT EXISTS last_seen (
    group_id  TEXT PRIMARY KEY,
    timestamp INTEGER NOT NULL
);
-- Messages that answer a task message. root_id is the task message, so a "done"
-- reply to one of these answers also finds the task.
CREATE TABLE IF NOT EXISTS links (
    group_id  TEXT NOT NULL,
    wa_msg_id TEXT NOT NULL,
    root_id   TEXT NOT NULL,
    PRIMARY KEY (group_id, wa_msg_id)
);
-- Lists of work. person is who wrote it, or '' for our own list of pending tasks.
CREATE TABLE IF NOT EXISTS lists (
    group_id  TEXT NOT NULL,
    wa_msg_id TEXT NOT NULL,
    person    TEXT NOT NULL,
    sent_at   TEXT NOT NULL,
    PRIMARY KEY (group_id, wa_msg_id)
);
-- A task that is written again in a later list. wa_msg_id is the place in that
-- list, in the same form as in tasks: "id" for the first line, then "id#1", "id#2".
CREATE TABLE IF NOT EXISTS aliases (
    group_id  TEXT NOT NULL,
    wa_msg_id TEXT NOT NULL,
    task_id   INTEGER NOT NULL,
    PRIMARY KEY (group_id, wa_msg_id, task_id)
);
-- One row for each voice message. status is 'new' (not analyzed yet), 'waiting'
-- (nobody is named, needs an "@name" reply), 'done' (tasks made), 'reply' (it
-- answered another message), 'other' (no task in it) or 'failed'.
-- assign_* and done_* keep replies that came before the tasks were made.
CREATE TABLE IF NOT EXISTS voice (
    group_id   TEXT NOT NULL,
    wa_msg_id  TEXT NOT NULL,
    full_id    TEXT NOT NULL,
    sent_at    TEXT NOT NULL,
    sender     TEXT,
    quoted_id  TEXT,
    status     TEXT NOT NULL DEFAULT 'new',
    answer     TEXT,
    tries      INTEGER NOT NULL DEFAULT 0,
    next_try   INTEGER NOT NULL DEFAULT 0,
    assign_to  TEXT,
    assign_due TEXT,
    done_at    TEXT,
    done_by    TEXT,
    PRIMARY KEY (group_id, wa_msg_id)
);
-- Every group message, for the app's WhatsApp page. notes: what the bot did with it
-- (a JSON list of its log lines). Kept for MESSAGE_DAYS days.
CREATE TABLE IF NOT EXISTS messages (
    group_id   TEXT NOT NULL,
    wa_msg_id  TEXT NOT NULL,
    group_name TEXT,
    sent_at    TEXT NOT NULL,
    sender     TEXT,
    kind       TEXT NOT NULL,
    body       TEXT,
    notes      TEXT,
    PRIMARY KEY (group_id, wa_msg_id)
);
CREATE INDEX IF NOT EXISTS messages_sent ON messages (sent_at);
CREATE TABLE IF NOT EXISTS area_list (
    id   INTEGER PRIMARY KEY CHECK (id = 1),
    json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pmt_list (
    id   INTEGER PRIMARY KEY CHECK (id = 1),
    json TEXT NOT NULL,
    at   TEXT NOT NULL
);`;

// The library locks with a "<file>.lock" folder, held only for a moment. If the
// PC was switched off during a write the folder stays, so remove an old one.
function removeStaleLock(file) {
    const lock = `${file}.lock`;
    const info = fs.statSync(lock, { throwIfNoEntry: false });
    if (info && Date.now() - info.mtimeMs > STALE_LOCK_MS) {
        fs.rmSync(lock, { recursive: true, force: true });
    }
}

function openDb(file = DB_FILE) {
    if (file !== ':memory:') {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        removeStaleLock(file);
    }
    const db = new Database(file);
    // The bot, the report and the marks page can use the file at the same time.
    db.exec('PRAGMA busy_timeout = 3000');
    db.exec(SCHEMA);
    // Databases made by the first version do not have these columns.
    const columns = db.all('PRAGMA table_info(tasks)').map((c) => c.name);
    for (const name of ['assigned_by', 'completed_by', 'area', 'machine', 'started_at', 'started_by', 'started_noted', 'todoist_uid', 'early_c_by', 'priority', 'voice_wait', 'todoist_rename', 'helpers', 'finishers']) {
        if (!columns.includes(name)) db.exec(`ALTER TABLE tasks ADD COLUMN ${name} TEXT`);
    }
    // A rework (the same problem came back): rework_of is the first task (35 for
    // "35-1"), rework_no the 1 of "35-1", rework_from the task whose work did not
    // hold. rework_checked: the bot looked for an older task of the same problem.
    for (const name of ['rework_of', 'rework_no', 'rework_from']) {
        if (!columns.includes(name)) db.exec(`ALTER TABLE tasks ADD COLUMN ${name} INTEGER`);
    }
    if (!columns.includes('rework_checked')) db.exec('ALTER TABLE tasks ADD COLUMN rework_checked TEXT');
    // "s" sent to a voice message that is not read yet.
    const voiceColumns = db.all('PRAGMA table_info(voice)').map((c) => c.name);
    for (const name of ['start_at', 'start_by']) {
        if (!voiceColumns.includes(name)) db.exec(`ALTER TABLE voice ADD COLUMN ${name} TEXT`);
    }

    const statements = [];
    return {
        prepare(sql) {
            const statement = db.prepare(sql);
            statements.push(statement);
            return {
                run: (...values) => statement.run(values),
                // Not statement.get(): it keeps the file locked after reading the row.
                get: (...values) => statement.all(values)[0],
                all: (...values) => statement.all(values),
            };
        },
        close() {
            // The file stays open until every statement is finished.
            for (const statement of statements) statement.finalize();
            db.close();
        },
    };
}

// Machines with their Todoist section, saved by the bot for the app's Machines page.
const saveAreas = (db, areas) =>
    db.prepare('INSERT OR REPLACE INTO area_list (id, json) VALUES (1, ?)')
        .run(JSON.stringify(areas.map(({ name, section }) => ({ name, section }))));
// The PMT checklist from Todoist (see pmt.js), for the app.
const savePmt = (db, list, at = new Date()) =>
    db.prepare('INSERT OR REPLACE INTO pmt_list (id, json, at) VALUES (1, ?, ?)').run(JSON.stringify(list), at.toISOString());
const readPmt = (db) => {
    const row = db.prepare('SELECT json, at FROM pmt_list WHERE id = 1').get();
    return row ? { ...JSON.parse(row.json), at: row.at } : null;
};
const readAreas = (db) => JSON.parse(db.prepare('SELECT json FROM area_list WHERE id = 1').get()?.json || '[]');

module.exports = { DB_FILE, openDb, removeStaleLock, saveAreas, readAreas, savePmt, readPmt };
