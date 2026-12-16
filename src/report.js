'use strict';

const { formatDuration, toIsoDate, taskMs } = require('./parse');

const formatTime = (iso) =>
    new Date(iso).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' });

// today is a local YYYY-MM-DD date.
function buildReport(db, today) {
    const rows = db
        .prepare(
            `SELECT assignee,
                COUNT(*) AS total,
                SUM(status = 'completed') AS completed,
                SUM(status = 'pending') AS pending,
                SUM(status = 'pending' AND due_date < ?) AS overdue
            FROM tasks WHERE status != 'cancelled' GROUP BY assignee ORDER BY assignee`,
        )
        .all(today);

    const done = db
        .prepare("SELECT assignee, assigned_at, completed_at FROM tasks WHERE status = 'completed'")
        .all();
    return rows.map((r) => {
        const mine = done.filter((t) => t.assignee === r.assignee);
        const avgMs = mine.length ? mine.reduce((s, t) => s + taskMs(t), 0) / mine.length : null;
        return {
            Person: r.assignee,
            Total: r.total,
            Completed: r.completed,
            Pending: r.pending,
            Overdue: r.overdue,
            'Avg completion time (office hours)': avgMs === null ? '-' : formatDuration(avgMs),
        };
    });
}

// Every completed task with the time it took, newest first.
function buildTaskTimes(db) {
    return db
        .prepare(
            `SELECT * FROM tasks WHERE status = 'completed' ORDER BY completed_at DESC`,
        )
        .all()
        .map((t) => ({
            Person: t.assignee,
            Task: t.task_text.length > 50 ? `${t.task_text.slice(0, 49)}…` : t.task_text,
            Given: formatTime(t.assigned_at),
            Done: formatTime(t.completed_at),
            'Time taken (office hours)': formatDuration(taskMs(t)),
            'On time': toIsoDate(new Date(t.completed_at)) <= t.due_date ? 'Yes' : 'Late',
        }));
}

module.exports = { buildReport, buildTaskTimes };
