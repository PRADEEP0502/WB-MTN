'use strict';

// The app asks the bot to complete a task (after every SOP step was ticked).
// Only the bot changes tasks and Todoist, so the app never writes the bot's
// database. The bot listens only on this computer (127.0.0.1), and each ask
// needs the secret in data/bot-api.json, which the bot writes when it starts.

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');

const API_FILE = path.join(__dirname, '..', 'data', 'bot-api.json');
const PORT = Number(process.env.BOT_API_PORT) || 3101;

// In the bot. complete(id, by) gives { ok } or { error }.
function startBotApi(complete, { file = API_FILE, port = PORT, log = console.log } = {}) {
    const token = crypto.randomBytes(24).toString('hex');
    const server = http.createServer(async (req, res) => {
        const answer = (status, body) => {
            res.writeHead(status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(body));
        };
        const given = Buffer.from(String(req.headers['x-wb-token'] || ''));
        const ok = given.length === token.length && crypto.timingSafeEqual(given, Buffer.from(token));
        if (req.method !== 'POST' || req.url !== '/complete' || !ok) return answer(403, { error: 'Not allowed' });
        let body = '';
        for await (const chunk of req) {
            body += chunk;
            if (body.length > 2000) return answer(413, { error: 'Too much data' });
        }
        try {
            const { id, by } = JSON.parse(body);
            answer(200, (await complete(Number(id), String(by))) || { error: 'The bot could not complete it. Try again.' });
        } catch (error) {
            answer(400, { error: error.message });
        }
    });
    server.on('error', (error) => log(`[App] The bot cannot listen on port ${port}: ${error.message}. Completing in the app is off.`));
    server.listen(port, '127.0.0.1', () => {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify({ port: server.address().port, token }), { mode: 0o600 });
    });
    return server;
}

// In the app: asks the bot. Gives { ok } or { error }.
async function completeViaBot(id, by, file = API_FILE) {
    let api;
    try {
        api = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        return { error: 'The bot is not running. Try again in a minute.' };
    }
    try {
        const res = await fetch(`http://127.0.0.1:${api.port}/complete`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-wb-token': api.token },
            body: JSON.stringify({ id, by }),
            signal: AbortSignal.timeout(30000),
        });
        return await res.json();
    } catch {
        return { error: 'The bot is not running. Try again in a minute.' };
    }
}

module.exports = { startBotApi, completeViaBot };
