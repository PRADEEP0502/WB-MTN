'use strict';

// Prints the name and ID of every WhatsApp group you are in.
// Run with: npm run groups

const { createClient, startClient, closeClient } = require('../src/wa-client');

const POLL_MS = 2000;
const STABLE_POLLS = 3; // stop when the group count is the same this many times
const MAX_WAIT_MS = 60000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Reads the chat list already loaded in WhatsApp Web. We do not use
// client.getChats() because it also refreshes every group from the server,
// which is slow and fails completely if a single group has a problem.
function readGroups(client) {
    return client.pupPage.evaluate(() =>
        window
            .require('WAWebCollections')
            .Chat.getModelsArray()
            .map((chat) => ({
                id: chat.id._serialized || chat.id.$1,
                name: chat.formattedTitle || chat.name || '(no name)',
                lastActive: chat.t || 0,
            }))
            .filter((chat) => chat.id && chat.id.endsWith('@g.us')),
    );
}

// After the first login, chats arrive little by little. Wait until the
// number of groups stops changing.
async function waitForGroups(client) {
    const deadline = Date.now() + MAX_WAIT_MS;
    let groups = await readGroups(client);
    let stable = 0;

    while (Date.now() < deadline) {
        await sleep(POLL_MS);
        const next = await readGroups(client);
        stable = next.length === groups.length ? stable + 1 : 0;
        groups = next;
        if (groups.length > 0 && stable >= STABLE_POLLS) break;
    }
    return groups;
}

function formatDate(unixSeconds) {
    return unixSeconds ? new Date(unixSeconds * 1000).toLocaleDateString('en-GB') : 'unknown';
}

function printGroups(groups) {
    if (groups.length === 0) {
        console.log('\nNo groups found. If you just logged in, wait a minute and run this again.');
        return;
    }

    groups.sort((a, b) => a.name.localeCompare(b.name));
    console.log(`\nFound ${groups.length} group(s):\n`);
    for (const group of groups) {
        console.log(group.name);
        console.log(`   ID: ${group.id}`);
        console.log(`   Last active: ${formatDate(group.lastActive)}\n`);
    }
    console.log('Copy the IDs you want into .env, separated by commas:');
    console.log('WA_GROUP_IDS=<first id>,<second id>');
}

async function main() {
    const client = createClient();
    let closing = false;

    async function finish(code) {
        if (closing) return;
        closing = true;
        // Close the browser properly, or the next run may find it still locked.
        await closeClient(client);
        process.exit(code);
    }

    async function fail(error) {
        if (closing) return;
        console.error('\nError:', error?.message || error);
        await finish(1);
    }

    process.on('SIGINT', () => finish(130));
    client.on('auth_failure', (message) => fail(`Login failed: ${message}`));
    client.on('disconnected', (reason) => fail(`WhatsApp disconnected: ${reason}`));
    client.once('ready', async () => {
        try {
            printGroups(await waitForGroups(client));
            await finish(0);
        } catch (error) {
            await fail(error);
        }
    });

    console.log('Starting WhatsApp (read-only). This can take up to a minute...');
    try {
        await startClient(client);
    } catch (error) {
        await fail(error);
    }
}

main();
