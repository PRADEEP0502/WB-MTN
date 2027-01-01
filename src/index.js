'use strict';

const cron = require('node-cron');
const { loadPmtProjects, loadPmtGroups, loadDefaultPerson, loadTodoistAssignee, loadPendingPhoto, loadToken, loadGemini, loadAreaProject, loadSenderNames, loadSenderPlaces, loadGroupIds, loadPeople } = require('./config');
const { parseAreas } = require('./areas');
const { openDb, saveAreas, savePmt, readPmt } = require('./db');
const { pmtAreas, pmtChecklist, pmtChecksOn } = require('./pmt');
const { toIsoDate } = require('./parse');
const { addDays } = require('./marks');
const { createExporter } = require('./pmi-export');
const { createTodoist } = require('./todoist');
const { createTracker } = require('./tracker');
const { createClient, startClient, closeClient } = require('./wa-client');
const { toPlainMessage, downloadVoice, groupIdOf } = require('./wa-message');
const { saveVoice, loadVoice, removeOldVoices } = require('./voice-files');
const { createVoiceReader } = require('./voice');
const { createPendingPhoto, PMT_TITLE } = require('./pending-photo');
const { allowPhotoTo } = require('./read-only');
const { startBotApi } = require('./bot-api');

const CATCH_UP_LIMIT = 300; // messages to look back through, per group

