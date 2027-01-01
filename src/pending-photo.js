'use strict';

// Pending work photo: at fixed times (PENDING_PHOTO_TIMES) the bot sends one
// photo of all pending work to one group (PENDING_PHOTO_GROUP). The photo has
// all the details; the caption is only a short note. The numbers in the photo
// are saved when it is sent, so people can reply "1 done" to it as usual.

const fs = require('fs');
const path = require('path');
const { MessageMedia } = require('whatsapp-web.js');
const { numberPending, priorityOf, byPriority } = require('./list');
const { toIsoDate, toShortDate, taskNo } = require('./parse');
const { sendGroupPhoto } = require('./read-only');

const DAY = 24 * 60 * 60 * 1000;

const esc = (text) =>
    String(text).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

function timeLabel(date) {
    const h = date.getHours();
    const m = String(date.getMinutes()).padStart(2, '0');
    return `${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}`;
}

// Company logo at the top of the report. Optional: no file, no logo.
const LOGO_FILE = path.join(__dirname, '..', 'assets', 'logo.png');
let logoCache;
function logoSrc() {
    if (logoCache === undefined) {
        logoCache = fs.existsSync(LOGO_FILE) ? `data:image/png;base64,${fs.readFileSync(LOGO_FILE).toString('base64')}`: '';
    }
    return logoCache;
}

// A white report in the logo's colours (black and red). Every rule is inside
// #card, so the web page can show the same card.
const PHOTO_STYLE = `
#card, #card * { box-sizing: border-box; margin: 0; }
#card { width: 760px; padding: 30px 32px 24px; background: #fff; color: #1a1a1a; line-height: normal;
        font-family: "Segoe UI", Arial, sans-serif; border-top: 8px solid #e10600; }
#card .ptop { display: flex; align-items: center; gap: 18px; padding-bottom: 16px; border-bottom: 2px solid #1a1a1a; }
#card .logo { width: 84px; height: 84px; flex: none; }
#card .company { font-size: 13px; letter-spacing: 3px; color: #e10600; font-weight: 700; }
#card h1 { font-size: 27px; white-space: nowrap; font-weight: 800; color: #111; margin-top: 2px; }
#card .sub { color: #555; font-size: 15px; margin-top: 4px; }
#card .head-text { flex: 1; }
#card .stats { display: flex; gap: 10px; }
#card .stat { min-width: 84px; text-align: center; border: 1.5px solid #d9d9d9; border-radius: 10px; padding: 8px 10px; }
#card .stat b { display: block; font-size: 30px; font-weight: 800; color: #111; }
#card .stat span { font-size: 12px; color: #555; text-transform: uppercase; letter-spacing: 1px; }
#card .stat.late { border-color: #e10600; background: #fff3f2; }
#card .stat.late b { color: #e10600; }
#card table { width: 100%; border-collapse: collapse; margin-top: 18px; font-size: 16px; }
#card th { background: #1a1a1a; color: #fff; font-size: 12px; text-transform: uppercase; letter-spacing: 1px;
           text-align: left; padding: 9px 10px; }
#card th:first-child { border-radius: 6px 0 0 0; } #card th:last-child { border-radius: 0 6px 0 0; }
#card td { padding: 9px 10px; border-bottom: 1px solid #e6e6e6; vertical-align: top; }
#card tr.person td { background: #f3f3f3; font-weight: 700; font-size: 15px; color: #111; border-bottom: 1.5px solid #cfcfcf; }
#card tr.person td span { color: #777; font-weight: 400; }
#card td.no { width: 64px; font-weight: 800; color: #e10600; font-size: 17px; }
#card .tid { color: #888; font-size: 12px; margin-top: 2px; }
#card .tid b { color: #1a7f37; }
#card td.mc { width: 150px; color: #333; }
#card td.mc.none { color: #aaa; }
#card td.due { width: 96px; white-space: nowrap; color: #333; }
#card td.st { width: 144px; }
#card .tag { display: inline-block; white-space: nowrap; font-size: 12px; font-weight: 700; padding: 3px 9px; border-radius: 99px; }
#card .tag.late { background: #e10600; color: #fff; }
#card tr.person.first td { background: #e10600; color: #fff; }
#card tr.person.first span { color: #fff; }
#card .tag.prio { background: #111; color: #fff; margin-right: 7px; padding: 2px 7px; }
#card .tag.today { background: #e8e8e8; color: #333; }
#card .tag.pmt { background: #6d28d9; color: #fff; margin-right: 7px; padding: 2px 8px; }
#card tr.pmt td.no { color: #6d28d9; }
#card .tag.check { background: #ede9fe; color: #5b21b6; margin-right: 7px; padding: 2px 8px; }
#card tr.check td.no { color: #6d28d9; font-size: 18px; }
#card .stat.check { border-color: #6d28d9; } #card .stat.check b { color: #6d28d9; }
#card .done { text-align: center; font-size: 22px; padding: 44px 0; color: #1a7f37; font-weight: 700; }
#card .foot { display: flex; justify-content: space-between; color: #666; font-size: 13px; margin-top: 16px;
              padding-top: 10px; border-top: 1px solid #e6e6e6; }
#card .foot b { color: #e10600; }
`;

