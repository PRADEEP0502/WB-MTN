'use strict';

// The sound of each voice message is kept in data/voice, so it can be read again
// without WhatsApp (by Gemini later, or by Whisper on this PC). Kept 60 days.

const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'data', 'voice');
const KEEP_DAYS = 60;

// "3EB0C1...": only letters and numbers in a file name.
const fileOf = (messageId, dir = DIR) => path.join(dir, `${String(messageId).replace(/[^A-Za-z0-9_-]/g, '')}.ogg`);

// media: { data: <base64>, mimetype }
function saveVoice(messageId, media, dir = DIR) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(fileOf(messageId, dir), Buffer.from(media.data, 'base64'));
}

// { data, mimetype } or null.
function loadVoice(messageId, dir = DIR) {
    const file = fileOf(messageId, dir);
    return fs.existsSync(file) ? { data: fs.readFileSync(file).toString('base64'), mimetype: 'audio/ogg; codecs=opus' } : null;
}

function removeOldVoices(now = Date.now(), dir = DIR) {
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir)) {
        const file = path.join(dir, name);
        if (now - fs.statSync(file).mtimeMs > KEEP_DAYS * 86400000) fs.rmSync(file, { force: true });
    }
}

module.exports = { saveVoice, loadVoice, removeOldVoices, fileOf, VOICE_DIR: DIR };
