'use strict';

// Numbers for the Machines, Tasks and Charts pages, worked out from the bot's
// task table. Only tasks of the given people are used.

const { toIsoDate, taskMs, taskNo } = require('./parse');
const { weekOf, addDays } = require('./marks');
const { RECENT_DAYS } = require('./dashboard');

const NO_MACHINE = 'No machine';
const DAY_MS = 86400000;

const doneOn = (t) => toIsoDate(new Date(t.completed_at));
const givenOn = (t) => toIsoDate(new Date(t.assigned_at));
const mine = (tasks, people) => tasks.filter((t) => t.status !== 'cancelled' && people.includes(t.assignee));
const isDone = (t) => t.status === 'completed' && Boolean(t.completed_at);

// open / overdue / done, for one task.
function stateOf(t, today) {
    if (isDone(t)) return doneOn(t) > t.due_date ? 'done late' : 'done';
    return t.due_date < today ? 'overdue' : 'open';
}

function machineRows(tasks, people, now) {
    const today = toIsoDate(now);
    const since = addDays(today, -RECENT_DAYS + 1);
    const groups = new Map();
    for (const t of mine(tasks, people)) {
        const name = t.area || NO_MACHINE;
        if (!groups.has(name)) groups.set(name, []);
        groups.get(name).push(t);
    }
    return [...groups].map(([name, list]) => {
        const open = list.filter((t) => !isDone(t));
        const done = list.filter(isDone);
        const recent = done.filter((t) => doneOn(t) >= since);
        const last = done.map((t) => t.completed_at).sort().pop() || null;
        return {
            name,
            open: open.length,
            overdue: open.filter((t) => t.due_date < today).length,
            doneRecent: recent.length,
            total: list.length,
            lastDone: last && toIsoDate(new Date(last)),
            avgMs: recent.length ? recent.reduce((s, t) => s + taskMs(t), 0) / recent.length : null,
        };
    }).sort((a, b) => (a.name === NO_MACHINE) - (b.name === NO_MACHINE) || b.open - a.open || b.total - a.total
        || a.name.localeCompare(b.name));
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
            if (filters.area && (t.area || NO_MACHINE) !== filters.area) return false;
            if (filters.status === 'open' && isDone(t)) return false;
            if (filters.status === 'overdue' && t.state !== 'overdue') return false;
            if (filters.status === 'done' && !isDone(t)) return false;
            // Open tasks are always shown, however old. The period is for the date given.
            if (since && givenOn(t) < since && isDone(t)) return false;
            const text = `${taskNo(t.id)} ${t.task_text} ${t.assignee} ${t.area || ''} ${t.assigned_by || ''}`.toLowerCase();
            return words.every((w) => text.includes(w));
        })
        .sort((a, b) => b.assigned_at.localeCompare(a.assigned_at));
    return { total: found.length, rows: found.slice(0, MAX_ROWS) };
}

const CHART_DAYS = 14;
const CHART_WEEKS = 8;

function chartData(tasks, people, now) {
    const today = toIsoDate(now);
    const list = mine(tasks, people);
    const done = list.filter(isDone);
    const days = Array.from({ length: CHART_DAYS }, (_, i) => addDays(today, i - CHART_DAYS + 1)).map((date) => ({
        date,
        sunday: new Date(`${date}T00:00`).getDay() === 0,
        given: list.filter((t) => givenOn(t) === date).length,
        done: done.filter((t) => doneOn(t) === date).length,
    }));
    const thisWeek = weekOf(now);
    const weeks = Array.from({ length: CHART_WEEKS }, (_, i) => addDays(thisWeek, (i - CHART_WEEKS + 1) * 7)).map((week) => {
        const inWeek = done.filter((t) => doneOn(t) >= week && doneOn(t) < addDays(week, 7));
        const late = inWeek.filter((t) => doneOn(t) > t.due_date).length;
        return { week, onTime: inWeek.length - late, late };
    });
    const since = addDays(today, -RECENT_DAYS + 1);
    const persons = people.map((person) => {
        const recent = done.filter((t) => t.assignee === person && doneOn(t) >= since);
        const onTime = recent.filter((t) => doneOn(t) <= t.due_date).length;
        return {
            person,
            done: recent.length,
            onTime,
            onTimePct: recent.length ? Math.round((onTime / recent.length) * 100) : null,
            avgMs: recent.length ? recent.reduce((s, t) => s + taskMs(t), 0) / recent.length : null,
        };
    }).filter((p) => p.done > 0).sort((a, b) => b.done - a.done);
    return { days, weeks, persons };
}

const daysBetween = (from, to) => Math.round((new Date(`${to}T00:00`) - new Date(`${from}T00:00`)) / DAY_MS);

module.exports = {
    NO_MACHINE, STATUSES, PERIODS, MAX_ROWS, RECENT_DAYS,
    machineRows, readFilters, findTasks, chartData, stateOf, daysBetween,
};