// Todoist has "6T mechine"; the report shows "6T machine".
const areaLabel = (area) => area.replace(/\bmechine\b/gi, 'machine');

// The card only: <div id="card">...</div>. tasks: pending tasks with
// { assignee, task_text, due_date, area }. now is a Date.
// title: R7_TITLE, or PMT_TITLE for a PMT group. A task with pmt: true
// gets a PMT mark.
const R7_TITLE = 'P-VT, R7 REPORT';
const PMT_TITLE = 'P-RT, R7 REPORT';

// checks: PMT checklist items due tomorrow, [{ who, text, machine, due }]
// (see pmt.js). They stand under their person, one line for each machine with
// the count, without a number: they are done in Todoist, not with S and C.
const NOBODY = 'Not assigned';
const checkWord = (n) => `${n} check${n === 1 ? '' : 's'} tomorrow`;

function photoCard(tasks, now, title = R7_TITLE, checks = []) {
    const today = toIsoDate(now);
    const late = tasks.filter((t) => t.due_date < today).length;
    const daysLate = (t) => Math.round((new Date(`${today}T00:00`) - new Date(`${t.due_date}T00:00`)) / DAY);
    const status = (t) => {
        const d = daysLate(t);
        if (d <= 0) return `<span class="tag today">${d === 0 ? 'Today' : d === -1 ? 'Tomorrow' : 'Pending'}</span>`;
        return `<span class="tag late">Overdue ${d} day${d === 1 ? '' : 's'}</span>`;
    };
    // Tasks with a priority in Todoist stand above all persons.
    const people = numberPending(tasks);
    const first = people.flatMap((p) => p.tasks).filter(priorityOf)
        .sort((a, b) => byPriority(a, b) || a.due_date.localeCompare(b.due_date));
    const checksOf = (name) => checks.filter((c) => (c.who || NOBODY) === name);
    const checkNames = [...new Set(checks.map((c) => c.who || NOBODY))].filter((name) => !people.some((p) => p.name === name));
    const groups = [
        { name: 'FINISH FIRST', tasks: first, isFirst: true, checks: [] },
        ...people.map((p) => ({ name: p.name, tasks: p.tasks.filter((t) => !priorityOf(t)), checks: checksOf(p.name) })),
        ...checkNames.sort((a, b) => (a === NOBODY) - (b === NOBODY) || a.localeCompare(b)).map((name) => ({ name, tasks: [], checks: checksOf(name) })),
    ].filter((g) => g.tasks.length || g.checks.length);
    const under = (t) => [priorityOf(t) && esc(t.assignee), t.started_at && '<b>Started</b>'].filter(Boolean).join(' · ');
    const rows = groups
        .map(({ name, tasks: own, isFirst, checks: mine }) => [
            `<tr class="person${isFirst ? ' first' : ''}"><td colspan="5">${esc(name)} <span>· ${[own.length && `${own.length} work${own.length === 1 ? '' : 's'}`, mine.length && checkWord(mine.length)].filter(Boolean).join(' · ')}</span></td></tr>`,
            ...own.map((t) => `<tr${t.pmt ? ' class="pmt"' : ''}><td class="no">${t.id ? taskNo(t) : t.number}</td><td>${isFirst ? `<span class="tag prio">P${priorityOf(t)}</span>` : ''}${t.pmt ? '<span class="tag pmt">&#9881; PMT</span>' : ''}${esc(t.task_text)}${under(t) ? `<div class="tid">${under(t)}</div>` : ''}</td>`
                + `<td class="mc${t.area ? '' : ' none'}">${t.area ? esc(areaLabel(t.area)) : '—'}</td>`
                + `<td class="due">${toShortDate(t.due_date)}</td><td class="st">${status(t)}</td></tr>`),
            // One line for each machine: how many checks, not the checks themselves.
            ...[...new Set(mine.map((c) => c.machine))].map((machine) => {
                const n = mine.filter((c) => c.machine === machine).length;
                return `<tr class="check"><td class="no">&#10003;</td><td><span class="tag check">PMT check</span><b>${n} check${n === 1 ? '' : 's'}</b></td>`
                    + `<td class="mc${machine ? '' : ' none'}">${machine ? esc(areaLabel(machine)) : '—'}</td><td class="due">${toShortDate(mine[0].due)}</td><td class="st"><span class="tag today">Tomorrow</span></td></tr>`;
            }),
        ].join('\n'))
        .join('\n');
    const body = tasks.length === 0 && checks.length === 0
        ? '<div class="done">All maintenance work is completed. Nothing is pending.</div>'
        : `<table><thead><tr><th>ID</th><th>Work</th><th>Machine / Area</th><th>Target</th><th>Status</th></tr></thead>
<tbody>${rows}</tbody></table>`;
    const logo = logoSrc() ? `<img class="logo" src="${logoSrc()}" alt="">` : '';
    return `<div id="card">
<div class="ptop">${logo}<div class="head-text"><div class="company">JUNIOR PROCESSING MILL</div>
<h1>${esc(title)}</h1><div class="sub">${toShortDate(today)} · ${timeLabel(now)}</div></div>
<div class="stats"><div class="stat"><b>${tasks.length}</b><span>Pending</span></div>${
    late ? `<div class="stat late"><b>${late}</b><span>Overdue</span></div>` : ''}${
    checks.length ? `<div class="stat check"><b>${checks.length}</b><span>Checks tmrw</span></div>` : ''}</div></div>
${body}
<div class="foot"><span>Work starts: first send <b>ID + s</b> (01s) · Work completed: then send <b>ID + c</b> (01c)</span><span>Maintenance team</span></div>
</div>`;
}

