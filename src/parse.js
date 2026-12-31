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

// Words that ask for work or tell about a problem, in English, Tanglish and Tamil.
const WORK = new RegExp(
    String.raw`(?<![\p{L}\p{M}])(?:check|repair|fix|clean|change|replace|service|install|weld|welding|adjust|grease|arrange|` +
        String.raw`needs?|needed|must|should|not working|not coming|leak(?:age|ing|s)?|broken?|damaged?|fault|problem|issue|complaint|` +
        String.raw`breakdown|stopped|jam|noise|sound|tripp?(?:ed|ing)?|` +
        String.raw`pann?unga|paa?runga|maa?th+unga|podunga|vendum|\p{L}+num|aagala|` +
        String.raw`செக்|ரிப்பேர்|லீக்|க்ளீன்|கிளீன்|பிரச்சனை|பிரச்சினை|பண்ணுங்க|பாருங்க|மாத்துங்க|போடுங்க|வேண்டும்|ஆகல|[\p{L}\p{M}]+ணும்)(?![\p{L}\p{M}])`,
    'iu',
);
// Work that is already done, or a message that only looks like work.
const NOT_WORK = new RegExp(
    String.raw`(?<!\p{L})(?:no (?:problem|issue)s?|leave|solved|rectified|pann?i?t+(?:en|om|anga|aanga)|pann?i?y?aa?chu)(?!\p{L})|` +
        String.raw`(?<!\b(?:be|not|get)\s+)\b(?:checked|repaired|fixed|cleaned|changed|replaced|installed|attended)\b`,
    'iu',
);

// True for "2T bearing check pannanum", "floor light not working". False for
// "ok sir", "good morning", "check pannitten", and for questions.
function isWorkText(body) {
    if (body.includes('?') || isCompletion(body) || NOT_WORK.test(body)) return false;
    return (body.match(/[\p{L}\p{M}\p{N}]+/gu) || []).length >= 3 && WORK.test(body);
}

// The people whose name (or spoken name) is written in a text without "@".
function peopleInText(body, people) {
    return people.filter((p) => {
        const names = [p.name, ...(p.spoken || [])].map(escapeRegex).join('|');
        return new RegExp(String.raw`(?<![\p{L}\p{M}\p{N}])(?:${names})(?![\p{L}\p{M}\p{N}])`, 'iu').test(body);
    });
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

// Work done in one go counts in full, also at night and on Sunday (night shift,
// Sunday shift): S at 10 pm and C at 1 am took 3 hours.
const ONE_GO_MS = 12 * 3600000;

// True if a shift change (the start or end of office hours, 8 am or 8 pm) is
// between the two times.
function crossesShift(from, to, hours = officeHours()) {
    const start = new Date(from);
    const end = new Date(to);
    for (let day = new Date(start.getFullYear(), start.getMonth(), start.getDate()); day < end;
        day = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)) {
        for (const minute of [hours.start, hours.end]) {
            const change = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minute);
            if (change > start && change < end) return true;
        }
    }
    return false;
}

// How long a completed task took. From the start ("01s") to the end; without a
// start, from when the task was given. Up to 12 hours: the real time. Longer: it
// waited, so only office time counts (a task given at 7 pm and done at 9 am the
// next day took 2 hours). Without a start, a task that went over a shift change
// (8 pm or 8 am) also waited: given at 7:30 pm and done at 7:20 am is 30 minutes.
function taskMs(task) {
    const from = task.started_at || task.assigned_at;
    const real = new Date(task.completed_at) - new Date(from);
    const oneGo = real >= 0 && real <= ONE_GO_MS && (task.started_at || !crossesShift(from, task.completed_at));
    return oneGo ? real : officeMs(from, task.completed_at);
}

