'use strict';

// Phone notifications (Web Push) without an extra package. The push has no
// text in it: the phone wakes up the app's service worker (app/sw.js), and that
// asks the app what to show (/push/latest). So nothing needs to be encrypted;
// only the VAPID key proves that the push comes from this server.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const KEY_FILE = path.join(__dirname, '..', 'data', 'vapid.json');
const b64url = (buf) => Buffer.from(buf).toString('base64url');

// The server's key pair, made once and kept in data/vapid.json (not in git).
function loadKeys(file = KEY_FILE) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
        const keys = {
            publicKey: b64url(publicKey.export({ format: 'der', type: 'spki' }).subarray(-65)), // the raw 65-byte point
            privateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }),
        };
        if (file) {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, JSON.stringify(keys), { mode: 0o600 });
        }
        return keys;
    }
}

// The VAPID header for one push service (its origin).
function vapidHeader(endpoint, keys, now = Date.now()) {
    const audience = new URL(endpoint).origin;
    const subject = process.env.VAPID_SUBJECT || 'mailto:noreply@example.com';
    const part = (obj) => b64url(JSON.stringify(obj));
    const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: audience, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })}`;
    const signature = crypto.sign('sha256', Buffer.from(unsigned), { key: keys.privateKey, dsaEncoding: 'ieee-p1363' });
    return `vapid t=${unsigned}.${b64url(signature)}, k=${keys.publicKey}`;
}

// Sends an empty push. Gives 'ok', 'gone' (the phone left: remove it) or 'failed'.
async function sendPush(sub, keys, fetchFn = fetch) {
    try {
        const res = await fetchFn(sub.endpoint, {
            method: 'POST',
            headers: { TTL: '86400', Urgency: 'high', Authorization: vapidHeader(sub.endpoint, keys), 'Content-Length': '0' },
            signal: AbortSignal.timeout(15000),
        });
        if (res.status === 404 || res.status === 410) return 'gone';
        return res.ok ? 'ok' : 'failed';
    } catch {
        return 'failed';
    }
}

module.exports = { loadKeys, vapidHeader, sendPush };
