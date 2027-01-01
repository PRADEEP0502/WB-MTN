'use strict';

// Numbers for the Machines, Tasks and Reports pages, worked out from the bot's
// task table. Only tasks of the given people are used.

const { toIsoDate, toShortDate, taskMs, taskNo } = require('./parse');
const { addDays } = require('./marks');
const { byPriority } = require('./list');
const { areaKey, areaName, displayAreaName, DEPARTMENTS, OTHER, departmentOf } = require('./areas');

const NO_MACHINE = 'No machine';
const DAY_MS = 86400000;

// The same machine can be written in different ways, so machines are compared by key.
const machineKey = (name) => areaKey(areaName(name)) || name.toLowerCase();
const machineName = (area) => (area ? displayAreaName(area) : NO_MACHINE);
const average = (done) => (done.length ? done.reduce((s, t) => s + taskMs(t), 0) / done.length : null);

const doneOn = (t) => toIsoDate(new Date(t.completed_at));
const givenOn = (t) => toIsoDate(new Date(t.assigned_at));
// A task done together (more people sent S) is also in the list of the others.
const worksOn = (t, person) => t.assignee === person || (t.with || []).includes(person);
const mine = (tasks, people) => tasks.filter((t) => t.status !== 'cancelled' && people.some((p) => worksOn(t, p)));
const isDone = (t) => t.status === 'completed' && Boolean(t.completed_at);

// open / overdue / done, for one task.
function stateOf(t, today) {
    if (isDone(t)) return doneOn(t) > t.due_date ? 'done late' : 'done';
    return t.due_date < today ? 'overdue' : 'open';
}

// Machines under their department, the machine with the most open work first.
// areas: [{ name, section }]. Machines without tasks and departments without
// machines are shown too.
function machineGroups(tasks, people, now, areas = []) {
    const today = toIsoDate(now);
    const machines = new Map();
    const add = (name, category) => {
        const key = machineKey(name);
        if (!machines.has(key)) machines.set(key, { name, category, list: [] });
        return machines.get(key);
    };
    for (const a of areas) add(displayAreaName(a.name), departmentOf(a.section));
    for (const t of mine(tasks, people)) add(machineName(t.area), OTHER).list.push(t);

    const groups = new Map(DEPARTMENTS.map((d) => [d, []]));
    for (const { name, category, list } of machines.values()) {
        const open = list.filter((t) => !isDone(t));
        groups.get(category).push({
            name,
            open: open.length,
            overdue: open.filter((t) => t.due_date < today).length,
        });
    }
    const sum = (rows, key) => rows.reduce((s, r) => s + r[key], 0);
    return [...groups]
        .map(([category, rows]) => ({
            category,
            open: sum(rows, 'open'),
            overdue: sum(rows, 'overdue'),
            rows: rows.sort((a, b) => (a.name === NO_MACHINE) - (b.name === NO_MACHINE) || b.open - a.open || b.overdue - a.overdue
                || a.name.localeCompare(b.name, 'en', { numeric: true })),
        }));
}

const STATUSES = ['all', 'open', 'overdue', 'done', 'rework'];
const PERIODS = ['7', '30', '90', 'all'];
const MAX_ROWS = 300;

// filters: { q, person, area, status, days } from the page address.
function readFilters(params, people) {
    const pick = (value, list, fallback) => (list.includes(value) ? value : fallback);
    return {
        q: String(params.get('q') || '').trim().slice(0, 100),
        person: pick(params.get('person'), people, ''),
        area: String(params.get('area') || '').slice(0, 100),
        status: pick(params.get('status'), STATUSES, 'all'),
        days: pick(params.get('days'), PERIODS, '30'),
    };
}

function findTasks(tasks, people, filters, now) {
    const today = toIsoDate(now);
    const since = filters.days === 'all' ? '' : addDays(today, -Number(filters.days) + 1);
    const words = filters.q.toLowerCase().split(/\s+/).filter(Boolean);
    const found = mine(tasks, people)
        .map((t) => ({ ...t, state: stateOf(t, today) }))
        .filter((t) => {
            if (filters.person && !worksOn(t, filters.person)) return false;
            if (filters.area && machineKey(machineName(t.area)) !== machineKey(filters.area)) return false;
            if (filters.status === 'open' && isDone(t)) return false;
            if (filters.status === 'overdue' && t.state !== 'overdue') return false;
            if (filters.status === 'done' && !isDone(t)) return false;
            // Rework: the reworks (35-1) and the tasks whose problem came back (35).
            if (filters.status === 'rework' && !t.rework_of && !t.cameBack) return false;
            // Open tasks are always shown, however old. The period is for the date given.
            if (since && givenOn(t) < since && isDone(t)) return false;
            const text = `${taskNo(t)} ${t.task_text} ${t.assignee} ${t.area || ''} ${machineName(t.area)} ${t.assigned_by || ''}`.toLowerCase();
            return words.every((w) => text.includes(w));
        })
        .sort((a, b) => byPriority(a, b) || b.assigned_at.localeCompare(a.assigned_at));
    return { total: found.length, rows: found.slice(0, MAX_ROWS) };
}

