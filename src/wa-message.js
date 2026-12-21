'use strict';

const userPart = (id) => String(id).split('@')[0].split(':')[0];
const asText = (id) => (typeof id === 'string' ? id : id?._serialized || id?.$1 || '');

const groupIdOf = (msg) => asText(msg.id.remote);

// People picked from the "@" list appear in the text as a number. That can be
// the phone number or WhatsApp's private "LID" number, so ask for the phone.
async function readMentions(client, msg) {
    const ids = (msg.mentionedIds || []).map(asText).filter(Boolean);
    if (ids.length === 0) return [];
    const found = await client.getContactLidAndPhone(ids).catch(() => []);
    return ids.map((id, i) => ({
        token: userPart(id),
        phone: found[i]?.pn ? userPart(found[i].pn) : null,
    }));
}

// The text of the message that was answered (a photo or voice: its kind), for the log
// and to find a task that was given in Todoist and also written in the group.
function readQuotedText(msg) {
    const quoted = msg.hasQuotedMsg ? msg.rawData?.quotedMsg : null;
    if (!quoted) return null;
    return String(quoted.body && quoted.type === 'chat' ? quoted.body : quoted.caption || `(${quoted.type || 'message'})`).slice(0, 500);
}

async function readQuotedId(msg) {
    if (!msg.hasQuotedMsg) return null;
    return msg.rawData?.quotedStanzaID || (await msg.getQuotedMessage())?.id?.id || null;
}

// Who sent the message: the config.json name if the number is there, or the
// person's WhatsApp name, or the number. names changes a WhatsApp name to
// another name (SENDER_NAMES in .env).
async function readSender(client, msg, people, names = {}) {
    const id = asText(msg.author) || (msg.fromMe ? asText(client.info?.wid) : '');
    let phone = null;
    if (id) {
        const found = await client.getContactLidAndPhone([id]).catch(() => []);
        phone = found[0]?.pn ? userPart(found[0].pn) : userPart(id);
    }
    const person = people.find((p) => phone && p.phones.includes(phone));
    const whatsappName = msg.rawData?.notifyName || (msg.fromMe ? client.info?.pushname : '');
    const profileName = names[String(whatsappName || '').trim().toLowerCase()] || whatsappName;
    return {
        sender: person?.name || profileName || phone || 'unknown',
        senderPhone: phone,
        person: person?.name || null,
    };
}

// Recorded voice messages come as "ptt", or as "audio" in the ogg format.
// Songs are mostly mp3 or m4a files, so they are not read.
function isVoice(msg) {
    const isOgg = /^audio\/ogg/i.test(msg.rawData?.mimetype || '');
    return msg.type === 'ptt' || (msg.type === 'audio' && isOgg);
}

// Converts a whatsapp-web.js message into the plain object the tracker uses.
async function toPlainMessage(client, msg, people, names) {
    return {
        id: msg.id.id,
        groupId: groupIdOf(msg),
        timestamp: msg.timestamp,
        body: msg.body || '',
        voiceId: isVoice(msg) ? asText(msg.id) : null,
        ...(await readSender(client, msg, people, names)),
        quotedId: await readQuotedId(msg),
        quotedText: readQuotedText(msg),
        mentions: await readMentions(client, msg),
    };
}

// Gets the sound of a voice message: { data: <base64>, mimetype }
async function downloadVoice(client, voiceId) {
    const msg = await client.getMessageById(voiceId);
    const media = await msg?.downloadMedia();
    if (!media?.data) throw new Error('WhatsApp could not download the voice message');
    return media;
}

module.exports = { toPlainMessage, downloadVoice, groupIdOf, isVoice };
