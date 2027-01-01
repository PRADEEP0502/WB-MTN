'use strict';

// PMT (planned maintenance): the Todoist PMT projects have a header task for
// each machine ("* 6T", due every Monday) with repeating check items under it
// ("Vibration should check", every Monday). The bot reads them, so the app can
// show what is due, and so work from the PMT group goes to the right machine.

const { parseAreas, areaName } = require('./areas');

// The header tasks of one PMT project as areas, with the project they are in.
function pmtAreas(project, tasks, sections) {
    return parseAreas(tasks, sections.filter((s) => String(s.project_id) === String(project.id)))
        .map((a) => ({ ...a, projectId: String(project.id), project: project.name }));
}

// "🇨🇦 PMT-SOFTFLOW BULK ♻️♻️" -> "Softflow Bulk"
function shortProjectName(name) {
    const words = String(name).replace(/[^\p{L}\p{N}&\s-]/gu, ' ').replace(/\bPMT\b\s*-?\s*/i, '').replace(/\s+/g, ' ').trim();
    return words.toLowerCase().replace(/(^|\s)(\p{L})/gu, (m, s, c) => s + c.toUpperCase()) || name;
}

// The checklist for the app: { projects: [{ name, machines: [{ name, section,
// items: [{ text, due, every, who }] }] }] }. who: the person it is assigned to
// in Todoist (nameOf(uid)), or null. Tasks that are not under a header are
// a machine of their own, called "Other".
function pmtChecklist(projects, tasksOf, sections, nameOf = () => null) {
    return {
        projects: projects.map((project) => {
            const tasks = tasksOf(project.id) || [];
            const sectionName = new Map(sections.map((s) => [String(s.id), s.name]));
            const headers = tasks.filter((t) => !t.parent_id && /^\*\s/.test(t.content));
            const item = (t) => ({
                text: String(t.content).replace(/^\d{1,2}\.\d{1,2}\.\d{2,4}[\s,]+/, '').trim(),
                due: t.due?.date ? String(t.due.date).slice(0, 10) : null,
                every: t.due?.is_recurring ? t.due.string : '',
                who: t.responsible_uid ? nameOf(String(t.responsible_uid)) || null : null,
            });
            const machines = headers.map((h) => ({
                name: areaName(h.content),
                section: sectionName.get(String(h.section_id)) || '',
                items: tasks.filter((t) => String(t.parent_id) === String(h.id)).map(item),
            }));
            const loose = tasks.filter((t) => !t.parent_id && !/^\*\s/.test(t.content));
            if (loose.length) machines.push({ name: 'Other', section: '', items: loose.map(item) });
            return { name: shortProjectName(project.name), machines: machines.filter((m) => m.items.length) };
        }),
    };
}

// Counts for one machine or a list of items, on the day today ('YYYY-MM-DD').
function pmtCounts(items, today) {
    const overdue = items.filter((i) => i.due && i.due < today).length;
    const dueToday = items.filter((i) => i.due === today).length;
    return { overdue, dueToday, ok: items.length - overdue - dueToday, all: items.length };
}

// The checks due on one day ('YYYY-MM-DD'), for the PMT Report:
// [{ who, text, machine, project, due }], by person, then machine.
function pmtChecksOn(list, day) {
    return (list?.projects || []).flatMap((p) => p.machines.flatMap((m) => m.items
        .filter((i) => i.due === day)
        .map((i) => ({ who: i.who || null, text: i.text, machine: m.name === 'Other' ? '' : m.name, project: p.name, due: i.due }))))
        .sort((a, b) => String(a.who || '~').localeCompare(String(b.who || '~')) || a.machine.localeCompare(b.machine));
}

module.exports = { pmtAreas, pmtChecklist, pmtCounts, pmtChecksOn, shortProjectName };