// One report: a calendar week (a bar for each day), a month (a bar for each day)
// or a year (a bar for each month). at: any date in it, 'YYYY-MM-DD'.
const REPORT_PERIODS = {
    day: { name: 'Yesterday' },
    week: { name: 'Week' },
    month: { name: 'Month' },
    year: { name: 'Year' },
};
// The old addresses (/charts?days=7) still work.
const OLD_PERIODS = { 7: 'week', 28: 'month', 91: 'year' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const iso = (y, m, d) => toIsoDate(new Date(y, m, d));

// { from, to (not included), bars: [{ from, to, label }], name } of the period with day in it.
function periodOf(period, day) {
    const [y, m, d] = day.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    if (period === 'year') {
        return {
            from: iso(y, 0, 1), to: iso(y + 1, 0, 1), name: String(y),
            bars: MONTHS.map((label, i) => ({ from: iso(y, i, 1), to: iso(y, i + 1, 1), label })),
        };
    }
    if (period === 'day') {
        return { from: day, to: addDays(day, 1), name: toShortDate(day), bars: [{ from: day, to: addDays(day, 1), label: DAYS[date.getDay()] }] };
    }
    if (period === 'month') {
        const days = new Date(y, m, 0).getDate();
        return {
            from: iso(y, m - 1, 1), to: iso(y, m, 1), name: `${MONTHS[m - 1]} ${y}`,
            bars: Array.from({ length: days }, (_, i) => ({ from: iso(y, m - 1, i + 1), to: iso(y, m - 1, i + 2), label: String(i + 1) })),
        };
    }
    const monday = addDays(day, -((date.getDay() + 6) % 7));
    const bars = Array.from({ length: 7 }, (_, i) => {
        const from = addDays(monday, i);
        return { from, to: addDays(from, 1), label: DAYS[new Date(`${from}T00:00`).getDay()] };
    });
    return { from: monday, to: addDays(monday, 7), name: `Week from ${toShortDate(monday)}`, bars };
}

function reportData(tasks, people, now, askedPeriod, areas = [], at = null) {
    const period = REPORT_PERIODS[askedPeriod] ? askedPeriod : OLD_PERIODS[askedPeriod] || 'week';
    const today = toIsoDate(now);
    // One day opens on yesterday: the work of the last full day.
    const day = /^\d{4}-\d\d-\d\d$/.test(at || '') && at <= today ? at : period === 'day' ? addDays(today, -1) : today;
    const shown = periodOf(period, day);
    const previous = periodOf(period, addDays(shown.from, -1));
    const list = mine(tasks, people);
    const done = list.filter(isDone);
    const since = shown.from;
    const until = shown.to;
    const inside = (date) => date >= since && date < until;
    const onTime = (tasksDone) => tasksDone.filter((t) => doneOn(t) <= t.due_date).length;
    const numbers = (tasksDone) => ({
        done: tasksDone.length,
        onTime: onTime(tasksDone),
        onTimePct: tasksDone.length ? Math.round((onTime(tasksDone) / tasksDone.length) * 100) : null,
        avgMs: average(tasksDone),
    });
    // Tasks of one kind (a person, a machine, a category): { name, done, onTime, ... }, most first.
    // nameOf may give more names: a task done together counts for each of them.
    const groupBy = (nameOf) => {
        const groups = new Map();
        for (const t of recent) {
            for (const name of [nameOf(t)].flat()) {
                if (!groups.has(name)) groups.set(name, []);
                groups.get(name).push(t);
            }
        }
        return [...groups].map(([name, part]) => ({ name, ...numbers(part) })).sort((a, b) => b.done - a.done || a.name.localeCompare(b.name));
    };

    const recent = done.filter((t) => inside(doneOn(t)));
    const category = new Map(areas.map((a) => [machineKey(displayAreaName(a.name)), departmentOf(a.section)]));
    const current = today >= since && today < until;
    return {
        period,
        name: period === 'day' ? (since === today ? 'Today' : since === addDays(today, -1) ? 'Yesterday' : `${DAYS[new Date(`${since}T00:00`).getDay()]} ${shown.name}`)
            : current ? `This ${period}` : shown.name,
        title: shown.name,
        since,
        today: current ? today : addDays(until, -1),
        at: day,
        previousAt: previous.from,
        nextAt: shown.to <= today ? shown.to : null,
        given: list.filter((t) => inside(givenOn(t))).length,
        ...numbers(recent),
        doneBefore: done.filter((t) => doneOn(t) >= previous.from && doneOn(t) < previous.to).length,
        bars: shown.bars.map(({ from, to, label }) => {
            const inBar = (date) => date >= from && date < to;
            const barDone = done.filter((t) => inBar(doneOn(t)));
            return {
                from,
                label,
                future: from > today,
                sunday: period !== 'year' && new Date(`${from}T00:00`).getDay() === 0,
                given: list.filter((t) => inBar(givenOn(t))).length,
                done: barDone.length,
                onTime: onTime(barDone),
                late: barDone.length - onTime(barDone),
            };
        }),
        // For one day: every task completed, and the tasks given that are still open.
        doneList: period === 'day' ? [...recent].sort((a, b) => b.completed_at.localeCompare(a.completed_at)) : [],
        openList: period === 'day' ? list.filter((t) => inside(givenOn(t)) && !isDone(t)).sort((a, b) => b.assigned_at.localeCompare(a.assigned_at)) : [],
        persons: groupBy((t) => [t.assignee, ...(t.with || []).filter((p) => people.includes(p))]),
        machines: groupBy((t) => machineName(t.area)),
        categories: groupBy((t) => (t.area && category.get(machineKey(t.area))) || OTHER),
    };
}

const daysBetween = (from, to) => Math.round((new Date(`${to}T00:00`) - new Date(`${from}T00:00`)) / DAY_MS);

module.exports = {
    NO_MACHINE, STATUSES, PERIODS, MAX_ROWS,
    REPORT_PERIODS, machineName, machineKey, machineGroups, readFilters, findTasks, reportData, stateOf, daysBetween,
};
