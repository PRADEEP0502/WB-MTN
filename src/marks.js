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
const { SAMPLE_SOPS, stepsFrom } = require('./sop');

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
CREATE TABLE IF NOT EXISTS scores (
    id        INTEGER PRIMARY KEY,
    week      TEXT NOT NULL,
    person    TEXT NOT NULL,
    sop       INTEGER NOT NULL,
    ownership INTEGER NOT NULL,
    teamwork  INTEGER NOT NULL,
    remark    TEXT NOT NULL,
    given_by  TEXT NOT NULL,
    given_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    until      INTEGER NOT NULL
);
-- SOPs: the steps for a kind of work (see sop.js). steps is a JSON list.
CREATE TABLE IF NOT EXISTS sops (
    id         INTEGER PRIMARY KEY,
    title      TEXT NOT NULL,
    keywords   TEXT NOT NULL,
    steps      TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
-- The SOP steps ticked for a task in the app.
CREATE TABLE IF NOT EXISTS sop_ticks (
    task_id INTEGER NOT NULL,
    sop_id  INTEGER NOT NULL,
    step    INTEGER NOT NULL,
    by      TEXT NOT NULL,
    at      TEXT NOT NULL,
    PRIMARY KEY (task_id, step)
);
-- Phones that get a notification when their person starts a task.
CREATE TABLE IF NOT EXISTS push_subs (
    endpoint TEXT PRIMARY KEY,
    name     TEXT NOT NULL,
    json     TEXT NOT NULL,
    at       TEXT NOT NULL
);
-- Who got the notification of a task already.
CREATE TABLE IF NOT EXISTS push_sent (
    task_id INTEGER NOT NULL,
    name    TEXT NOT NULL,
    at      TEXT NOT NULL,
    PRIMARY KEY (task_id, name)
);`;

// team.json: { "VT": { "tl": "RAVI" }, "RAVI": {}, "MD": { "role": "MD" } }
// A person with a role (MD, GM or Admin) sees everybody, and has no work of their own here.
const ROLES = ['MD', 'GM', 'Admin'];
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
        .filter((t) => (t.assignee === person || (t.with || []).includes(person)) && t.status !== 'cancelled')
        // Work that did not hold (the problem came back) gives no credit; the rework part counts it.
        .filter((t) => !t.cameBack)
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
        .filter((t) => t.rework_from && t.status !== 'cancelled' && [byId.get(Number(t.rework_from))?.assignee, ...(byId.get(Number(t.rework_from))?.with || [])].includes(person))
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

// The weekly mark, out of 100, in 6 parts. Duration, Punctuality and Rework
// come from the tasks of the week; SOP, Ownership and Team work are given by
// the TL.
const PARTS = [
    { key: 'duration', name: 'Duration', max: 20, auto: true },
    { key: 'punctuality', name: 'Punctuality', max: 20, auto: true },
    { key: 'sop', name: 'SOP', max: 15 },
    { key: 'rework', name: 'Rework', max: 15, auto: true },
    { key: 'ownership', name: 'Ownership', max: 15 },
    { key: 'teamwork', name: 'Team work', max: 15 },
];
const TOTAL = PARTS.reduce((sum, part) => sum + part.max, 0);
const HOUR = 3600000;
const REWORK_MINUS = 5; // for each rework
// Duration: each completed task counts by the time it took.
const speedOf = (ms) => (ms <= 2 * HOUR ? 1 : ms <= 4 * HOUR ? 0.75 : ms <= 8 * HOUR ? 0.5 : 0.25);
const round1 = (v) => Math.round(v * 10) / 10;

// The 3 parts from the tasks. work: from weekWork. { key: { value, why } }
function autoParts(work) {
    const max = Object.fromEntries(PARTS.map((part) => [part.key, part.max]));
    const done = work.list.filter((t) => t.done);
    const duration = done.length
        ? { value: round1((max.duration * done.reduce((sum, t) => sum + speedOf(t.ms), 0)) / done.length), why: `${done.length} completed; full marks up to 2 hrs, less for longer` }
        : { value: 0, why: 'No task completed' };
    const counted = work.done + work.overdue;
    const punctuality = counted
        ? { value: round1((max.punctuality * work.onTime) / counted), why: `${work.onTime} of ${counted} on time` }
        : { value: max.punctuality, why: 'Nothing late' };
    const n = work.rework.length;
    const rework = { value: Math.max(0, max.rework - REWORK_MINUS * n), why: n ? `${n} rework, ${REWORK_MINUS} less each` : 'No rework' };
    return { duration, punctuality, rework };
}

// All 6 parts and the total. row: the TL's scores, or null (not given yet).
function weekScore(work, row) {
    const auto = autoParts(work);
    const parts = PARTS.map((part) => ({
        ...part,
        ...(part.auto ? auto[part.key] : { value: row ? row[part.key] : null, why: row ? 'Given by the TL' : 'TL has not given it yet' }),
    }));
    const total = round1(parts.reduce((sum, part) => sum + (part.value || 0), 0));
    return { parts, total, complete: Boolean(row), remark: row?.remark || '' };
}

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');
const hashPin = (pin, salt) => crypto.scryptSync(pin, salt, 32).toString('hex');

function openMarks(team, file = MARKS_FILE) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    if (file !== ':memory:') removeStaleLock(file);
    const db = new Database(file);
    db.exec('PRAGMA busy_timeout = 3000');
    db.exec(SCHEMA);
    // The first start: sample SOPs, to be changed in the app.
    if (db.all('SELECT COUNT(*) AS n FROM sops')[0].n === 0) {
        for (const s of SAMPLE_SOPS) {
            db.run('INSERT INTO sops (title, keywords, steps, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)',
                [s.title, s.keywords, JSON.stringify(s.steps), 'sample', new Date().toISOString()]);
        }
    }
    const sopRow = (row) => row && { ...row, steps: JSON.parse(row.steps) };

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

        // The newest TL scores (SOP, Ownership, Team work) of each week. { week: row }
        scoresOf(person) {
            const weeks = {};
            for (const row of db.all('SELECT * FROM scores WHERE person = ? ORDER BY id', [person])) weeks[row.week] = row;
            return weeks;
        },

        // Only the TL gives SOP, Ownership and Team work.
        giveScores({ by, person, week, sop, ownership, teamwork, remark = '' }, now = new Date()) {
            if (!team.get(person)?.tl || team.get(person).tl !== by) throw new Error('Only the TL can give these marks.');
            if (!openWeeks(now).includes(week)) throw new Error('This week is closed.');
            const values = { sop, ownership, teamwork };
            for (const part of PARTS.filter((x) => !x.auto)) {
                const v = Number(values[part.key]);
                if (!Number.isInteger(v) || v < 0 || v > part.max) throw new Error(`${part.name} must be a number from 0 to ${part.max}.`);
                values[part.key] = v;
            }
            db.run(
                `INSERT INTO scores (week, person, sop, ownership, teamwork, remark, given_by, given_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                [week, person, values.sop, values.ownership, values.teamwork, String(remark).trim().slice(0, 500), by, now.toISOString()],
            );
        },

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

        sops: () => db.all('SELECT * FROM sops ORDER BY title').map(sopRow),
        sop: (id) => sopRow(db.all('SELECT * FROM sops WHERE id = ?', [Number(id)])[0]),
        // Saves a new SOP (no id) or changes one. Gives its id.
        saveSop({ id, title, keywords, steps }, by, now = new Date()) {
            const list = Array.isArray(steps) ? steps.map((s) => String(s).trim()).filter(Boolean) : stepsFrom(steps);
            const name = String(title || '').trim().slice(0, 100);
            if (!name) throw new Error('Write a name for the SOP.');
            if (list.length === 0) throw new Error('Write at least one step, one on each line.');
            const values = [name, String(keywords || '').trim().slice(0, 300), JSON.stringify(list.map((s) => s.slice(0, 300))), by, now.toISOString()];
            if (id) {
                db.run('UPDATE sops SET title = ?, keywords = ?, steps = ?, updated_by = ?, updated_at = ? WHERE id = ?', [...values, Number(id)]);
                return Number(id);
            }
            db.run('INSERT INTO sops (title, keywords, steps, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)', values);
            return db.all('SELECT MAX(id) AS id FROM sops')[0].id;
        },
        deleteSop: (id) => db.run('DELETE FROM sops WHERE id = ?', [Number(id)]),

        // The ticked steps of a task: { sopId, steps: Set of step numbers, by, at }.
        ticksOf(taskId) {
            const rows = db.all('SELECT * FROM sop_ticks WHERE task_id = ? ORDER BY step', [Number(taskId)]);
            return { sopId: rows[0]?.sop_id ?? null, steps: new Set(rows.map((r) => r.step)), rows };
        },
        // The ticks of a task as they are now in the form (other ticks are removed).
        saveTicks(taskId, sopId, steps, by, now = new Date()) {
            db.run('DELETE FROM sop_ticks WHERE task_id = ?', [Number(taskId)]);
            for (const step of steps) db.run('INSERT INTO sop_ticks (task_id, sop_id, step, by, at) VALUES (?, ?, ?, ?, ?)', [Number(taskId), Number(sopId), step, by, now.toISOString()]);
        },

        addPush(name, sub, now = new Date()) {
            if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint)) throw new Error('Not a push address.');
            db.run('INSERT OR REPLACE INTO push_subs (endpoint, name, json, at) VALUES (?, ?, ?, ?)', [sub.endpoint, name, JSON.stringify(sub), now.toISOString()]);
        },
        pushesOf: (name) => db.all('SELECT * FROM push_subs WHERE name = ?', [name]).map((r) => JSON.parse(r.json)),
        hasPush: (name) => db.all('SELECT endpoint FROM push_subs WHERE name = ?', [name]).length > 0,
        removePush: (endpoint) => db.run('DELETE FROM push_subs WHERE endpoint = ?', [endpoint]),
        wasPushed: (taskId, name) => db.all('SELECT task_id FROM push_sent WHERE task_id = ? AND name = ?', [Number(taskId), name]).length > 0,
        notePushed: (taskId, name, now = new Date()) => db.run('INSERT OR IGNORE INTO push_sent (task_id, name, at) VALUES (?, ?, ?)', [Number(taskId), name, now.toISOString()]),

        close: () => db.close(),
    };
}

module.exports = { PARTS, TOTAL, autoParts, weekScore, parseTeam, loadTeam, openMarks, weekWork, weekOf, openWeeks, addDays, MAX_MARK };
