'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(ROOT, '.env'), quiet: true });

function loadToken() {
    const token = (process.env.TODOIST_API_TOKEN || '').trim();
    if (!token) throw new Error('TODOIST_API_TOKEN is empty in .env');
    return token;
}

// Voice messages are optional: with no key, the bot reads only text messages.
function loadGemini() {
    return {
        apiKey: (process.env.GEMINI_API_KEY || '').trim(),
        model: (process.env.GEMINI_MODEL || '').trim() || undefined,
        words: (process.env.VOICE_WORDS || '')
            .split(',')
            .map((word) => word.trim())
            .filter(Boolean),
    };
}

// The Todoist project whose header tasks are machines and places. Optional.
const loadAreaProject = () => (process.env.TODOIST_AREA_PROJECT || '').trim();

// TODOIST_ASSIGNEE=Full Name: every task is assigned to this project member.
const loadTodoistAssignee = () => (process.env.TODOIST_ASSIGNEE || '').trim();

// SENDER_NAMES=BOSS=Full Name, Other=Another Name
// Shows a WhatsApp name as another name. Keys are lower case.
function loadSenderNames() {
    const names = {};
    for (const pair of (process.env.SENDER_NAMES || '').split(',')) {
        const [from, to] = pair.split('=').map((part) => (part || '').trim());
        if (from && to) names[from.toLowerCase()] = to;
    }
    return names;
}

// SENDER_PLACES=junior Process=MTN, Other=Oil Boiler
// Work from this WhatsApp name goes under this machine or place in Todoist, when
// the task itself names none. Keys are lower case.
function loadSenderPlaces() {
    const places = {};
    for (const pair of (process.env.SENDER_PLACES || '').split(',')) {
        const [from, to] = pair.split('=').map((part) => (part || '').trim());
        if (from && to) places[from.toLowerCase()] = to;
    }
    return places;
}

// PMT_GROUP_IDS: groups for PMT work. Their tasks get a PMT mark (app, photo,
// Todoist label "PMT"). They are watched like the groups in WA_GROUP_IDS.
function loadPmtGroups() {
    const ids = (process.env.PMT_GROUP_IDS || '').split(',').map((id) => id.trim()).filter(Boolean);
    const bad = ids.find((id) => !id.endsWith('@g.us'));
    if (bad) throw new Error(`PMT_GROUP_IDS has a wrong ID: "${bad}". Group IDs end with @g.us`);
    return ids;
}

// TODOIST_PMT_PROJECTS: the Todoist PMT projects (comma between IDs). Work from
// the PMT group goes there, in the section of its machine.
function loadPmtProjects() {
    return (process.env.TODOIST_PMT_PROJECTS || '').split(',').map((id) => id.trim()).filter(Boolean);
}

function loadGroupIds() {
    const ids = [...new Set([...(process.env.WA_GROUP_IDS || '').split(','), ...loadPmtGroups()]
        .map((id) => id.trim())
        .filter(Boolean))];
    if (ids.length === 0) throw new Error('WA_GROUP_IDS is empty in .env. Run: npm run groups');
    const bad = ids.find((id) => !id.endsWith('@g.us'));
    if (bad) throw new Error(`WA_GROUP_IDS has a wrong ID: "${bad}". Group IDs end with @g.us`);
    return ids;
}

// Accepts "VT": "<section_id>" or
// "VT": { "section": "<section_id>", "phone": "9198...", "spoken": ["Venkat"], "emp_code": "<PMI employee code>" }
// "spoken" is how people say the name in voice messages.
function parsePeople(json) {
    const people = Object.entries(json).map(([name, value]) => {
        const entry = typeof value === 'string' ? { section: value } : value || {};
        const section = String(entry.section || '').trim();
        if (!section || section.startsWith('PASTE')) {
            throw new Error(`config.json: section ID is missing for "${name}". Run: npm run sections`);
        }
        const phones = [entry.phone || []]
            .flat()
            .map((phone) => String(phone).replace(/\D/g, ''))
            .filter(Boolean);
        const empCode = String(entry.emp_code || '').trim();
        const spoken = [entry.spoken || []]
            .flat()
            .map((word) => String(word).trim())
            .filter(Boolean);
        // Their Todoist login (Gmail) or Todoist name: tasks are assigned to them.
        const todoist = String(entry.todoist || '').trim();
        return { name: name.replace(/^@/, '').trim(), section, phones, spoken, empCode, todoist };
    });
    if (people.length === 0) throw new Error('config.json has no people in it');
    return people;
}

function loadPeople() {
    const file = path.join(ROOT, 'config.json');
    if (!fs.existsSync(file)) {
        throw new Error('config.json not found. Copy config.example.json to config.json');
    }
    let json;
    try {
        json = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
    } catch (error) {
        throw new Error(`config.json is not valid JSON: ${error.message}`);
    }
    return parsePeople(json);
}

// Pending work photo, sent to one group at fixed times (Monday to Saturday).
// PENDING_PHOTO_GROUP must also be in WA_GROUP_IDS. Empty = nothing is sent.
// The person who gets a voice task when no known name is said in it.
function loadDefaultPerson(people) {
    const name = (process.env.DEFAULT_PERSON || '').trim();
    if (!name) return null;
    const person = people.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (!person) throw new Error(`DEFAULT_PERSON "${name}" in .env must also be in config.json`);
    return person.name;
}

function loadPendingPhoto(groupIds) {
    const groupId = (process.env.PENDING_PHOTO_GROUP || '').trim();
    if (!groupId) return null;
    if (!groupIds.includes(groupId)) {
        throw new Error('PENDING_PHOTO_GROUP must also be in WA_GROUP_IDS in .env');
    }
    const times = (process.env.PENDING_PHOTO_TIMES || '07:00,19:00').split(',').map((t) => t.trim()).filter(Boolean);
    for (const time of times) {
        const m = /^(\d{1,2}):(\d{2})$/.exec(time);
        if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) {
            throw new Error(`PENDING_PHOTO_TIMES has a wrong time: "${time}". Example: 07:00,19:00`);
        }
    }
    // Each PMT group gets its own photo with only the PMT work.
    return { groupId, groupIds, times, pmtGroups: loadPmtGroups() }; // the photo shows the tasks of all groups
}

module.exports = { loadPmtProjects, loadPmtGroups, loadDefaultPerson, loadTodoistAssignee, loadPendingPhoto, loadToken, loadGemini, loadAreaProject, loadSenderNames, loadSenderPlaces, loadGroupIds, loadPeople, parsePeople };
