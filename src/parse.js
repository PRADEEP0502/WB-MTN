'use strict';

// Pure text and date functions. Nothing here talks to WhatsApp or Todoist.

const pad = (n) => String(n).padStart(2, '0');
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Dates are kept as local 'YYYY-MM-DD' text, which also sorts correctly.
function toIsoDate(date) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function addDays(date, days) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

const nextDay = (date) => toIsoDate(addDays(date, 1));

// '2026-12-08' -> '08.12.26'
function toShortDate(isoDate) {
    const [y, m, d] = isoDate.split('-');
    return `${d}.${m}.${y.slice(2)}`;
}

const NUMERIC = String.raw`(?<![\d./-])(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?![./-]?\d)`;
const WORD = String.raw`\b(today|tomorrow|tommorow|tomorow|tommorrow|tmrw|tmr)\b(?!['’]s)`;
const PREFIX = String.raw`\b(?:on or before|before|by|due(?: on)?|target(?: date)?)\s*[:-]?\s*`;
const AT_END = String.raw`[\s.!,]*$`;

function numericToIso([, d, m, y]) {
    const year = y.length === 2 ? 2000 + Number(y) : Number(y);
    const date = new Date(year, m - 1, Number(d));
    const isReal = date.getMonth() === m - 1 && date.getDate() === Number(d);
    return isReal ? toIsoDate(date) : null;
}

function wordToIso([, word], assignedAt) {
    return toIsoDate(addDays(assignedAt, word.toLowerCase() === 'today' ? 0 : 1));
}

// Most certain pattern first. strip = remove the matched part from the text.
// Without a word like "by", a past date is probably something else
// ("bill dated 01.12.26"), so it is not used as the target.
const DATE_RULES = [
    { source: PREFIX + NUMERIC, toIso: numericToIso, strip: true },
    { source: PREFIX + WORD, toIso: wordToIso, strip: true },
    { source: NUMERIC + AT_END, toIso: numericToIso, strip: true, notPast: true },
    { source: WORD + AT_END, toIso: wordToIso, strip: true },
    { source: NUMERIC, toIso: numericToIso, strip: false, notPast: true },
    { source: WORD, toIso: wordToIso, strip: false },
];

// Finds the target date. Returns { dueDate, text } where text no longer has
// the "by <date>" part. With no date in the message, the due date is the next day.
function extractDueDate(text, assignedAt) {
    const today = toIsoDate(assignedAt);

    for (const { source, toIso, strip, notPast } of DATE_RULES) {
        for (const match of text.matchAll(new RegExp(source, 'gi'))) {
            const dueDate = toIso(match, assignedAt);
            if (!dueDate || (notPast && dueDate < today)) continue;
            const rest = strip
                ? text.slice(0, match.index) + ' ' + text.slice(match.index + match[0].length)
                : text;
            return { dueDate, text: rest, hasDate: true };
        }
    }
    return { dueDate: nextDay(assignedAt), text, hasDate: false };
}

function tidy(text) {
    return text
        .replace(/\s+/g, ' ')
        .replace(/\s+([,.])/g, '$1')
        .replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '');
}

// people:   [{ name, section, phones: ['9198...'] }]
// mentions: [{ token, phone }] for names picked from WhatsApp's "@" list.
//           token is the number that appears in the text, phone the real number.
// Returns null when no known person is tagged.
function parseTask(body, people, mentions, assignedAt) {
    const assignees = [];
    let text = body;

    // Longest names first, so "@Anna Raj" is not read as "@Anna".
    for (const person of [...people].sort((a, b) => b.name.length - a.name.length)) {
        const tokens = mentions
            .filter((m) => person.phones.includes(m.phone) || person.phones.includes(m.token))
            .map((m) => m.token);
        const options = [person.name, ...tokens].map(escapeRegex).join('|');
        const tag = new RegExp(
            String.raw`(?<![\p{L}\p{N}_.@])@\s?(?:${options})(?![\p{L}\p{N}_])`,
            'giu',
        );
        const without = text.replace(tag, ' ');
        if (without !== text) {
            assignees.push(person);
            text = without;
        }
    }
    if (assignees.length === 0) return null;

    const due = extractDueDate(text, assignedAt);
    return { assignees, taskText: tidy(due.text), dueDate: due.dueDate, hasDate: due.hasDate };
}

