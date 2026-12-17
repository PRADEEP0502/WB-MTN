'use strict';

// Machines and places ("areas"), read from Todoist. In the area project every
// machine is a header task like "* **24.07.26,6T mechine**" or "* **STENTER -1**".
// A task said for a machine becomes a sub-task of that header.

// "* **24.07.26,6T mechine**" -> "6T mechine"
function areaName(content) {
    return content
        .replace(/^\*\s*/, '')
        .replace(/\*\*/g, '')
        .replace(/^\s*\d{1,2}\.\d{1,2}\.\d{2,4}\s*,\s*/, '')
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

module.exports = { parseAreas, areaName, areaKey, areaByName, findArea, shortAreaName };
