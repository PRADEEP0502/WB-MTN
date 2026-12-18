'use strict';

// Shows the last messages the bot can see in each watched group.
// Use it when a message in the group did not become a task.
// Stop the bot first: only one program can use the WhatsApp login.
// Run with: npm run last

const { createClient, startClient, closeClient } = require('../src/wa-client');
const { loadGroupIds } = require('../src/config');
const { openDb } = require('../src/db');

const COUNT = 10;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const time = (seconds) => new Date(seconds * 1000).toLocaleString('en-GB');

async function main() {
    const groupIds = loadGroupIds();
    const db = openDb();
    const lastSeen = db.prepare('SELECT timestamp FROM last_seen WHERE group_id = ?');
    const client = createClient();
    try {
        console.log('Starting WhatsApp (read-only). This can take up to a minute...');
        await startClient(client);
        await sleep(15000); // let the chats load
        for (const id of groupIds) {
            const since = lastSeen.get(id)?.timestamp;
            console.log(`\nGroup ${id}`);
            console.log(`   Bot reads messages from: ${since ? time(since) : 'not set'}`);
            let chat;
            try {
                chat = await client.getChatById(id);
            } catch (error) {
                console.log(`   Not found in this WhatsApp: ${error.message}`);
                continue;
            }
            console.log(`   Name: ${chat.name || '(no name)'}`);
            const messages = await chat.fetchMessages({ limit: COUNT });
            if (messages.length === 0) console.log('   No messages loaded.');
            for (const m of messages) {
                const who = m.fromMe ? 'this phone' : m.author || m.from;
                const text = (m.body || '').replace(/\s+/g, ' ').slice(0, 40);
                console.log(`   ${time(m.timestamp)} | ${m.type} | ${who} | ${text}`);
            }
        }
    } finally {
        db.close();
        await closeClient(client);
    }
}

main().catch((error) => {
    console.error('Error:', error?.message || error);
    process.exitCode = 1;
});