// "<assign date>, <task text>, <target date>". Todoist allows 500 characters.
// The task ID people see: 01, 02, ... 99, 100 (the database id, at least two digits).
// PMT tasks have their own numbers from 5001 and an R in front: R5001, R5002, ...
// Give the task itself to get the ID of a rework: "35-1" is the first rework of 35.
const PMT_FIRST_ID = 5001;
function taskNo(task) {
    if (task && typeof task === 'object') return task.rework_of ? `${taskNo(task.rework_of)}-${task.rework_no}` : taskNo(task.id);
    const n = Number(task);
    return n >= PMT_FIRST_ID && n <= 2 * PMT_FIRST_ID - 2 ? `R${n}` : String(n).padStart(2, '0');
}

// Words that say nothing about the problem itself.
const PLAIN_WORDS = new Set(['the', 'and', 'for', 'with', 'from', 'please', 'kindly', 'sir', 'check', 'machine', 'mechine',
    'pannanum', 'pannunga', 'pannu', 'panna', 'today', 'tomorrow', 'need', 'needs', 'needed', 'vendum', 'because',
    'old', 'new', 'one', 'two', 'not', 'also', 'there', 'this', 'that', 'these', 'are', 'was', 'were', 'has', 'have',
    'had', 'been', 'its', 'into', 'side', 'all', 'some', 'any', 'very', 'should', 'must', 'can', 'will', 'which',
    'while', 'when', 'after', 'before', 'over', 'under', 'out', 'off', 'problem', 'issue', 'work', 'working',
    'again', 'same', 'rework', 'clear', 'fix', 'arrange', 'change', 'replace', 'source', 'install', 'installed',
    'make', 'done', 'proper', 'properly', 'right', 'left', 'front', 'back', 'top', 'bottom', 'first', 'second']);
const problemWords = (text, skip) => (String(text).toLowerCase().match(/[\p{L}\p{M}]{3,}/gu) || [])
    .filter((w) => !PLAIN_WORDS.has(w) && !skip.includes(w));

// True if two tasks of the same machine are about the same problem: more than half
// of the words of the shorter one are in the other, at least 2 ("6T pump leak" and "6T pump leaking
// again"), or the only word ("motor not working" and "right motor not working").
// One shared word in two long texts is not enough: "chemical pipe leaking" and
// "motor gearbox noise" on Stenter 1 are two problems. Half is not enough either:
// "padder air hose cut" and "padder dancing cylinder air regulator" share only the
// place (padder, air), not the fault. skip: the machine name.
function sameProblem(a, b, skip = []) {
    const first = [...new Set(problemWords(a, skip))];
    const second = [...new Set(problemWords(b, skip))];
    if (!first.length || !second.length) return false;
    const alike = (v, w) => v === w || (v.length >= 4 && w.length >= 4 && (v.startsWith(w) || w.startsWith(v)));
    const [short, long] = first.length <= second.length ? [first, second] : [second, first];
    const shared = short.filter((w) => long.some((v) => alike(v, w))).length;
    return shared >= Math.min(2, short.length) && shared * 2 > short.length;
}

// "Stenter 1, padder leak" with the machine Stenter 1 is "padder leak", so the
// title does not say the machine two times.
function withoutMachine(text, machine) {
    const key = (v) => String(v).toLowerCase().replace(/[^\p{L}\d]+/gu, '');
    const want = key(machine);
    if (!want) return text;
    for (let i = 1; i <= text.length; i++) {
        const k = key(text.slice(0, i));
        if (k === want && !/[\p{L}\d]/u.test(text[i] || '')) return text.slice(i).replace(/^[\s,.:;-]+/, '') || text;
        if (!want.startsWith(k)) break;
    }
    return text;
}

