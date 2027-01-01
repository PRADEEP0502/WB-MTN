'use strict';

// Who gets the credit for a completed task: the maintenance team member who
// finished it on WhatsApp (or in Todoist), not the person it was assigned to.

const { loadSenderNames } = require('./config');

const OTHER_PERSON = 'Other person'; // finished by somebody who is not in the team

// "adaikalaraj. A" -> "adaikalaraja", "Pandiya Rajan" and "pandia rajan" -> "pandiarajan",
// "Meenakshi" and "Meenachi" -> "menachi"
const simple = (name) => String(name || '').toLowerCase().replace(/[^a-z]/g, '').replace(/iy/g, 'i').replace(/ksh/g, 'ch').replace(/(.)\1+/g, '$1');

// The team member with this WhatsApp or Todoist name, or null. People write more
// or less of their name ("Srinivasan Marimuthu"), so one name may start with the
// other. If two members fit, nobody is chosen. SENDER_NAMES (.env) comes first.
function teamMember(written, people) {
    const name = loadSenderNames()[String(written || '').trim().toLowerCase()] || written;
    const same = people.find((person) => person.toLowerCase() === String(name || '').trim().toLowerCase());
    if (same) return same;
    const wanted = simple(name);
    const found = people.filter((person) => {
        const own = simple(person);
        return Math.min(own.length, wanted.length) >= 6 && (own.startsWith(wanted) || wanted.startsWith(own));
    });
    return found.length === 1 ? found[0] : null;
}

// Completed tasks with the credited person as assignee. given_to keeps the person
// the task was assigned to. Open tasks stay with that person. When more people
// sent S for the task, they did it together: `with` has the others who sent
// C too (S and C, both), and they get the same full credit in the marks.
// finishers is empty when only one sent C; tasks completed before it was kept
// (finishers null) give everybody who sent S the credit, as before.
// A completed task whose problem came back (a rework of it was made) gets
// cameBack: its work did not hold, so it gives no credit. The credit goes to the
// people who fixed it in the end (their own rework task).
const creditTasks = (tasks, people) => {
    const back = new Set(tasks.filter((t) => t.rework_from && t.status !== 'cancelled').map((t) => Number(t.rework_from)));
    return tasks.map((t) => {
        if (t.status !== 'completed' || !t.completed_by) return { ...t, given_to: t.assignee, with: [] };
        const person = teamMember(t.completed_by, people) || teamMember(t.started_by, people) || OTHER_PERSON;
        let helpers = [];
        try { helpers = JSON.parse(t.helpers || '[]'); } catch { /* old or broken value */ }
        let finishers = null;
        try { finishers = t.finishers == null ? null : JSON.parse(t.finishers).map((name) => teamMember(name, people)); } catch { /* broken value */ }
        const others = [t.started_by, ...helpers].map((name) => teamMember(name, people))
            .filter((name) => name && name !== person && (!finishers || finishers.includes(name)));
        return { ...t, given_to: t.assignee, assignee: person, with: [...new Set(others)], cameBack: back.has(Number(t.id)) };
    });
};

module.exports = { creditTasks, teamMember, OTHER_PERSON };
