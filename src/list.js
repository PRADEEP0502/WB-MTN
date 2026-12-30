'use strict';

// Pure text functions for work lists: the list that a team member writes in the
// morning, replies like "1,3 done", and the list of pending tasks in the evening.

const { isCompletion, toShortDate } = require('./parse');

const clean = (text) => text.replace(/\s+/g, ' ').replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '');
const normalize = (text) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

const HEADER =
    /(?:today|todays|daily|inn?[ai]+k+[iu]|indru|இன்று|இன்னைக்கு|இன்றைய).*(?:work|task|plan|velai|வேலை)/iu;
const POLITE = /^(?:thanks?|thank you|ok|okay|regards|good (?:morning|evening)|gm)(?!\p{L})/iu;
const BULLET = /^\s*[-*•▪●➡👉✅☑]️?\s+/u;

// Cuts the text at 1, 2, 3... Numbers that are out of order are part of the text.
function splitNumbers(text, marker) {
    const cuts = [];
    for (const match of text.matchAll(marker)) {
        if (Number(match[1]) === cuts.length + 1) cuts.push(match);
    }
    return cuts.map((cut, i) => text.slice(cut.index + cut[0].length, cuts[i + 1]?.index));
}

// Finds a work list in a message. Returns the items in order, or null.
function parseList(body) {
    const text = body.replace(/\r/g, '');
    const lines = text.split('\n').filter((line) => line.trim());

    const kept = lines.filter((line) => !POLITE.test(line.trim())).join('\n');
    const byLine = splitNumbers(kept, /^[ \t*]*(\d{1,2})[ \t]*[.):-][ \t]*(?!\d)/gm);
    if (byLine.length >= 2) return byLine.map(clean);
    const inOneLine = splitNumbers(text, /(?<!\S)(\d{1,2})[.)][ \t]*(?!\d)/g);
    if (inOneLine.length >= 2) return inOneLine.map(clean);
    if (byLine.length === 1 && /^[\s*]*1\s*[.):-]/.test(kept)) return byLine.map(clean);

    const bullets = lines.filter((line) => BULLET.test(line));
    if (bullets.length >= 2) return bullets.map((line) => clean(line.replace(BULLET, '')));

    const header = lines.findIndex((line) => HEADER.test(line));
    if (header >= 0 && lines[header].trim().length <= 40) {
        const items = lines.slice(header + 1).filter((line) => !POLITE.test(line.trim()));
        if (items.length > 0) return items.map(clean);
    }
    return null;
}

const DONE_WORD = /^(?:done|completed?|finished|over|mudin[jc]h?[iu]d[iu]?ch+u|mudich+[iu]?t+[ea]n)$/i;
const NOT_WORD = /^(?:not|pending|illa|illai|ille|innum|balance|yet)$/i;
const FILLER =
    /^(?:and|um|task|tasks|number|nos?|work|works|ok|okay|yes|all|sir|mam|madam|is|are|the|today|todays|ellam|ellame|ellaam|everything)$/i;

// "1,3 done" -> [1, 3]. "1 done, 2 pending" -> [1]. "done 2" -> [2].
// Null when there are no numbers, or when there are other words in it.
function parseDoneNumbers(body) {
    if (body.includes('?')) return null;
    const groups = []; // numbers and status words, in the order they were written
    for (const word of body.match(/\d+|[\p{L}\p{M}]+/gu) || []) {
        const last = groups.at(-1);
        if (/^\d/.test(word)) {
            if (last?.numbers) last.numbers.push(Number(word));
            else groups.push({ numbers: [Number(word)] });
        } else if (DONE_WORD.test(word) || NOT_WORD.test(word)) {
            const done = DONE_WORD.test(word);
            if (last && !last.numbers) last.done = last.done && done;
            else groups.push({ done });
        } else if (!FILLER.test(word)) {
            return null;
        }
    }
    if (!groups.some((g) => g.numbers) || groups.length % 2 !== 0) return null;
    const result = [];
    for (let i = 0; i < groups.length; i += 2) {
        const pair = [groups[i], groups[i + 1]];
        if (pair.find((g) => !g.numbers).done) result.push(...pair.find((g) => g.numbers).numbers);
    }
    return result;
}

// Which tasks of a list are finished by this reply. tasks have { item, task_text }.
function finishedTasks(body, tasks) {
    const numbers = parseDoneNumbers(body);
    const items = new Set(tasks.map((t) => t.item));
    if (items.size <= 1 && isCompletion(body)) return tasks;
    if (numbers) return tasks.filter((t) => numbers.includes(t.item));
    if (!isCompletion(body)) return [];

    const words = normalize(body)
        .split(' ')
        .filter((w) => w && !DONE_WORD.test(w) && !FILLER.test(w));
    if (words.length === 0) return tasks; // only "done"

    // "filter clean done": take the one task that fits best, or nothing.
    const score = (t) => {
        const own = normalize(t.task_text).split(' ');
        return words.filter((w) => w.length >= 2 && own.includes(w)).length;
    };
    const best = Math.max(...tasks.map(score));
    const fits = tasks.filter((t) => score(t) === best);
    return best > 0 && new Set(fits.map((t) => t.item)).size === 1 ? fits : [];
}

// Some people write the list again with the result: "filter clean - done".
function splitStatus(text) {
    const match = /^(.*?\p{L}.*?)[\s:=(-]+((?:not |work )?(?:done|completed|finished|pending))[\s).!]*$/iu.exec(text);
    if (!match) return { text, done: false };
    return { text: clean(match[1]), done: !/not|pending/i.test(match[2]) };
}

