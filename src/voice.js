'use strict';

// Sends one voice message to Google Gemini and gets back the words, and the
// tasks in them. Nothing here talks to WhatsApp or Todoist.

const { toIsoDate } = require('./parse');

const API_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const DEFAULT_MODEL = 'gemini-4-hydrogen';
// Tried in this order when a model is busy or its free limit is over (each model
// has its own daily limit). 3.8-flash was tested with real Tamil messages.
// Do not use the smaller gemini-3.5-flash-lite: it invented wrong machine names.
// gemini-4-carbon and gemini-4-neon have no free limit.
// The last ones were added later, for more free voice messages a day; a backup
// that cannot do this work (error 400 or 404) is left out for a day.
const BACKUP_MODELS = [
    'gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash',
    'gemini-3-flash-preview', 'gemini-2.5-flash', 'gemini-omni-1.2-flash', 'gemini-omni-1.1-flash',
];
const LIMIT_MS = 90000;
const HOUR = 3600000;

// "Please retry in 4h29m4.5s" in a free limit answer: the wait in ms, else null.
function retryAfter(body) {
    const m = /retry in\s*(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:([\d.]+)s)?/i.exec(body);
    if (!m || !(m[1] || m[2] || m[3])) return null;
    return Math.ceil(((Number(m[1]) || 0) * 3600 + (Number(m[2]) || 0) * 60 + (Number(m[3]) || 0)) * 1000);
}

const NO_AREA = 'none';

function buildPrompt(people, words, sentAt, isReply, areas = []) {
    const weekday = sentAt.toLocaleDateString('en-GB', { weekday: 'long' });
    const names = people.map((p) =>
        p.spoken.length ? `- ${p.name} (also called: ${p.spoken.join(', ')})` : `- ${p.name}`,
    );
    return [
        'This is a voice message from an office WhatsApp group in Tamil Nadu. The speaker uses Tamil, English or a mix.',
        `It was sent on ${weekday}, ${toIsoDate(sentAt)}.`,
        isReply
            ? 'It is a reply to an earlier message that gave a task.'
            : 'It is not a reply to a task message.',
        '',
        'People who can get tasks:',
        ...names,
        '',
        ...(words.length
            ? [`Places, machines and names that are often said: ${words.join(', ')}. Use this spelling, but only if the word was really said.`, '']
            : []),
        ...(areas.length
            ? [
                  'Machines and places (the group in brackets is the department):',
                  ...areas.map((a) => `- ${a.name}${a.section ? ` (${a.section})` : ''}`),
                  'People say them short, for example "6T" for "6T mechine", "stenter one" for "STENTER -1" or "slit open two" for "SLIT OPEN-2".',
                  '',
              ]
            : []),
        'Fill the fields like this:',
        '- transcript: the exact words. Write Tamil words in Tamil script and English words in English.',
        '- completed: true only if the speaker clearly says the work is already finished. False for questions, plans and part-finished work.',
        '- tasks: one entry for each piece of work that the speaker wants done. Include work with no name too, for example "somebody bring the key". Empty if it is only talk, a question or a status update.',
        '- tasks.people: names from the list above, spelled exactly as in the list. If no name is spoken, or it is not clearly someone in the list, leave it empty. Never guess.',
        '- tasks.heard_name: the name as you heard it, or empty.',
        '- tasks.text: in simple English, in one line, in this form: "<main subject>, <sub subject>".',
        '  The main subject is the part of the machine or the thing the work is about, in 1 to 4 words, for example "Padder", "Motor", "Steam line", "Tube light", "Cabin key".',
        '  The sub subject is the problem and the work, with every detail that was said: place, company, numbers, and the reason.',
        '  Example: "Padder, dancing cylinder air regulator is not working, change it". Do not write the machine name in it (it goes in machine).',
        '  Leave out the name of the person who must do it, the target date, polite words, and remarks about a photo. Do not add anything that was not said.',
        '- tasks.machine: the machine name or number as it was said, short, like "5T", "V3", "S3" or "Stenter 1". Empty if no machine is said.',
        '- tasks.due_date: the target date as YYYY-MM-DD, or empty if no date or day is spoken.',
        ...(areas.length
            ? [`- tasks.area: the machine or place from the list above that the work is for, spelled exactly as in the list. "${NO_AREA}" if none is said or it is not clear. Never guess.`]
            : []),
    ].join('\n');
}

function buildSchema(people, areas = []) {
    const text = { type: 'string' };
    return {
        type: 'object',
        properties: {
            transcript: text,
            completed: { type: 'boolean' },
            tasks: {
                type: 'array',
                items: {
                    type: 'object',
                    properties: {
                        people: {
                            type: 'array',
                            items: { type: 'string', enum: people.map((p) => p.name) },
                        },
                        heard_name: text,
                        text,
                        machine: text,
                        due_date: text,
                        ...(areas.length && {
                            area: { type: 'string', enum: [...areas.map((a) => a.name), NO_AREA] },
                        }),
                    },
                    required: ['people', 'heard_name', 'text', 'machine', 'due_date', ...(areas.length ? ['area'] : [])],
                },
            },
        },
        required: ['transcript', 'completed', 'tasks'],
    };
}

function isRealDate(text) {
    const [y, m, d] = String(text).split('-').map(Number);
    return /^\d{4}-\d{2}-\d{2}$/.test(text) && toIsoDate(new Date(y, m - 1, d)) === text;
}

