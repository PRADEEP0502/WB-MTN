'use strict';

// Safety guard: makes it impossible for this project to send or change
// anything on WhatsApp through whatsapp-web.js, except the pending work photo
// (see sendGroupPhoto below).
//
// It works as an allow-list. Every library method that is not clearly a
// "read" is replaced with one that throws an error. If a future library
// version adds a new sending method, it is blocked too.

const wwebjs = require('whatsapp-web.js');

const ALLOWED = new Set([
    // connect / disconnect
    'inject',
    'initialize',
    'attachEventListeners',
    'initWebVersionCache',
    'setDeviceName',
    'destroy',
    '_registerFramenavigatedHandler',
    // reading
    '_patch',
    '_clone',
    '_getChatId',
    'reload',
    'fetchMessages',
    'searchMessages',
    'isRegisteredUser',
    'downloadMedia',
    'downloadMediaStream',
]);

const GUARDED_CLASSES = [
    'Client',
    'Chat',
    'PrivateChat',
    'GroupChat',
    'Channel',
    'Broadcast',
    'Message',
    'Contact',
    'PrivateContact',
    'BusinessContact',
    'Label',
];

function isAllowed(name) {
    return name === 'constructor' || /^get[A-Z]/.test(name) || ALLOWED.has(name);
}

// The only thing the bot may send: a PNG photo to a group that was allowed
// with allowPhotoTo() (PENDING_PHOTO_GROUP in .env). Kept before the guard
// replaces sendMessage.
const originalSend = wwebjs.Client.prototype.sendMessage;
const photoGroups = new Set();

function allowPhotoTo(groupId) {
    photoGroups.add(groupId);
}

async function sendGroupPhoto(client, groupId, media, caption) {
    if (!photoGroups.has(groupId)) throw new Error(`Blocked: sending to ${groupId} is not allowed.`);
    if (!(media instanceof wwebjs.MessageMedia) || media.mimetype !== 'image/png') {
        throw new Error('Blocked: only a PNG photo can be sent.');
    }
    return originalSend.call(client, groupId, media, { caption, sendSeen: false });
}

function enforceReadOnly() {
    for (const className of GUARDED_CLASSES) {
        const proto = wwebjs[className]?.prototype;
        if (!proto) continue;

        for (const name of Object.getOwnPropertyNames(proto)) {
            const descriptor = Object.getOwnPropertyDescriptor(proto, name);
            if (typeof descriptor.value !== 'function' || isAllowed(name)) continue;

            Object.defineProperty(proto, name, {
                ...descriptor,
                value() {
                    throw new Error(`Blocked: ${className}.${name}() - this bot is read-only.`);
                },
            });
        }
    }
}

module.exports = { enforceReadOnly, allowPhotoTo, sendGroupPhoto };