async function main() {
    const groupIds = loadGroupIds();
    const todoist = createTodoist(loadToken());
    const people = loadPeople();
    const defaultPerson = loadDefaultPerson(people);
    const senderNames = loadSenderNames();
    const photo = loadPendingPhoto(groupIds);

    // Stop now if the token or a section ID is wrong, not at the first task.
    const sectionIds = new Set((await todoist.listSections()).map((s) => String(s.id)));
    const wrong = people.find((p) => !sectionIds.has(p.section));
    if (wrong) {
        throw new Error(`Section ID for "${wrong.name}" is not in your Todoist. Run: npm run sections`);
    }

    // Machines and places. Read again every hour, so new machines in Todoist are found.
    const areaProject = loadAreaProject();
    let areaList = [];
    // The app's Machines page reads the list from the file.
    function keepAreas(list) {
        const file = openDb();
        try {
            saveAreas(file, list);
        } finally {
            file.close();
        }
    }
    async function loadAreas() {
        if (!areaProject) return;
        try {
            const [tasks, sections] = await Promise.all([
                todoist.listTasks(areaProject),
                todoist.listSections(),
            ]);
            areaList = parseAreas(tasks, sections.filter((s) => String(s.project_id) === areaProject));
            if (areaList.length) keepAreas(areaList);
        } catch (error) {
            console.error('[Error] Could not read machines from Todoist:', error.message);
        }
    }
    await loadAreas();
    if (areaProject) console.log(`Machines and places from Todoist: ${areaList.length}`);
    const areas = () => areaList;

    // PMT projects: their machines (for work from the PMT group) and the checklist
    // for the app. Read every 15 minutes, so a check done in Todoist shows soon.
    const pmtProjectIds = loadPmtProjects();
    // Todoist people: our person for a Todoist uid (config.json "todoist"), and
    // the names of the project members.
    const personUid = new Map();
    const memberNames = new Map();
    const nameOfUid = (uid) => [...personUid].find(([, id]) => String(id) === String(uid))?.[0] || memberNames.get(String(uid)) || null;
    let pmtMembersRead = false;
    let pmtAreaList = [];
    let pmtProjectList = [];
    async function loadPmt() {
        if (!pmtProjectIds.length) return;
        try {
            const [projects, sections] = await Promise.all([todoist.listProjects(), todoist.listSections()]);
            pmtProjectList = pmtProjectIds.map((id) => projects.find((p) => String(p.id) === id)).filter(Boolean);
            const tasks = new Map();
            for (const p of pmtProjectList) tasks.set(String(p.id), await todoist.listTasks(p.id));
            pmtAreaList = pmtProjectList.flatMap((p) => pmtAreas(p, tasks.get(String(p.id)), sections));
            // Who a check is assigned to: the PMT project members, read once.
            if (!pmtMembersRead) {
                for (const p of pmtProjectList) {
                    for (const m of await todoist.listCollaborators(p.id)) if (!memberNames.has(String(m.id))) memberNames.set(String(m.id), m.name);
                }
                pmtMembersRead = true;
            }
            const file = openDb();
            try {
                savePmt(file, pmtChecklist(pmtProjectList, (id) => tasks.get(String(id)), sections, nameOfUid));
            } finally {
                file.close();
            }
        } catch (error) {
            console.error('[Error] Could not read PMT from Todoist:', error.message);
        }
    }
    // Work from the PMT group with no machine goes to this project: the one for
    // common work, else the first.
    const pmtHome = () => (pmtProjectList.find((p) => /common/i.test(p.name)) || pmtProjectList[0])?.id || null;

    // In Todoist every new task is assigned to TODOIST_ASSIGNEE. Without it, to the
    // person who must do it ("todoist" in config.json: their Gmail or Todoist name).
    // "todoist" is also used to import tasks assigned to a person by hand in Todoist.
    let assignee = null;
    const assigneeName = loadTodoistAssignee();
    if (areaProject && (assigneeName || people.some((p) => p.todoist))) {
        try {
            const members = await todoist.listCollaborators(areaProject);
            for (const m of members) memberNames.set(String(m.id), m.name);
            const findMember = (wanted) =>
                members.find((m) => [m.name, m.email].some((v) => String(v || '').toLowerCase() === wanted.toLowerCase()));
            if (assigneeName) {
                assignee = findMember(assigneeName) || null;
                if (!assignee) console.error(`[Error] TODOIST_ASSIGNEE "${assigneeName}" is not a member of the Todoist project.`);
            }
            for (const p of people.filter((x) => x.todoist)) {
                const member = findMember(p.todoist);
                if (member) personUid.set(p.name, member.id);
                else console.error(`[Error] config.json: Todoist login of ${p.name} is not a member of the Todoist project.`);
            }
            const own = people.filter((p) => personUid.has(p.name)).map((p) => p.name);
            if (assignee) console.log(`All new Todoist tasks are assigned to: ${assignee.name}`);
            else if (own.length) console.log(`Todoist tasks are assigned to the person: ${own.join(', ')}`);
            if (own.length) console.log(`Tasks assigned in Todoist to these people are imported: ${own.join(', ')}`);
        } catch (error) {
            console.error('[Error] Could not read the Todoist project members:', error.message);
        }
    }

    // After the Todoist people are known, so a check shows our name for its person.
    await loadPmt();
    if (pmtProjectIds.length) console.log(`PMT projects: ${pmtProjectList.map((p) => p.name).join(', ')} (${pmtAreaList.length} machines)`);
    const db = openDb();
    const exportTasks = createExporter({ db, people, groupIds });
    const client = createClient();

    const gemini = loadGemini();
    let readVoice = null;
    if (gemini.apiKey) {
        const askGemini = createVoiceReader({ ...gemini, people, areas });
        readVoice = async (voiceId, info) => {
            askGemini.checkOpen(); // no download while Gemini cannot read it
            let audio = loadVoice(info.messageId);
            if (!audio) {
                audio = await downloadVoice(client, voiceId);
                keepVoice(info.messageId, audio);
            }
            return askGemini(audio, info);
        };
    } else {
        console.log('GEMINI_API_KEY is empty in .env, so voice messages are not analyzed.');
    }
    const tracker = createTracker({
        db, todoist, people, readVoice, areas, senderPlaces: loadSenderPlaces(), pmtGroups: loadPmtGroups(), pmtAreas: () => pmtAreaList, pmtHome,
        assigneeId: (person) => assignee?.id ?? personUid.get(person) ?? null,
        memberName: (uid) => memberNames.get(String(uid)) || null,
        defaultPerson,
    });
    if (defaultPerson) console.log(`Voice messages and work texts with no known name go to: ${defaultPerson}`);
    // Tasks assigned by hand in Todoist to a team member (see "todoist" in config.json).
    const personOfUid = (uid) => [...personUid].find(([, id]) => String(id) === String(uid))?.[0] || null;
    const usual = assignee && {
        uid: String(assignee.id),
        person: people.find((p) => p.name.toLowerCase() === assignee.name.toLowerCase())?.name || null,
    };
    const importTodoist = () =>
        personUid.size && areaProject
            ? tracker.importTodoist({ projectId: areaProject, groupId: photo?.groupId || groupIds[0], personOf: personOfUid, usual })
            : null;

    // One job at a time, so a "done" reply never overtakes its task.
    let queue = Promise.resolve();
    function enqueue(job) {
        queue = queue.then(job).then(exportTasks).catch((error) => console.error('[Error]', error.message));
        return queue;
    }

    // The app completes a task after every SOP step was ticked (see bot-api.js).
    startBotApi(async (id, by) => {
        let result;
        await enqueue(async () => { result = await tracker.completeFromApp(id, by); });
        return result;
    });

    // Messages sent while the bot was off are read from this time onwards.
    // For a group seen for the first time, old history is not imported.
    const startedAt = Math.floor(Date.now() / 1000);
    const lastSeen = db.prepare('SELECT timestamp FROM last_seen WHERE group_id = ?');
    const remember = db.prepare('INSERT OR IGNORE INTO last_seen (group_id, timestamp) VALUES (?, ?)');
    const since = new Map();
    for (const id of groupIds) {
        since.set(id, lastSeen.get(id)?.timestamp ?? startedAt);
        remember.run(id, startedAt);
    }

    function keepVoice(messageId, media) {
        try {
            saveVoice(messageId, media);
        } catch (error) {
            console.error('[Voice] Could not save the voice file:', error.message);
        }
    }

    const handled = new Set();
    const groupNames = new Map(); // for the app's WhatsApp page
    async function handle(msg) {
        if (handled.has(msg.id.id)) return;
        const message = await toPlainMessage(client, msg, people, senderNames);
        // The sound is saved at once, so it can be read later without WhatsApp.
        if (message.voiceId && !loadVoice(message.id)) {
            try {
                const media = await msg.downloadMedia();
                if (media?.data) keepVoice(message.id, media);
            } catch (error) {
                console.error('[Voice] Could not download the voice message:', error.message);
            }
        }
        await tracker.handle({ ...message, groupName: groupNames.get(message.groupId) || null });
        handled.add(msg.id.id);
    }

    async function catchUp(limit = CATCH_UP_LIMIT) {
        for (const id of groupIds) {
            try {
                const chat = await client.getChatById(id);
                if (chat.name) groupNames.set(id, chat.name);
                const messages = await chat.fetchMessages({ limit });
                messages.sort((a, b) => a.timestamp - b.timestamp);
                for (const msg of messages) {
                    if (msg.timestamp >= since.get(id)) await handle(msg);
                }
            } catch (error) {
                console.error(`[Error] Could not read group ${id}: ${error.message}`);
                if (isDeadPage(error)) restartWhatsApp(error.message); // not awaited: we are in the queue
            }
        }
    }

    let closing = false;
    const isDeadPage = (error) =>
        /detached Frame|Target closed|Session closed|Execution context was destroyed|Protocol error/i.test(error?.message || '');
    async function stop(code) {
        if (closing) return;
        closing = true;
        await closeClient(client);
        db.close();
        process.exit(code);
    }
    process.on('SIGINT', () => {
        console.log('\nStopping...');
        stop(0);
    });

    client.on('message_create', (msg) => {
        if (!groupIds.includes(groupIdOf(msg))) return;
        enqueue(() => handle(msg));
    });
    client.on('auth_failure', (message) => {
        console.error('Login failed:', message);
        stop(1);
    });
    client.on('disconnected', (reason) => {
        console.error(`WhatsApp disconnected (${reason}). Start the bot again with: npm start`);
        stop(1);
    });
    client.once('ready', async () => {
        console.log(`Bot is running. Watching ${groupIds.length} group(s). Press Ctrl+C to stop.`);
        await enqueue(catchUp);
        await enqueue(() => tracker.retryVoice({ now: true }));
        await enqueue(() => tracker.checkTodoist());
        await enqueue(importTodoist);
        tracker.logOverdue();
        // Messages from the offline time can arrive a little late. Look once more.
        setTimeout(() => enqueue(catchUp), 60000);
        enqueue(saveWaitingVoices);
    });

    // Voice messages that are not read yet and have no saved sound (from before
    // the sound was saved): saved now.
    async function saveWaitingVoices() {
        const rows = db.prepare("SELECT wa_msg_id, full_id FROM voice WHERE status IN ('new', 'waiting')").all();
        for (const v of rows) {
            if (loadVoice(v.wa_msg_id)) continue;
            try {
                keepVoice(v.wa_msg_id, await downloadVoice(client, v.full_id));
            } catch (error) {
                console.error('[Voice] Could not download the voice message:', error.message);
            }
        }
    }

    let ready = false;
    client.once('ready', () => {
        ready = true;
    });

    // After the PC sleeps, WhatsApp often reloads its page and the bot loses it.
    // Then no message arrives and nothing can be sent. Start WhatsApp again and
    // read the messages that were missed.
    let restarting = null;
    function restartWhatsApp(reason) {
        if (restarting || closing) return restarting;
        restarting = (async () => {
            console.log(`WhatsApp page stopped working (${reason}). Starting it again...`);
            ready = false;
            await closeClient(client);
            // Chrome can need a few seconds to let go of the login folder.
            for (let attempt = 1; ; attempt++) {
                try {
                    await startClient(client);
                    break;
                } catch (error) {
                    if (attempt >= 3 || !/already running/i.test(error?.message)) throw error;
                    console.log(`Old browser is still closing. Trying again (${attempt + 1}/3)...`);
                    await closeClient(client);
                    await new Promise((resolve) => setTimeout(resolve, 5000));
                }
            }
            ready = true;
            console.log('WhatsApp is working again.');
            enqueue(catchUp);
        })()
            .catch((error) => {
                console.error('Could not start WhatsApp again:', error?.message || error);
                stop(1);
            })
            .finally(() => {
                restarting = null;
            });
        return restarting;
    }

    // True if the WhatsApp page answers and the library is loaded in it.
    async function pageWorks() {
        let timer;
        const limit = new Promise((resolve) => {
            timer = setTimeout(() => resolve(false), 20000);
        });
        const check = client.pupPage.evaluate(() => Boolean(window.WWebJS)).catch(() => false);
        const result = await Promise.race([check, limit]);
        clearTimeout(timer);
        return result;
    }

    async function checkPage() {
        if (!ready || restarting || closing) return;
        if (await pageWorks()) return;
        // A normal page reload takes a few seconds. Look again before starting again.
        await new Promise((resolve) => setTimeout(resolve, 30000));
        if (ready && !restarting && !closing && !(await pageWorks())) restartWhatsApp('no answer');
    }
    cron.schedule('0 * * * *', async () => {
        // Finds messages that did not arrive live, for example after the PC was asleep.
        if (ready) await enqueue(catchUp);
        await enqueue(() => tracker.checkTodoist());
        await loadAreas();
        tracker.logOverdue();
        removeOldVoices();
    });
    // WhatsApp sometimes does not tell us about a new message (seen with messages
    // from the phone of the same number). So the latest messages are also read
    // every 2 minutes; a message that was already handled is skipped.
    cron.schedule('7,22,37,52 * * * *', () => loadPmt());
    cron.schedule('*/2 * * * *', () => {
        if (ready && !restarting) enqueue(() => catchUp(50));
        // A voice message that waits for Gemini is tried again when its time comes.
        enqueue(() => tracker.retryVoice());
    });

    cron.schedule('*/5 * * * *', () => {
        checkPage().catch((error) => console.error('[Error]', error.message));
        enqueue(() => tracker.sync());
        // Done or deleted in Todoist, and new tasks assigned there.
        enqueue(() => tracker.checkTodoist());
        enqueue(importTodoist);
    });

    // Pending work photo at fixed times, Monday to Saturday (not Sunday).
    if (photo) {
        allowPhotoTo(photo.groupId);
        const pmt = new Set(photo.pmtGroups);
        const senders = [
            // The R7 Report: the PMT work is not in it, it has its own PMT Report.
            createPendingPhoto({
                client, db, groupId: photo.groupId, groupIds, pmtGroups: photo.pmtGroups,
                only: pmt.size > 0 && !pmt.has(photo.groupId) ? (t) => !pmt.has(t.group_id) : null,
                linkPhoto: (messageId, at, tasks) => tracker.linkPhoto(photo.groupId, messageId, at, tasks),
            }),
            // Each PMT group gets a photo of the PMT work only.
            ...photo.pmtGroups.filter((id) => id !== photo.groupId).map((id) => {
                allowPhotoTo(id);
                return createPendingPhoto({
                    client, db, groupId: id, groupIds, pmtGroups: photo.pmtGroups, only: (t) => pmt.has(t.group_id), title: PMT_TITLE,
                    checks: (at) => pmtChecksOn(readPmt(db), addDays(toIsoDate(at), 1)),
                    linkPhoto: (messageId, at, tasks) => tracker.linkPhoto(id, messageId, at, tasks),
                });
            }),
        ];
        const sendPendingPhoto = async () => {
            for (const send of senders) {
                try {
                    await send();
                } catch (error) {
                    console.error('[Photo] Not sent:', error.message);
                }
            }
        };
        for (const time of photo.times) {
            const [h, m] = time.split(':').map(Number);
            cron.schedule(`${m} ${h} * * 1-6`, async () => {
                if (restarting) await restarting;
                if (ready && !(await pageWorks())) await restartWhatsApp('no answer');
                if (!ready) return;
                // After the latest messages are read, so a task done just now is not in the list.
                enqueue(catchUp)
                    .then(() => enqueue(() => tracker.checkTodoist()))
                    .then(() => enqueue(importTodoist))
                    .then(() => enqueue(() => sendPendingPhoto()));
            });
        }
        console.log(`Pending work photo: ${photo.times.join(' and ')} (Monday to Saturday).`);
    }

    console.log('Starting WhatsApp (read-only). This can take up to a minute...');
    try {
        await startClient(client);
    } catch (error) {
        if (closing) return;
        console.error('Could not start WhatsApp:', error?.message || error);
        await stop(1);
    }
}

main().catch((error) => {
    console.error('Error:', error.message);
    process.exitCode = 1;
});