// The whole page that is turned into the photo.
const buildPendingHtml = (tasks, now, title, checks = []) => `<!DOCTYPE html><html><head><meta charset="utf-8">
<style>body { margin: 0; background: #0b0c10; }${PHOTO_STYLE}</style></head><body>${photoCard(tasks, now, title, checks)}</body></html>`;

// Takes a picture of the HTML with the browser that WhatsApp already uses.
async function renderPng(browser, html) {
    const page = await browser.newPage();
    try {
        await page.setViewport({ width: 760, height: 400, deviceScaleFactor: 2 });
        await page.setContent(html, { waitUntil: 'load' });
        const card = await page.$('#card');
        return Buffer.from(await card.screenshot({ type: 'png' }));
    } finally {
        await page.close().catch(() => {});
    }
}

const PHOTO_TITLE = 'Maintenance pending works';

// Short note under the photo: count, who is late, how to reply.
function photoCaption(tasks, now, title = PHOTO_TITLE, checks = []) {
    const today = toIsoDate(now);
    const head = `*${title} ${toShortDate(today)} · ${timeLabel(now)}*`;
    const byPerson = [...new Set(checks.map((c) => c.who || NOBODY))].map((name) => `${name} ${checks.filter((c) => (c.who || NOBODY) === name).length}`);
    const checkLine = checks.length ? [`PMT checks tomorrow: ${byPerson.join(', ')}`] : [];
    if (tasks.length === 0) return [`${head}\nAll work is completed. Nothing is pending.`, ...checkLine].join('\n');
    const late = numberPending(tasks)
        .map(({ name, tasks: own }) => [name, own.filter((t) => t.due_date < today).length])
        .filter(([, n]) => n > 0);
    const lateCount = late.reduce((sum, [, n]) => sum + n, 0);
    const lines = [head, `${tasks.length} pending${lateCount ? ` · ${lateCount} overdue` : ''}`];
    const first = tasks.filter(priorityOf).sort(byPriority);
    if (first.length) lines.push(`*Finish first: ${first.map((t) => `${taskNo(t)} (P${priorityOf(t)})`).join(', ')}*`);
    if (late.length) lines.push(`Overdue: ${late.map(([name, n]) => `${name} ${n}`).join(', ')}`);
    const early = tasks.filter((t) => t.early_c_by && !t.started_at).map((t) => taskNo(t));
    if (early.length) lines.push(`Not completed, S was not sent: ${early.join(', ')}`);
    lines.push(...checkLine);
    lines.push('Start: first send ID + s (01s). Completed: then send ID + c (01c)');
    return lines.join('\n');
}

