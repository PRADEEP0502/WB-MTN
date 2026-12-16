'use strict';

// Pending work photo: at fixed times (PENDING_PHOTO_TIMES) the bot sends one
// photo of all pending work to one group (PENDING_PHOTO_GROUP). The photo has
// all the details; the caption is only a short note. The numbers in the photo
// are saved when it is sent, so people can reply "1 done" to it as usual.

const { MessageMedia } = require('whatsapp-web.js');
const { numberPending } = require('./list');
const { toIsoDate, toShortDate } = require('./parse');
const { sendGroupPhoto } = require('./read-only');

const DAY = 24 * 60 * 60 * 1000;

const esc = (text) =>
    String(text).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

function timeLabel(date) {
    const h = date.getHours();
    const m = String(date.getMinutes()).padStart(2, '0');
    return `${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}`;
}

// Every rule is inside #card, so the web page can show the same card.
const PHOTO_STYLE = `
#card, #card * { box-sizing: border-box; margin: 0; }
#card { width: 720px; padding: 28px; font-family: "Segoe UI", Arial, sans-serif; color: #e8e9ee; line-height: normal;
        background: radial-gradient(circle at 0 0, #1b2250 0, #0b0c10 55%); }
#card .ptop { display: flex; justify-content: space-between; align-items: flex-end; margin-bottom: 18px; }
#card h1 { font-size: 28px; font-weight: 700; }
#card .sub { color: #9a9cab; font-size: 16px; margin-top: 4px; }
#card .count { text-align: right; font-size: 15px; color: #9a9cab; }
#card .count b { display: block; font-size: 34px; color: #fff; }
#card .count .late { color: #ff6b6b; }
#card .person { background: #14151b; border: 1px solid #23252f; border-radius: 16px; padding: 14px 18px; margin-top: 12px; }
#card h2 { font-size: 19px; color: #8fa2ff; margin-bottom: 6px; }
#card .row { display: flex; gap: 12px; padding: 8px 0; border-top: 1px solid #23252f; font-size: 17px; line-height: 1.35; }
#card .row:first-of-type { border-top: 0; }
#card .no { min-width: 30px; height: 30px; border-radius: 9px; background: #4f6bff; color: #fff; font-weight: 700;
      display: flex; align-items: center; justify-content: center; font-size: 15px; }
#card .text { flex: 1; }
#card .area { color: #9a9cab; font-size: 14px; }
#card .tag { align-self: center; white-space: nowrap; font-size: 13px; padding: 3px 9px; border-radius: 99px; }
#card .tag.late { background: #3a1518; color: #ff8585; }
#card .tag.today { background: #1d2550; color: #a9b6ff; }
#card .done { text-align: center; font-size: 22px; padding: 40px 0; color: #7ee2a8; }
#card .foot { color: #9a9cab; font-size: 14px; margin-top: 16px; }
`;

// The card only: <div id="card">...</div>. tasks: pending tasks with
// { assignee, task_text, due_date, area }. now is a Date.
function photoCard(tasks, now) {
    const today = toIsoDate(now);
    const late = tasks.filter((t) => t.due_date < today).length;
    const daysLate = (t) => Math.round((new Date(`${today}T00:00`) - new Date(`${t.due_date}T00:00`)) / DAY);
    const tag = (t) => {
        if (t.due_date >= today) return '<span class="tag today">Today</span>';
        const d = daysLate(t);
        return `<span class="tag late">Late ${d} day${d === 1 ? '' : 's'}</span>`;
    };
    const people = numberPending(tasks)
        .map(({ name, tasks: own }) => `<div class="person"><h2>${esc(name)} · ${own.length}</h2>
${own.map((t) => `<div class="row"><span class="no">${t.number}</span><div class="text">${esc(t.task_text)}${
            t.area ? `<div class="area">${esc(t.area)}</div>` : ''}</div>${tag(t)}</div>`).join('\n')}</div>`)
        .join('\n');
    const body = tasks.length === 0 ? '<div class="done">All work is done. Nothing is pending.</div>' : people;
    return `<div id="card">
<div class="ptop"><div><h1>Pending work</h1><div class="sub">${toShortDate(today)} · ${timeLabel(now)}</div></div>
<div class="count"><b>${tasks.length}</b>pending${late ? ` · <span class="late">${late} late</span>` : ''}</div></div>
${body}
<div class="foot">Finished? Reply to this photo with the number, for example: 1 done</div>
</div>`;
}

// The whole page that is turned into the photo.
const buildPendingHtml = (tasks, now) => `<!DOCTYPE html><html><head><meta charset="utf-8">
<style>body { margin: 0; background: #0b0c10; }${PHOTO_STYLE}</style></head><body>${photoCard(tasks, now)}</body></html>`;

// Takes a picture of the HTML with the browser that WhatsApp already uses.
async function renderPng(browser, html) {
    const page = await browser.newPage();
    try {
        await page.setViewport({ width: 720, height: 400, deviceScaleFactor: 2 });
        await page.setContent(html, { waitUntil: 'load' });
        const card = await page.$('#card');
        return Buffer.from(await card.screenshot({ type: 'png' }));
    } finally {
        await page.close().catch(() => {});
    }
}

const PHOTO_TITLE = 'Pending work';

// Short note under the photo: count, who is late, how to reply.
function photoCaption(tasks, now) {
    const today = toIsoDate(now);
    const head = `*${PHOTO_TITLE} ${toShortDate(today)} · ${timeLabel(now)}*`;
    if (tasks.length === 0) return `${head}\nAll work is done. Nothing is pending.`;
    const late = numberPending(tasks)
        .map(({ name, tasks: own }) => [name, own.filter((t) => t.due_date < today).length])
        .filter(([, n]) => n > 0);
    const lateCount = late.reduce((sum, [, n]) => sum + n, 0);
    const lines = [head, `${tasks.length} pending${lateCount ? ` · ${lateCount} late` : ''}`];
    if (late.length) lines.push(`Late: ${late.map(([name, n]) => `${name} ${n}`).join(', ')}`);
    lines.push('Finished? Reply to this photo with the number, for example: 1 done');
    return lines.join('\n');
}

// True for the caption of our own photo, so it is not read as a task.
const isPhotoCaption = (body) => new RegExp(String.raw`^\*?${PHOTO_TITLE} \d\d\.\d\d\.\d\d`).test(body.trim());

// linkPhoto(messageId, numbered tasks) is called after sending, so "1 done" works.
function createPendingPhoto({ client, db, groupId, linkPhoto, now = () => new Date(), log = console.log }) {
    const pendingSql = db.prepare(`SELECT * FROM tasks WHERE group_id = ? AND status = 'pending'
        AND due_date <= ? ORDER BY id`);

    return async function sendPendingPhoto() {
        const at = now();
        const today = toIsoDate(at);
        const tasks = pendingSql.all(groupId, today);
        const png = await renderPng(client.pupBrowser, buildPendingHtml(tasks, at));
        const media = new MessageMedia('image/png', png.toString('base64'), 'pending.png');
        const sent = await sendGroupPhoto(client, groupId, media, photoCaption(tasks, at));
        const numbered = numberPending(tasks).flatMap((p) => p.tasks);
        if (sent?.id?.id && numbered.length) linkPhoto(sent.id.id, at, numbered);
        log(`[Photo] Pending work photo sent: ${tasks.length} task(s).`);
    };
}

module.exports = { buildPendingHtml, photoCard, photoCaption, isPhotoCaption, PHOTO_STYLE, createPendingPhoto };
