'use strict';

// Numbers for the Machines, Tasks and Reports pages, worked out from the bot's
// task table. Only tasks of the given people are used.

const { toIsoDate, taskMs, taskNo } = require('./parse');
const { addDays } = require('./marks');
const { byPriority } = require('./list');
const { areaKey, areaName, displayAreaName } = require('./areas');

const NO_MACHINE = 'No machine';
const OTHER = 'Others';
// The departments of the mill, in the order of the Machines page.
const DEPARTMENTS = ['Dyeing', 'Finishing', 'Boiler', 'Lab', 'Tank Side', 'Gas Shed', 'Lot Section', 'EB Room', 'Office', 'Hostel', 'MD House', OTHER];
const sectionKey = (name) => String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const DEPARTMENT_OF = new Map([...DEPARTMENTS.map((d) => [sectionKey(d), d]), ['softflow', 'Dyeing'], ['other', OTHER]]);
// The department of a Todoist section. A section with another name is under Others.
const departmentOf = (section) => DEPARTMENT_OF.get(sectionKey(section)) || OTHER;
const DAY_MS = 86400000;

// The same machine can be written in different ways, so machines are compared by key.
const machineKey = (name) => areaKey(areaName(name)) || name.toLowerCase();
const machineName = (area) => (area ? displayAreaName(area) : NO_MACHINE);
const average = (done) => (done.length ? done.reduce((s, t) => s + taskMs(t), 0) / done.length : null);

const doneOn = (t) => toIsoDate(new Date(t.completed_at));
const givenOn = (t) => toIsoDate(new Date(t.assigned_at));
const mine = (tasks, people) => tasks.filter((t) => t.status !== 'cancelled' && people.includes(t.assignee));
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

const STATUSES = ['all', 'open', 'overdue', 'done'];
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
            if (filters.person && t.assignee !== filters.person) return false;
            if (filters.area && machineKey(machineName(t.area)) !== machineKey(filters.area)) return false;
            if (filters.status === 'open' && isDone(t)) return false;
            if (filters.status === 'overdue' && t.state !== 'overdue') return false;
            if (filters.status === 'done' && !isDone(t)) return false;
            // Open tasks are always shown, however old. The period is for the date given.
            if (since && givenOn(t) < since && isDone(t)) return false;
            const text = `${taskNo(t.id)} ${t.task_text} ${t.assignee} ${t.area || ''} ${machineName(t.area)} ${t.assigned_by || ''}`.toLowerCase();
            return words.every((w) => text.includes(w));
        })
        .sort((a, b) => byPriority(a, b) || b.assigned_at.localeCompare(a.assigned_at));
    return { total: found.length, rows: found.slice(0, MAX_ROWS) };
}

// One report: 7 bars of a day, 4 bars of a week or 13 bars of a week, up to today.
const REPORT_PERIODS = {
    7: { name: '7 days', bars: 7, size: 1 },
    28: { name: '4 weeks', bars: 4, size: 7 },
    91: { name: '3 months', bars: 13, size: 7 },
};

function reportData(tasks, people, now, period, areas = []) {
    const { bars, size } = REPORT_PERIODS[period];
    const today = toIsoDate(now);
    const list = mine(tasks, people);
    const done = list.filter(isDone);
    const since = addDays(today, -bars * size + 1);
    const before = addDays(since, -bars * size);
    const onTime = (tasksDone) => tasksDone.filter((t) => doneOn(t) <= t.due_date).length;
    const numbers = (tasksDone) => ({
        done: tasksDone.length,
        onTime: onTime(tasksDone),
        onTimePct: tasksDone.length ? Math.round((onTime(tasksDone) / tasksDone.length) * 100) : null,
        avgMs: average(tasksDone),
    });
    // Tasks of one kind (a person, a machine, a category): { name, done, onTime, ... }, most first.
    const groupBy = (nameOf) => {
        const groups = new Map();
        for (const t of recent) {
            const name = nameOf(t);
            if (!groups.has(name)) groups.set(name, []);
            groups.get(name).push(t);
        }
        return [...groups].map(([name, part]) => ({ name, ...numbers(part) })).sort((a, b) => b.done - a.done || a.name.localeCompare(b.name));
    };

    const recent = done.filter((t) => doneOn(t) >= since);
    const category = new Map(areas.map((a) => [machineKey(displayAreaName(a.name)), departmentOf(a.section)]));
    return {
        since,
        today,
        given: list.filter((t) => givenOn(t) >= since).length,
        ...numbers(recent),
        doneBefore: done.filter((t) => doneOn(t) >= before && doneOn(t) < since).length,
        bars: Array.from({ length: bars }, (_, i) => {
            const from = addDays(since, i * size);
            const to = addDays(from, size); // not included
            const inBar = (date) => date >= from && date < to;
            const barDone = done.filter((t) => inBar(doneOn(t)));
            return {
                from,
                sunday: size === 1 && new Date(`${from}T00:00`).getDay() === 0,
                given: list.filter((t) => inBar(givenOn(t))).length,
                done: barDone.length,
                onTime: onTime(barDone),
                late: barDone.length - onTime(barDone),
            };
        }),
        persons: groupBy((t) => t.assignee),
        machines: groupBy((t) => machineName(t.area)),
        categories: groupBy((t) => (t.area && category.get(machineKey(t.area))) || OTHER),
    };
}

const daysBetween = (from, to) => Math.round((new Date(`${to}T00:00`) - new Date(`${from}T00:00`)) / DAY_MS);

module.exports = {
    NO_MACHINE, STATUSES, PERIODS, MAX_ROWS,
    REPORT_PERIODS, machineName, machineKey, machineGroups, readFilters, findTasks, reportData, stateOf, daysBetween,
};