// True for the caption of our own photo, so it is not read as a task.
// "Pending work" was the title of the first photos.
const isPhotoCaption = (body) => /^\*?(?:Maintenance pending works|PMT pending works|Pending work) \d\d\.\d\d\.\d\d/.test(body.trim());

// linkPhoto(messageId, numbered tasks) is called after sending, so "1 done" works.
// groupId gets the photo. It shows every pending task of all
// groups in groupIds, also tasks with a later target date.
// pmtGroups: their tasks get the PMT mark. only: which tasks are in the photo
// (all when not given). title: the title in the photo.
// checks(at): the PMT checks for the photo (see photoCard), none when not given.
function createPendingPhoto({ client, db, groupId, groupIds = [groupId], pmtGroups = [], only = null, title = R7_TITLE, checks = () => [], linkPhoto, now = () => new Date(), log = console.log }) {
    const pendingSql = db.prepare(`SELECT * FROM tasks WHERE group_id IN (${groupIds.map(() => '?').join(', ')}) AND status = 'pending'
        ORDER BY id`);

    return async function sendPendingPhoto() {
        const at = now();
        const tasks = pendingSql.all(...groupIds).map((t) => ({ ...t, pmt: pmtGroups.includes(t.group_id) })).filter(only || Boolean);
        let due = [];
        try { due = checks(at) || []; } catch (error) { log(`[Photo] PMT checks not read: ${error.message}`); }
        const png = await renderPng(client.pupBrowser, buildPendingHtml(tasks, at, title, due));
        const media = new MessageMedia('image/png', png.toString('base64'), 'pending.png');
        const sent = await sendGroupPhoto(client, groupId, media, photoCaption(tasks, at, title === PMT_TITLE ? 'PMT pending works' : PHOTO_TITLE, due));
        const numbered = numberPending(tasks).flatMap((p) => p.tasks);
        if (sent?.id?.id && numbered.length) linkPhoto(sent.id.id, at, numbered);
        log(`[Photo] ${title} photo sent: ${tasks.length} task(s)${due.length ? `, ${due.length} PMT check(s) for tomorrow` : ''}.`);
    };
}

module.exports = { buildPendingHtml, photoCard, photoCaption, isPhotoCaption, PHOTO_STYLE, createPendingPhoto, R7_TITLE, PMT_TITLE, timeLabel };
