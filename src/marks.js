'use strict';

// Weekly performance marks. Each week a team member (TM) gives one mark for
// their own work, and their team leader (TL) gives one mark. The two marks are
// kept apart. The bot never gives a mark itself.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Database } = require('node-sqlite3-wasm');
const { toIsoDate, taskMs, taskNo } = require('./parse');
const { removeStaleLock } = require('./db');

const ROOT = path.join(__dirname, '..');
const MARKS_FILE = path.join(ROOT, 'data', 'marks.db');
const MAX_MARK = 10;

// Old marks are never changed or deleted. A correction is a new row, and the
// newest row counts.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
    name     TEXT PRIMARY KEY,
    salt     TEXT NOT NULL,
    pin_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS marks (
    id       INTEGER PRIMARY KEY,
    week     TEXT NOT NULL,
    person   TEXT NOT NULL,
    kind     TEXT NOT NULL CHECK (kind IN ('TM', 'TL')),
    mark     INTEGER NOT NULL,
    remark   TEXT NOT NULL,
    given_by TEXT NOT NULL,
    given_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    until      INTEGER NOT NULL
);`;

// team.json: { "VT": { "tl": "RAVI" }, "RAVI": {}, "MD": { "role": "MD" } }
// A person with a role (MD or Admin) sees everybody, and has no work of their own here.
const ROLES = ['MD', 'Admin'];
function parseTeam(json) {
    const team = new Map(Object.entries(json).map(([name, v]) => [name, { tl: v?.tl || null, role: v?.role || null }]));
    for (const [name, { tl, role }] of team) {
        if (role && !ROLES.includes(role)) throw new Error(`team.json: the role of "${name}" must be ${ROLES.join(' or ')}`);
        if (role && tl) throw new Error(`team.json: "${name}" has a role, so they cannot have a TL`);
        if (tl && !team.has(tl)) throw new Error(`team.json: "${tl}" (TL of "${name}") is not in the list`);
        if (tl === name) throw new Error(`team.json: "${name}" cannot be their own TL`);
    }
    if (team.size === 0) throw new Error('team.json has no people in it');
    return team;
}

function loadTeam() {
    const file = path.join(ROOT, 'team.json');
    if (!fs.existsSync(file)) throw new Error('team.json not found. Copy team.example.json to team.json');
    try {
        return parseTeam(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')));
    } catch (error) {
        throw error instanceof SyntaxError
            ? new Error(`team.json is not valid JSON: ${error.message}`)
            : error;
    }
}

const toDate = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d);
};
const addDays = (iso, days) => {
    const d = toDate(iso);
    return toIsoDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + days));
};

// Weeks run from Monday to Sunday. A week is named by its Monday, 'YYYY-MM-DD'.
const weekOf = (date) => addDays(toIsoDate(date), -((date.getDay() + 6) % 7));

// Marks can be given for this week and last week.
const openWeeks = (now) => [weekOf(now), addDays(weekOf(now), -7)];

// The work of one person in one week, from the bot's task list.
function weekWork(tasks, person, week, now) {
    const start = toDate(week);
    const weekEnd = toDate(addDays(week, 7));
    const end = weekEnd < now ? weekEnd : now;

    const list = tasks
        .filter((t) => t.assignee === person && t.status !== 'cancelled')
        .filter((t) => new Date(t.assigned_at) < end)
        .filter((t) => !t.completed_at || new Date(t.completed_at) >= start)
        .map((t) => {
            const done = Boolean(t.completed_at) && new Date(t.completed_at) < end;
            const late = (done ? toIsoDate(new Date(t.completed_at)) : toIsoDate(end)) > t.due_date;
            return {
                text: t.task_text,
                assignedAt: t.assigned_at,
                dueDate: t.due_date,
                done,
                late,
                ms: done ? taskMs(t) : null,
            };
        });
    const done = list.filter((t) => t.done);
    // Rework: the same problem came back this week after this person did the work.
    const byId = new Map(tasks.map((t) => [Number(t.id), t]));
    const rework = tasks
        .filter((t) => t.rework_from && t.status !== 'cancelled' && byId.get(Number(t.rework_from))?.assignee === person)
        .filter((t) => new Date(t.assigned_at) >= start && new Date(t.assigned_at) < end)
        .map((t) => ({ id: t.id, no: taskNo(t), of: taskNo(byId.get(Number(t.rework_from))), text: t.task_text, date: toIsoDate(new Date(t.assigned_at)) }));
    return {
        rework,
        list,
        given: list.filter((t) => new Date(t.assignedAt) >= start).length,
        done: done.length,
        onTime: done.filter((t) => !t.late).length,
        open: list.length - done.length,
        overdue: list.filter((t) => !t.done && t.late).length,
        avgMs: done.length ? done.reduce((sum, t) => sum + t.ms, 0) / done.length : null,
    };
}

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');
const hashPin = (pin, salt) => crypto.scryptSync(pin, salt, 32).toString('hex');

function openMarks(team, file = MARKS_FILE) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    if (file !== ':memory:') removeStaleLock(file);
    const db = new Database(file);
    db.exec('PRAGMA busy_timeout = 3000');
    db.exec(SCHEMA);

    // The newest mark of each kind, for each week. { week: { TM: row, TL: row } }
    function marksOf(person) {
        const weeks = {};
        for (const row of db.all('SELECT * FROM marks WHERE person = ? ORDER BY id', [person])) {
            (weeks[row.week] ??= {})[row.kind] = row;
        }
        return weeks;
    }

    return {
        marksOf,

        // Makes a new PIN. Only its hash is saved, so it can be shown only once.
        newPin(name) {
            if (!team.has(name)) throw new Error(`"${name}" is not in team.json`);
            const pin = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
            const salt = crypto.randomBytes(16).toString('hex');
            db.run('INSERT OR REPLACE INTO users (name, salt, pin_hash) VALUES (?, ?, ?)', [
                name,
                salt,
                hashPin(pin, salt),
            ]);
            // A new PIN also logs this person out on every phone.
            db.run('DELETE FROM sessions WHERE name = ?', [name]);
            return pin;
        },

        hasPin(name) {
            return db.all('SELECT name FROM users WHERE name = ?', [name]).length > 0;
        },

        checkPin(name, pin) {
            const user = team.has(name) && db.all('SELECT * FROM users WHERE name = ?', [name])[0];
            if (!user) return false;
            return crypto.timingSafeEqual(
                Buffer.from(hashPin(pin, user.salt), 'hex'),
                Buffer.from(user.pin_hash, 'hex'),
            );
        },

        // Logins are kept in the file, so a restart does not log anybody out. Only
        // a hash of the token is saved: the file alone does not give a login.
        startSession(name, until) {
            const token = crypto.randomBytes(32).toString('hex');
            db.run('DELETE FROM sessions WHERE until < ?', [Date.now()]);
            db.run('INSERT INTO sessions (token_hash, name, until) VALUES (?, ?, ?)', [hashToken(token), name, until]);
            return token;
        },

        sessionName(token) {
            const row = db.all('SELECT * FROM sessions WHERE token_hash = ?', [hashToken(token)])[0];
            return row && row.until > Date.now() && team.has(row.name) ? row.name : null;
        },

        endSession(token) {
            db.run('DELETE FROM sessions WHERE token_hash = ?', [hashToken(token)]);
        },

        // kind follows from who gives the mark: yourself (TM) or your team member (TL).
        giveMark({ by, person, week, mark, remark = '' }, now = new Date()) {
            const tl = team.get(person)?.tl;
            const kind = by === person && tl ? 'TM' : tl && by === tl ? 'TL' : null;
            if (!kind) throw new Error('You cannot give a mark for this person.');
            if (!openWeeks(now).includes(week)) throw new Error('This week is closed.');
            const value = Number(mark);
            if (!Number.isInteger(value) || value < 1 || value > MAX_MARK) {
                throw new Error(`The mark must be a number from 1 to ${MAX_MARK}.`);
            }
            if (kind === 'TM' && marksOf(person)[week]?.TL) {
                throw new Error('Your TL already gave a mark, so you cannot change yours.');
            }
            db.run(
                `INSERT INTO marks (week, person, kind, mark, remark, given_by, given_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [week, person, kind, value, remark.trim().slice(0, 500), by, now.toISOString()],
            );
        },

        close: () => db.close(),
    };
}

module.exports = { parseTeam, loadTeam, openMarks, weekWork, weekOf, openWeeks, addDays, MAX_MARK };
