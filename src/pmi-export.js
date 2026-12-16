'use strict';

// Writes the tasks to a JSON file that the PMI software reads.
// Only people with an "emp_code" in config.json are included.

const fs = require('fs');
const path = require('path');

const EXPORT_FILE = path.join(__dirname, '..', 'data', 'pmi-tasks.json');

// Only groups that are in .env now, so test groups drop out when you remove them.
function buildExport(db, people, groupIds) {
    const codes = new Map(people.filter((p) => p.empCode).map((p) => [p.name, p.empCode]));
    return db
        .prepare('SELECT * FROM tasks ORDER BY id')
        .all()
        .filter((t) => codes.has(t.assignee) && groupIds.includes(t.group_id))
        .map((t) => ({
            source_id: `wa:${t.group_id}:${t.wa_msg_id}:${t.assignee}`,
            emp_code: codes.get(t.assignee),
            title: t.task_text,
            assigned_at: t.assigned_at,
            due_date: t.due_date,
            completed_at: t.completed_at,
            status: t.status,
            assigned_by: t.assigned_by || '',
            completed_by: t.completed_by || '',
        }));
}

// Returns a function that writes the file, but only when something changed.
function createExporter({ db, people, groupIds, file = EXPORT_FILE }) {
    let last = null;
    return function exportTasks() {
        const content = JSON.stringify({ tasks: buildExport(db, people, groupIds) }, null, 2);
        if (content === last) return;
        // Write to a second file and rename, so PMI never reads a half-written file.
        const temp = `${file}.tmp`;
        fs.writeFileSync(temp, content);
        fs.renameSync(temp, file);
        last = content;
    };
}

module.exports = { buildExport, createExporter, EXPORT_FILE };