// The answer comes from an AI model, so check it and keep only what is valid.
function cleanAnswer(answer, people, sentAt, areas = []) {
    if (typeof answer?.transcript !== 'string' || !Array.isArray(answer.tasks)) {
        throw new Error('Gemini gave an answer in a wrong format');
    }
    const known = new Set(people.map((p) => p.name));
    const areaNames = new Set(areas.map((a) => a.name));
    const tasks = answer.tasks
        .filter((t) => typeof t?.text === 'string' && t.text.trim())
        .map((t) => ({
            people: [...new Set(t.people || [])].filter((name) => known.has(name)),
            heardName: String(t.heard_name || '').trim(),
            text: t.text.replace(/\s+/g, ' ').trim(),
            dueDate: isRealDate(t.due_date) && t.due_date >= toIsoDate(sentAt) ? t.due_date : null,
            area: areaNames.has(t.area) ? t.area : null,
            machine: String(t.machine || '').replace(/\s+/g, ' ').trim().slice(0, 30),
        }));
    return { transcript: answer.transcript.trim(), completed: answer.completed === true, tasks };
}

const isBusy = (error) =>
    error.name === 'TimeoutError' || [404, 429].includes(error.status) || error.status >= 500;

// areas() gives the machines and places from Todoist (see areas.js).
function createVoiceReader({ apiKey, model = DEFAULT_MODEL, words = [], people, areas: getAreas = () => [] }) {
    async function ask(model, audio, { sentAt, isReply }) {
        const areas = getAreas();
        const response = await fetch(API_URL, {
            method: 'POST',
            headers: {
                'x-goog-api-key': apiKey,
                'Content-Type': 'application/json',
                'Api-Revision': '2026-05-20',
            },
            body: JSON.stringify({
                model,
                store: false, // do not keep the voice message in the Gemini history
                input: [
                    { type: 'text', text: buildPrompt(people, words, sentAt, isReply, areas) },
                    // WhatsApp says "audio/ogg; codecs=opus". Gemini wants only the first part.
                    { type: 'audio', data: audio.data, mime_type: audio.mimetype.split(';')[0].trim() },
                ],
                generation_config: { thinking_level: 'low' },
                response_format: {
                    type: 'text',
                    mime_type: 'application/json',
                    schema: buildSchema(people, areas),
                },
            }),
            signal: AbortSignal.timeout(LIMIT_MS),
        });
        const body = await response.text();
        if (!response.ok) {
            let hint = '';
            if (/api.?key/i.test(body)) hint = ' (check GEMINI_API_KEY in .env)';
            const freeLimit = response.status === 429 && /free tier/i.test(body);
            if (freeLimit) hint = ' (free plan limit is over for this model)';
            const details = body.replace(/\s+/g, ' ').slice(0, 200);
            const error = new Error(`Gemini error ${response.status}${hint}: ${details}`);
            // A model whose daily limit is over, or that does not exist, is not asked
            // again until Google says it is open again.
            // "limit: 0": this model is not in the free plan at all.
            const noFree = freeLimit && /limit:\s*0\b/.test(body);
            const rest = noFree || response.status === 404 ? 24 * HOUR : freeLimit ? retryAfter(body) ?? HOUR : 0;
            throw Object.assign(error, { status: response.status, rest });
        }
        const result = JSON.parse(body);
        const text = (result.steps || [])
            .filter((step) => step.type === 'model_output')
            .flatMap((step) => step.content || [])
            .filter((part) => part.type === 'text')
            .map((part) => part.text)
            .join('');
        if (result.status !== 'completed' || !text) {
            throw new Error(`Gemini gave no answer (status: ${result.status})`);
        }
        return { ...cleanAnswer(JSON.parse(text), people, sentAt, areas), model };
    }

    const models = [model, ...BACKUP_MODELS.filter((m) => m !== model)];
    const restUntil = new Map(); // model -> time it can be asked again

    // Throws when every model is resting, so the voice message is not even
    // downloaded. error.retryAt: when the first model is open again.
    function checkOpen() {
        const now = Date.now();
        if (models.some((m) => (restUntil.get(m) || 0) <= now)) return;
        const retryAt = Math.min(...models.map((m) => restUntil.get(m)));
        const at = new Date(retryAt).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase();
        const error = new Error(`Gemini free limit is over for today, it opens again at ${at}`);
        throw Object.assign(error, { status: 429, retryAt });
    }

    // audio: { data: <base64>, mimetype }
    async function readVoice(audio, info) {
        checkOpen();
        let lastError;
        for (const name of models) {
            if ((restUntil.get(name) || 0) > Date.now()) continue;
            try {
                return await ask(name, audio, info);
            } catch (error) {
                // A backup model that does not take this request: try the next one.
                const unfit = name !== model && error.status === 400 && !/api.?key/i.test(error.message);
                if (unfit) error.rest = 24 * HOUR;
                if (!isBusy(error) && !unfit) throw error;
                if (error.rest) restUntil.set(name, Date.now() + error.rest);
                lastError = error;
            }
        }
        // Every model is resting now: the voice message waits till the first opens.
        if (models.every((m) => (restUntil.get(m) || 0) > Date.now())) {
            lastError.retryAt = Math.min(...models.map((m) => restUntil.get(m)));
        }
        throw lastError;
    }
    return Object.assign(readVoice, { checkOpen });
}

module.exports = { createVoiceReader };