// Includes common spellings of mudinjiduchu and mudichitten.
const DONE = String.raw`(?:done|completed?|finished|mudin[jc]h?[iu]d[iu]?ch+u|mudich+[iu]?t+[ea]n)`;
const STARTS_DONE = new RegExp(
    String.raw`^[^\p{L}]*(?:(?:ok|okay|yes|work|all)[^\p{L}]+)*${DONE}(?!\p{L})`,
    'iu',
);
const HAS_DONE = new RegExp(String.raw`(?<!\p{L})${DONE}(?!\p{L})`, 'iu');
const NEGATIVE_AFTER = /^[^\p{L}]*(?:illa|illai|ille|aagala|pannala|by|tomorrow)(?!\p{L})/iu;
const NEGATIVE =
    /(?<!\p{L})(?:not|never|yet|pending|illa|illai|ille|innum|when|will|to be|almost|partially|half)(?!\p{L})|n['’]t(?!\p{L})/iu;

// True for "done", "ok done", "key given, work completed". False for
// "not done", "done?", "will be completed tomorrow".
function isCompletion(body) {
    if (body.includes('?')) return false;
    const start = body.match(STARTS_DONE);
    if (start) return !NEGATIVE_AFTER.test(body.slice(start[0].length));
    return HAS_DONE.test(body) && !NEGATIVE.test(body);
}

// Office time is counted in hours: "14 hrs 5 mins".
function formatDuration(ms) {
    const minutes = Math.max(0, Math.floor(ms / 60000));
    return `${Math.floor(minutes / 60)} hrs ${minutes % 60} mins`;
}

// Office hours, as minutes after midnight. OFFICE_HOURS=08:00-20:00 in .env.
function officeHours() {
    const match = /^\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*$/.exec(process.env.OFFICE_HOURS || '');
    if (!match) return { start: 8 * 60, end: 20 * 60 };
    const [, h1, m1, h2, m2] = match.map(Number);
    return { start: h1 * 60 + m1, end: h2 * 60 + m2 };
}

// Only the time inside office hours counts. Sunday does not count.
// A task given at 7 pm and done at 9 am the next day took 2 hours.
function officeMs(from, to, hours = officeHours()) {
    const start = new Date(from);
    const end = new Date(to);
    let total = 0;
    let day = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    while (day < end) {
        const open = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, hours.start);
        const close = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, hours.end);
        const a = Math.max(open, start);
        const b = Math.min(close, end);
        if (b > a && day.getDay() !== 0) total += b - a;
        day = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
    }
    return total;
}

// How long a completed task took, in office time.
const taskMs = (task) => officeMs(task.assigned_at, task.completed_at);

// "<assign date>, <task text>, <target date>". Todoist allows 500 characters.
// The task ID people see: 01, 02, ... 99, 100 (the database id, at least two digits).
const taskNo = (id) => String(Number(id)).padStart(2, '0');

// "01, 17.12.26, S3, Fix the pipe leakage, IDD:". The date after IDD is filled in
// by hand in Todoist; the target date itself is the Todoist due date.
function buildTitle(assignedAt, taskText, machine = '', id = null) {
    const short = taskText.length > 450 ? `${taskText.slice(0, 449)}…` : taskText;
    return [id === null ? '' : taskNo(id), toShortDate(toIsoDate(assignedAt)), machine, short, 'IDD:'].filter(Boolean).join(', ');
}

module.exports = {
    parseTask,
    extractDueDate,
    tidy,
    isCompletion,
    formatDuration,
    officeMs,
    taskMs,
    buildTitle,
    taskNo,
    toIsoDate,
    toShortDate,
    nextDay,
};
