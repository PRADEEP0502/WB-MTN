'use strict';

// Numbers for the team dashboard page, worked out from the bot's task table.

const { toIsoDate, taskMs } = require('./parse');
const { weekOf, addDays } = require('./marks');

const DAY_MS = 86400000;
const RECENT_DAYS = 30; // on-time rate and average time look at this many days

// tasks: rows of the bot's task table. people: the names to show.
function buildDashboard(tasks, people, now) {
    const today = toIsoDate(now);
    const week = weekOf(now);
    const since = addDays(today, -RECENT_DAYS + 1);
    const doneOn = (t) => toIsoDate(new Date(t.completed_at));
    const daysLate = (t) => Math.round((new Date(today) - new Date(t.due_date)) / DAY_MS);

    const live = tasks.filter((t) => t.status !== 'cancelled' && people.includes(t.assignee));
    const open = live.filter((t) => t.status === 'pending');
    const done = live.filter((t) => t.status === 'completed' && t.completed_at);

    const rows = people.map((person) => {
        const mineOpen = open.filter((t) => t.assignee === person);
        const mineDone = done.filter((t) => t.assignee === person);
        const recent = mineDone.filter((t) => doneOn(t) >= since);
        const onTime = recent.filter((t) => doneOn(t) <= t.due_date).length;
        return {
            person,
            open: mineOpen.length,
            overdue: mineOpen.filter((t) => t.due_date < today).length,
            dueToday: mineOpen.filter((t) => t.due_date === today).length,
            doneToday: mineDone.filter((t) => doneOn(t) === today).length,
            doneWeek: mineDone.filter((t) => doneOn(t) >= week).length,
            onTimePct: recent.length ? Math.round((onTime / recent.length) * 100) : null,
            avgMs: recent.length ? recent.reduce((s, t) => s + taskMs(t), 0) / recent.length : null,
        };
    });

    const sum = (key) => rows.reduce((s, r) => s + r[key], 0);
    const recentAll = done.filter((t) => doneOn(t) >= since);
    const byDue = (a, b) => a.due_date.localeCompare(b.due_date) || a.assigned_at.localeCompare(b.assigned_at);

    return {
        today,
        totals: {
            open: sum('open'),
            overdue: sum('overdue'),
            dueToday: sum('dueToday'),
            doneToday: sum('doneToday'),
            doneWeek: sum('doneWeek'),
            onTimePct: recentAll.length
                ? Math.round((recentAll.filter((t) => doneOn(t) <= t.due_date).length / recentAll.length) * 100)
                : null,
        },
        rows,
        overdue: open
            .filter((t) => t.due_date < today)
            .sort(byDue)
            .map((t) => ({ person: t.assignee, text: t.task_text, dueDate: t.due_date, daysLate: daysLate(t) })),
        dueToday: open
            .filter((t) => t.due_date === today)
            .sort(byDue)
            .map((t) => ({ person: t.assignee, text: t.task_text })),
        doneToday: done
            .filter((t) => doneOn(t) === today)
            .sort((a, b) => b.completed_at.localeCompare(a.completed_at))
            .map((t) => ({ person: t.assignee, text: t.task_text, ms: taskMs(t), late: doneOn(t) > t.due_date })),
    };
}

module.exports = { buildDashboard, RECENT_DAYS };
