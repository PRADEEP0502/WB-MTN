'use strict';

// Machines and places ("areas"), read from Todoist. In the area project every
// machine is a header task like "* **24.07.26,6T mechine**" or "* **STENTER -1**".
// A task said for a machine becomes a sub-task of that header.

// "* **24.07.26,6T mechine**" -> "6T mechine"
function areaName(content) {
    return content
        .replace(/^\*\s*/, '')
        .replace(/\*\*/g, '')
        .replace(/^\s*\d{1,2}\.\d{1,2}\.\d{2,4}[\s,]+/, '') // the comma is sometimes missing
        .replace(/\s+/g, ' ')
        .trim();
}

// "SLIT OPEN-2 machine" -> ["slit", "open", "2"]
const areaWords = (name) =>
    name
        .toLowerCase()
        .replace(/\b(?:machine|mechine|machin|mechin|mc|m\/c)\b/g, ' ')
        .match(/[a-z]+|\d+/g) || [];

// "6T mechine" -> "6t", "STENTER -1" -> "stenter1", "SLIT OPEN-2" -> "slitopen2"
const areaKey = (name) => areaWords(name).join('');

// tasks and sections: from the Todoist API, for the area project.
function parseAreas(tasks, sections) {
    const sectionName = new Map(sections.map((s) => [String(s.id), s.name]));
    return tasks
        .filter((t) => !t.parent_id && /^\*\s/.test(t.content))
        .map((t) => {
            const name = areaName(t.content);
            return {
                id: String(t.id),
                name,
                key: areaKey(name),
                sectionId: t.section_id ? String(t.section_id) : null,
                section: sectionName.get(String(t.section_id)) || '',
            };
        })
        .filter((a) => a.key);
}

// The area with exactly this name (as given by the voice reader).
function areaByName(name, areas) {
    const key = areaKey(String(name || ''));
    return key ? areas.find((a) => a.key === key) || null : null;
}

// Finds a machine named in a written task, like "6T", "6T machine", "Stenter 1",
// "stenter-1" or "slit open 2". Only names with a number or with two words are
// looked for: single words like "cleaning" or "dryer" are too common in text.
function findArea(text, areas) {
    const found = areas.filter((a) => {
        const parts = areaWords(a.name);
        if (!/\d/.test(a.key) && parts.length < 2) return false;
        const pattern = new RegExp(`(?<![a-z0-9])${parts.join('[\\s._-]*')}(?![a-z0-9])`, 'i');
        return pattern.test(text);
    });
    // "slit open 1" must not also match a shorter name; take the longest.
    found.sort((a, b) => b.key.length - a.key.length);
    return found[0] || null;
}

// "6T mechine" -> "6T", "STENTER -1" -> "STENTER -1"
const shortAreaName = (name) =>
    name.replace(/\b(?:machine|mechine|machin|mechin|mc|m\/c)\b/gi, ' ').replace(/\s+/g, ' ').trim() || name;

// The name for the app: "6T mechine" -> "6T machine", "STENTER -1" -> "Stenter 1",
// "DMS WORK" -> "DMS Work" (a word without vowels is a short form).
function displayAreaName(name) {
    const words = shortAreaName(areaName(name)).replace(/\s*-\s*/g, ' ').split(' ').filter(Boolean)
        .map((w) => (w.length > 1 && /^[a-z]+$/i.test(w) && /[aeiou]/i.test(w) ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w.toUpperCase()));
    const code = words.length === 1 && (words[0].length === 1 || /\d/.test(words[0]));
    return code ? `${words[0]} machine` : words.join(' ');
}

const OTHER = 'Others';
// The departments of the mill, in the order of the Machines page.
const DEPARTMENTS = ['Dyeing', 'Finishing', 'Boiler', 'Lab', 'Tank Side', 'Gas Shed', 'Lot Section', 'EB Room', 'Office', 'Hostel', 'MD House', OTHER];
const sectionKey = (name) => String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const DEPARTMENT_OF = new Map([...DEPARTMENTS.map((d) => [sectionKey(d), d]), ['softflow', 'Dyeing'], ['other', OTHER]]);
// The department of a Todoist section. A section with another name is under Others.
const departmentOf = (section) => DEPARTMENT_OF.get(sectionKey(section)) || OTHER;
module.exports = { DEPARTMENTS, OTHER, departmentOf, parseAreas, areaName, areaKey, areaWords, areaByName, findArea, shortAreaName, displayAreaName };