// "01s" = work on task 01 started, "01c" = task 01 completed. Small or capital
// letter, many in one message: "01S 02c". Gives [{ no, kind }]. The older "01d"
// still works. "60c" can also be a temperature, so c counts only when the message
// has nothing else in it than codes and words like "ok" or "completed".
// A rework has its own ID: "35-1s". PMT IDs have an R: "R5001s" ("5001s" works too).
const ID_CODE = /(?<![\p{L}\d-])R?(\d{2,6})(?:-(\d{1,2}))?(?:\s?([sd])|(c))(?![\p{L}\d])/giu;
function parseIdCodes(body) {
    const text = String(body);
    const others = text.replace(ID_CODE, ' ').match(/[\p{L}\p{M}\d]+/gu) || [];
    const onlyCodes = others.every((w) => DONE_WORD.test(w) || FILLER.test(w));
    const codes = [];
    for (const m of text.matchAll(ID_CODE)) {
        if (m[4] && !onlyCodes) continue;
        const code = { no: Number(m[1]), kind: m[3]?.toLowerCase() === 's' ? 'start' : 'done' };
        codes.push(m[2] ? { ...code, sub: Number(m[2]) } : code);
    }
    return codes;
}

// The same problem came back after the work was done: a rework.
const REWORK = String.raw`(?:re-?\s?work|again|thirumba|marupadi(?:yum)?|same problem)`;
const REWORK_WORD = new RegExp(String.raw`(?<!\p{L})${REWORK}(?!\p{L})`, 'iu');
const REWORK_ID = String.raw`R?(\d{2,6})(?:-(\d{1,2}))?`;
const RE_WORK = String.raw`re-?\s?work`;
// "again" only right after an ID at the start: in "stenter 12 again stopped" 12 is no ID.
const REWORK_CODES = [
    String.raw`^[^\p{L}\d]*(?:(?:task|id)\s*[:.-]?\s*)?${REWORK_ID}\s*[,:-]?\s*${REWORK}(?!\p{L})`,
    String.raw`(?<![\p{L}\d.:/-])${REWORK_ID}\s*[,:-]?\s*${RE_WORK}(?![\p{L}\d])`,
    String.raw`(?<!\p{L})${RE_WORK}\s*[,:-]?\s*(?:(?:task|id)\s*[:.-]?\s*)?${REWORK_ID}(?![\p{L}\d.:/-])`,
].map((source) => new RegExp(source, 'iu'));
// "35 rework", "35-1 again", "rework 35". Gives { no, sub } or null.
function parseRework(body) {
    for (const code of REWORK_CODES) {
        const m = code.exec(String(body));
        if (m) return m[2] ? { no: Number(m[1]), sub: Number(m[2]) } : { no: Number(m[1]) };
    }
    return null;
}
const isReworkText = (body) => REWORK_WORD.test(String(body));

// Only "s" or "c", as a reply to a task message: 'start' or 'done'. Else null.
// The older "d" still works.
function parseReplyCode(body) {
    const m = /^\s*([scd])[\s.!]*$/i.exec(String(body));
    return m && (m[1].toLowerCase() === 's' ? 'start' : 'done');
}

// The priority chosen in Todoist: 1, 2 or 3 (P1 is the most urgent). 0 is none,
// and a completed task has none.
const priorityOf = (t) => (t.status === undefined || t.status === 'pending' ? Number(t.priority) || 0 : 0);
// For sort(): P1, P2, P3, then the tasks without a priority.
const byPriority = (a, b) => (priorityOf(a) || 9) - (priorityOf(b) || 9);

const PENDING_TITLE = 'Pending tasks';

// Groups pending tasks by person and numbers them 1, 2, 3... in that order.
// The text and the photo use it, so their numbers are the same.
function numberPending(tasks) {
    const people = [...new Set(tasks.map((t) => t.assignee))].sort();
    let n = 0;
    return people.map((name) => ({
        name,
        tasks: tasks.filter((t) => t.assignee === name).map((t) => ({ ...t, number: ++n })),
    }));
}

// tasks: [{ assignee, task_text, due_date }]. today is YYYY-MM-DD.
function buildPendingText(tasks, today) {
    const parts = numberPending(tasks).map(({ name, tasks: own }) => {
        const lines = own.map((t) => {
            const late = t.due_date < today ? ` (target ${toShortDate(t.due_date)})` : '';
            return `${t.number}. ${t.task_text}${late}`;
        });
        return `*${name}*\n${lines.join('\n')}`;
    });
    const help = 'Finished? Reply to this message with the number, for example: 1 done';
    return `*${PENDING_TITLE} ${toShortDate(today)}*\n\n${parts.join('\n\n')}\n\n${help}`;
}

// Reads our own pending list back from the group. Null if it is another message.
function parsePendingText(body) {
    const lines = body.replace(/\r/g, '').split('\n');
    if (!new RegExp(String.raw`^\*?${PENDING_TITLE} \d\d\.\d\d\.\d\d`).test(lines[0].trim())) return null;
    const items = [];
    let name = null;
    for (const line of lines.slice(1)) {
        const person = /^\*(.+)\*\s*$/.exec(line);
        if (person) name = person[1];
        const item = /^(\d+)\. (.+?)(?: \(target \d\d\.\d\d\.\d\d\))?\s*$/.exec(line);
        if (item && name) items.push({ number: Number(item[1]), name, text: item[2] });
    }
    return items;
}

module.exports = {
    parseList,
    parseDoneNumbers,
    finishedTasks,
    splitStatus,
    normalize,
    numberPending,
    priorityOf,
    byPriority,
    buildPendingText,
    parsePendingText,
    parseIdCodes,
    parseReplyCode,
    parseRework,
    isReworkText,
};