// Parts of a machine, to find the main subject of a task written as one sentence.
const PARTS = ['flow meter', 'gear box', 'gearbox', 'steam trap', 'oil seal', 'tube light', 'cooling tower', 'air cylinder',
    'motor', 'motar', 'pump', 'pipeline', 'pipe', 'valve', 'bearing', 'belt', 'chain', 'roller', 'cylinder', 'padder',
    'burner', 'blower', 'fan', 'heater', 'sensor', 'panel', 'switch', 'cable', 'wire', 'light', 'bulb', 'compressor',
    'hose', 'nozzle', 'filter', 'tank', 'coupling', 'shaft', 'gear', 'inverter', 'drive', 'plc', 'display', 'meter',
    'regulator', 'trap', 'door', 'lock', 'wheel', 'spring', 'seal', 'gasket', 'reel', 'guider', 'bracket', 'joint',
    'conveyor', 'exhaust', 'damper', 'thermocouple', 'gauge', 'solenoid', 'actuator', 'contactor', 'relay', 'breaker',
    'mcb', 'socket', 'plug', 'squeezer', 'dosing', 'jet', 'winch', 'stand', 'frame', 'cover', 'guard', 'screw', 'bolt'];
const PART_PATTERN = new RegExp(`(?<![\\p{L}\\d])(?:${PARTS.join('|')})(?:s|es)?(?![\\p{L}\\d])`, 'iu');
const capital = (v) => v.charAt(0).toUpperCase() + v.slice(1);

// "1st & 2nd padder, dancing cylinder air leak" -> main "1st & 2nd padder", sub
// "dancing cylinder air leak". Without a comma the main subject is the first part
// of a machine in it ("Motor"), else "General", and the sub subject is all the text.
function splitSubject(text) {
    const parts = String(text).split(',').map((v) => v.trim()).filter(Boolean);
    if (parts.length > 1 && parts[0].split(/\s+/).length <= 5) return { main: capital(parts[0]), sub: parts.slice(1).join(', ') };
    const part = PART_PATTERN.exec(text);
    return { main: part ? capital(part[0].toLowerCase()) : 'General', sub: String(text).trim() };
}

// "01, 17.12.26, Stenter 1, Finishing, Padder, air regulator problem, IDD:": the ID,
// the day, the machine, its location (department), the main subject, the sub
// subject. The date after IDD is filled in by hand in Todoist; the target date
// itself is the Todoist due date.
function buildTitle(assignedAt, taskText, machine = '', id = null, location = '') {
    const { main, sub } = splitSubject(withoutMachine(taskText, machine));
    const short = sub.length > 400 ? `${sub.slice(0, 399)}…` : sub;
    return [id === null ? '' : taskNo(id), toShortDate(toIsoDate(assignedAt)), machine, location, main, short, 'IDD:'].filter(Boolean).join(', ');
}

// The target date written by hand at the end of a Todoist task: "... IDD:20.12.26",
// "...idd.21.12.26", "... damaged.21/12/26", also "1912/26". Returns { text, date }:
// the text without it, and 'YYYY-MM-DD' or null. A target cannot be before the day
// the task was given, so "10.01.26" on a task of December 2026 is 10 January 2027.
function readTarget(content, givenAt) {
    const found = /[\s.,]*(?:idd[\s.:]*)?(\d{1,2})\s*[./,-]?\s*(\d{1,2})\s*[./,-]\s*(\d{4}|\d{2})\.?\s*$/i.exec(content);
    const text = (found ? content.slice(0, found.index) : content).replace(/[\s,.]*\bIDD\b[\s.:]*$/i, '').trim();
    if (!found) return { text, date: null };
    const [day, month, year] = found.slice(1).map(Number);
    const given = toIsoDate(givenAt);
    const make = (y) => {
        const d = new Date(y, month - 1, day);
        return d.getMonth() === month - 1 && d.getDate() === day ? toIsoDate(d) : null;
    };
    const written = make(year < 100 ? 2000 + year : year);
    if (!written) return { text: content.trim(), date: null };
    if (written >= given) return { text, date: written };
    const next = make(givenAt.getFullYear());
    return { text, date: next >= given ? next : make(givenAt.getFullYear() + 1) };
}

module.exports = {
    readTarget,
    splitSubject,
    parseTask,
    extractDueDate,
    tidy,
    isCompletion,
    isWorkText,
    peopleInText,
    formatDuration,
    officeMs,
    taskMs,
    buildTitle,
    taskNo,
    PMT_FIRST_ID,
    sameProblem,
    toIsoDate,
    toShortDate,
    nextDay,
};
