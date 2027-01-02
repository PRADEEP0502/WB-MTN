'use strict';

// Attendance from our JPM HRMS app (HRMS_URL in .env), for the Punctuality mark.
// The HRMS has the eSSL punch reports: for each day and ticket number, late_min
// (minutes late in) and ABSENT for a person with no punch that day. team.json
// gives each person their ticket: { "VT": { "tl": "RAVI", "hrms": "1234" } }.
// Only days with a report in the HRMS count. Read-only: the app only asks.

const { toIsoDate } = require('./parse');

const REFRESH_MS = 30 * 60 * 1000;
const LATE_MINUS = 1; // for each late day
const ABSENT_MINUS = 3; // for each absent day

const addDays = (iso, n) => {
    const d = new Date(`${iso}T12:00:00`);
    d.setDate(d.getDate() + n);
    return toIsoDate(d);
};

// Counts for one person and one week from the HRMS rows: { days, late, absent,
// lateDays, absentDays }, or null when the HRMS has no day of that week.
function countWeek(rows, ticket, week) {
    const end = addDays(week, 6);
    const mine = rows.filter((r) => String(r.ticket).trim() === String(ticket).trim() && r.date >= week && r.date <= end);
    const byDay = new Map();
    for (const r of mine) {
        // ABSENT only when there is no punch row that day.
        if (!byDay.has(r.date) || byDay.get(r.date).status === 'ABSENT') byDay.set(r.date, r);
    }
    if (byDay.size === 0) return null;
    const days = [...byDay.values()];
    const absentDays = days.filter((r) => r.status === 'ABSENT').map((r) => r.date).sort();
    const lateDays = days.filter((r) => r.status !== 'ABSENT' && Number(r.late_min) > 0).map((r) => r.date).sort();
    return { days: days.length, late: lateDays.length, absent: absentDays.length, lateDays, absentDays };
}

// The Punctuality mark out of max from the counts: { value, why }.
function punctualityOf(count, max) {
    const value = Math.max(0, max - LATE_MINUS * count.late - ABSENT_MINUS * count.absent);
    return { value, why: `HRMS, ${count.days} day${count.days === 1 ? '' : 's'}: ${count.late} late, ${count.absent} absent (${LATE_MINUS} less each late, ${ABSENT_MINUS} each absent)` };
}

// url: HRMS_URL. team: from parseTeam (each person may have hrms). It reads the
// rows from two Mondays ago up to today, every 30 minutes. weekOf(person, week)
// gives the counts, or null (no HRMS, no ticket, or no day in the HRMS yet).
function createHrms({ url, user, password, team, now = () => new Date(), fetchJson = defaultFetch, log = console.log }) {
    // The HRMS asks for its sign-in on /api/records (HRMS_USER, HRMS_PASSWORD in .env).
    const headers = user ? { Authorization: `Basic ${Buffer.from(`${user}:${password || ''}`).toString('base64')}` } : {};
    const base = String(url || '').trim().replace(/\/+$/, '');
    const tickets = new Map([...team].filter(([, p]) => p.hrms).map(([name, p]) => [name, String(p.hrms)]));
    let rows = [];
    let readAt = 0;
    let busy = null;

    async function refresh() {
        if (!base || tickets.size === 0) return;
        const today = toIsoDate(now());
        const monday = (() => { const d = new Date(`${today}T12:00:00`); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return toIsoDate(d); })();
        const from = addDays(monday, -7);
        try {
            const answer = await fetchJson(`${base}/api/records?from=${from}&to=${today}`, headers);
            const wanted = new Set(tickets.values());
            rows = (answer?.records || []).filter((r) => wanted.has(String(r.ticket).trim()))
                .map((r) => ({ date: r.date, ticket: String(r.ticket).trim(), late_min: r.late_min, status: r.status || '' }));
            readAt = Date.now();
        } catch (error) {
            log(`[HRMS] Attendance not read: ${error.message}`);
        }
    }

    return {
        on: Boolean(base) && tickets.size > 0,
        // Starts reading, and again every 30 minutes.
        start() {
            if (!this.on) return null;
            busy = refresh();
            const timer = setInterval(() => { busy = refresh(); }, REFRESH_MS);
            timer.unref?.();
            return busy;
        },
        ready: () => busy,
        readAt: () => readAt,
        weekOf(person, week) {
            const ticket = tickets.get(person);
            return ticket ? countWeek(rows, ticket, week) : null;
        },
    };
}

async function defaultFetch(address, headers = {}) {
    const res = await fetch(address, { headers, signal: AbortSignal.timeout(20000) });
    if (res.status === 401) throw new Error('HRMS answered 401: set HRMS_USER and HRMS_PASSWORD in .env (the HRMS sign-in)');
    if (!res.ok) throw new Error(`HRMS answered ${res.status}`);
    return res.json();
}

module.exports = { createHrms, countWeek, punctualityOf, LATE_MINUS, ABSENT_MINUS };
