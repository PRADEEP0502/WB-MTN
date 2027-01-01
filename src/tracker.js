'use strict';

const {
    parseTask,
    isCompletion,
    taskNo,
    PMT_FIRST_ID,
    formatDuration,
    taskMs,
    buildTitle,
    toIsoDate,
    toShortDate,
    nextDay,
    readTarget,
    extractDueDate,
    tidy,
    isWorkText,
    peopleInText,
    sameProblem,
} = require('./parse');
const {
    parseList,
    parseDoneNumbers,
    finishedTasks,
    splitStatus,
    normalize,
    parsePendingText,
    parseIdCodes,
    parseReplyCode,
    parseRework,
    isReworkText,
} = require('./list');
const { areaByName, findArea, shortAreaName, areaWords, departmentOf } = require('./areas');

const MINUTE = 60000;
const NAME_AFTER_VOICE = 5 * MINUTE;
const VOICE_MAX_AGE = 7 * 24 * 60 * MINUTE;
const MESSAGE_DAYS = 60; // messages kept for the app's WhatsApp page

// The main logic. It receives plain message objects, so it can be tested
// without WhatsApp: { id, groupId, timestamp, body, sender, quotedId, mentions, voiceId }
// person is the config.json name of the sender, if the sender's number is there.
// readVoice(voiceId, { sentAt, messageId, isReply }) is empty when voice is not set up.
// areas() gives the machines and places from Todoist (see areas.js).
// Only the caption check: pending-photo.js needs nothing from the tracker.
const { isPhotoCaption } = require('./pending-photo');

// assigneeId(person) gives the Todoist user that the task is assigned to, or null.
// memberName(uid) gives the name of a Todoist project member.
function createTracker({ db, todoist, people, readVoice, areas = () => [], senderPlaces = {}, pmtGroups = [], pmtAreas = () => [], pmtHome = () => null, assigneeId = () => null, memberName = () => null, defaultPerson = null, log: print = console.log }) {
    // While a message is handled, the log lines are also kept for it (the app's WhatsApp page).
    let notes = null;
    const log = (...parts) => {
        if (notes) notes.push(parts.join(' '));
        print(...parts);
    };
    const sql = {
        // The first time a message is handled wins: after a restart it is read again.
        addMessage: db.prepare(`INSERT OR IGNORE INTO messages
            (group_id, wa_msg_id, group_name, sent_at, sender, kind, body, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
        oldMessages: db.prepare('DELETE FROM messages WHERE sent_at < ?'),
        addTask: db.prepare(`INSERT OR IGNORE INTO tasks
            (id, wa_msg_id, group_id, assignee, task_text, assigned_at, due_date, assigned_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
        lastId: db.prepare('SELECT COALESCE(MAX(id), ?) AS n FROM tasks WHERE id BETWEEN ? AND ?'),
        // One message can have many tasks. They are saved as "id", "id#1", "id#2".
        byMessage: db.prepare(`SELECT t.*, t.wa_msg_id AS place FROM tasks t
            WHERE t.group_id = ? AND (t.wa_msg_id = ? OR t.wa_msg_id LIKE ? || '#%')
            UNION ALL
            SELECT t.*, a.wa_msg_id AS place FROM aliases a JOIN tasks t ON t.id = a.task_id
            WHERE a.group_id = ? AND (a.wa_msg_id = ? OR a.wa_msg_id LIKE ? || '#%')`),
        pendingOf: db.prepare(`SELECT * FROM tasks
            WHERE group_id = ? AND assignee = ? AND status = 'pending' ORDER BY id`),
        addAlias: db.prepare(`INSERT OR IGNORE INTO aliases (group_id, wa_msg_id, task_id)
            VALUES (?, ?, ?)`),
        addList: db.prepare(`INSERT OR IGNORE INTO lists (group_id, wa_msg_id, person, sent_at)
            VALUES (?, ?, ?, ?)`),
        list: db.prepare('SELECT * FROM lists WHERE group_id = ? AND wa_msg_id = ?'),
        lastList: db.prepare(`SELECT * FROM lists WHERE group_id = ? AND person = ?
            AND sent_at BETWEEN ? AND ? ORDER BY sent_at DESC LIMIT 1`),
        byTodoistId: db.prepare('SELECT id, assignee, status, task_text, due_date, todoist_uid, priority, wa_msg_id FROM tasks WHERE todoist_task_id = ?'),
        setTarget: db.prepare('UPDATE tasks SET due_date = ?, task_text = ? WHERE id = ?'),
        setPriority: db.prepare('UPDATE tasks SET priority = ? WHERE todoist_task_id = ?'),
        setOwner: db.prepare('UPDATE tasks SET assignee = ?, todoist_uid = ? WHERE id = ?'),
        setImported: db.prepare('UPDATE tasks SET todoist_task_id = ?, area = ? WHERE group_id = ? AND wa_msg_id = ?'),
        // Any group: the photo in one group shows the tasks of all groups.
        byId: db.prepare('SELECT * FROM tasks WHERE id = ?'),
        setHelpers: db.prepare('UPDATE tasks SET helpers = ? WHERE id = ?'),
        // More people who sent C after the task was completed (they sent S too).
        setFinishers: db.prepare('UPDATE tasks SET finishers = ? WHERE id = ?'),
        start: db.prepare(`UPDATE tasks SET started_at = ?, started_by = ?
            WHERE id = ? AND status = 'pending' AND started_at IS NULL`),
        // C was sent without S before it: the app and the photo caption show it.
        earlyC: db.prepare('UPDATE tasks SET early_c_by = ? WHERE id = ?'),
        startNotes: db.prepare(`SELECT * FROM tasks WHERE started_at IS NOT NULL
            AND started_noted IS NULL AND todoist_task_id IS NOT NULL ORDER BY id`),
        setStartNoted: db.prepare("UPDATE tasks SET started_noted = '1' WHERE id = ?"),
        complete: db.prepare(`UPDATE tasks SET status = 'completed', completed_at = ?, completed_by = ?, finishers = '[]'
            WHERE id = ? AND status = 'pending'`),
        allPending: db.prepare("SELECT * FROM tasks WHERE status = 'pending' ORDER BY id"),
        openInTodoist: db.prepare(`SELECT * FROM tasks
            WHERE status = 'pending' AND todoist_task_id IS NOT NULL`),
        cancel: db.prepare(`UPDATE tasks SET status = 'cancelled'
            WHERE id = ? AND status = 'pending'`),
        unsynced: db.prepare(`SELECT * FROM tasks WHERE (todoist_task_id IS NULL AND status != 'cancelled')
            OR (status = 'completed' AND todoist_closed = 0) ORDER BY id`),
        setTodoistId: db.prepare('UPDATE tasks SET todoist_task_id = ? WHERE id = ?'),
        // A task made at once for a voice message that Gemini could not read yet
        // (voice_wait). When it is read, its text is changed (todoist_rename '1'),
        // or it is removed if there is no work in it (todoist_rename 'drop').
        markWaitTask: db.prepare(`UPDATE tasks SET voice_wait = '1'
            WHERE group_id = ? AND wa_msg_id = ? AND assignee = ?`),
        waitTaskOf: db.prepare("SELECT * FROM tasks WHERE group_id = ? AND wa_msg_id = ? AND voice_wait = '1'"),
        fillWaitTask: db.prepare(`UPDATE tasks SET task_text = ?, assignee = ?, due_date = ?,
            voice_wait = NULL, todoist_rename = '1' WHERE id = ?`),
        dropWaitTask: db.prepare(`UPDATE tasks SET status = 'cancelled', voice_wait = NULL,
            todoist_rename = 'drop' WHERE id = ?`),
        keepWaitTask: db.prepare('UPDATE tasks SET voice_wait = NULL WHERE id = ?'),
        renames: db.prepare('SELECT * FROM tasks WHERE todoist_rename IS NOT NULL AND todoist_task_id IS NOT NULL ORDER BY id'),
        doneRename: db.prepare('UPDATE tasks SET todoist_rename = NULL WHERE id = ?'),
        setMachine: db.prepare('UPDATE tasks SET machine = ? WHERE group_id = ? AND wa_msg_id = ?'),
        setArea: db.prepare(`UPDATE tasks SET area = ?
            WHERE group_id = ? AND wa_msg_id = ? AND area IS NULL`),
        setCommented: db.prepare('UPDATE tasks SET todoist_commented = 1 WHERE id = ?'),
        setClosed: db.prepare('UPDATE tasks SET todoist_closed = 1 WHERE id = ?'),
        addLink: db.prepare(`INSERT OR IGNORE INTO links (group_id, wa_msg_id, root_id)
            VALUES (?, ?, ?)`),
        link: db.prepare('SELECT root_id FROM links WHERE group_id = ? AND wa_msg_id = ?'),
        addVoice: db.prepare(`INSERT OR IGNORE INTO voice
            (group_id, wa_msg_id, full_id, sent_at, sender, quoted_id) VALUES (?, ?, ?, ?, ?, ?)`),
        voice: db.prepare('SELECT * FROM voice WHERE group_id = ? AND wa_msg_id = ?'),
        lastVoice: db.prepare(`SELECT * FROM voice WHERE group_id = ? AND sender = ?
            AND sent_at BETWEEN ? AND ? ORDER BY sent_at DESC LIMIT 1`),
        newVoice: db.prepare(`SELECT * FROM voice WHERE status = 'new' AND next_try <= ?
            ORDER BY sent_at`),
        waitingVoice: db.prepare("SELECT * FROM voice WHERE status = 'waiting' ORDER BY sent_at"),
        voiceAnswer: db.prepare('UPDATE voice SET answer = ? WHERE group_id = ? AND wa_msg_id = ?'),
        voiceStatus: db.prepare('UPDATE voice SET status = ? WHERE group_id = ? AND wa_msg_id = ?'),
        voiceRetry: db.prepare(`UPDATE voice SET tries = tries + 1, next_try = ?
            WHERE group_id = ? AND wa_msg_id = ?`),
        voiceAssign: db.prepare(`UPDATE voice SET assign_to = ?, assign_due = ?
            WHERE group_id = ? AND wa_msg_id = ? AND assign_to IS NULL`),
        // Voice messages with no task in them that somebody started with "s".
        otherStarted: db.prepare("SELECT * FROM voice WHERE status = 'other' AND start_at IS NOT NULL"),
        voiceStart: db.prepare(`UPDATE voice SET start_at = ?, start_by = ?
            WHERE group_id = ? AND wa_msg_id = ? AND start_at IS NULL`),
        voiceDone: db.prepare(`UPDATE voice SET done_at = ?, done_by = ?
            WHERE group_id = ? AND wa_msg_id = ? AND done_at IS NULL`),
        overdue: db.prepare(`SELECT * FROM tasks WHERE status = 'pending' AND due_date < ?
            ORDER BY due_date, assignee`),
        // Reworks: "35-1" is rework 1 of task 35.
        byRework: db.prepare('SELECT * FROM tasks WHERE rework_of = ? AND rework_no = ?'),
        lastRework: db.prepare('SELECT MAX(rework_no) AS n FROM tasks WHERE rework_of = ?'),
        ofMessage: db.prepare('SELECT * FROM tasks WHERE group_id = ? AND wa_msg_id = ?'),
        setRework: db.prepare(`UPDATE tasks SET rework_of = ?, rework_no = ?, rework_from = ?, rework_checked = '1',
            area = COALESCE(area, ?), machine = COALESCE(machine, ?) WHERE id = ?`),
        reworkUnchecked: db.prepare(`SELECT * FROM tasks WHERE todoist_task_id IS NULL AND rework_checked IS NULL
            AND rework_of IS NULL AND status = 'pending' AND voice_wait IS NULL ORDER BY id`),
        setReworkChecked: db.prepare("UPDATE tasks SET rework_checked = '1' WHERE id = ?"),
        pendingOthers: db.prepare(`SELECT * FROM tasks WHERE status = 'pending' AND id != ? AND wa_msg_id != ?
            AND voice_wait IS NULL ORDER BY id`),
        doneBetween: db.prepare(`SELECT * FROM tasks WHERE status = 'completed' AND completed_at BETWEEN ? AND ?
            ORDER BY completed_at`),
        seen: db.prepare(`INSERT INTO last_seen (group_id, timestamp) VALUES (?, ?)
            ON CONFLICT (group_id) DO UPDATE SET timestamp = MAX(timestamp, excluded.timestamp)`),
    };
    // Task numbers: 1-5000 for the normal groups, 5001-10000 (R5001, ...) for the PMT
    // group. When a range is full, the numbers go on after 10000.
    const PMT_LAST_ID = 2 * PMT_FIRST_ID - 2;
    function nextId(groupId) {
        const [from, to] = pmtGroups.includes(groupId) ? [PMT_FIRST_ID, PMT_LAST_ID] : [1, PMT_FIRST_ID - 1];
        const n = sql.lastId.get(from - 1, from, to).n + 1;
        return n <= to ? n : Math.max(PMT_LAST_ID, sql.lastId.get(0, 0, Number.MAX_SAFE_INTEGER).n) + 1;
    }
    sql.insert = { run: (place, groupId, ...rest) => sql.addTask.run(nextId(groupId), place, groupId, ...rest) };

    // The machine header task it goes under, and its Todoist title.
    const isPmt = (task) => pmtGroups.includes(task.group_id);
    function placeOf(task) {
        // Work from the PMT group: a machine of the PMT projects.
        const pmt = isPmt(task) && pmtAreas().length > 0;
        const list = pmt ? pmtAreas() : areas();
        const fromPlace = senderPlaces[String(task.assigned_by || '').trim().toLowerCase()];
        const area = (task.area && areaByName(task.area, list)) || findArea(task.task_text, list)
            || (fromPlace && areaByName(fromPlace, list)) || null;
        // The machine as said ("S3"), else the short name of the place ("6T").
        const machine = task.machine || (area ? shortAreaName(area.name) : '');
        // The location is the department of the machine (Finishing, Dyeing...).
        const location = !area ? '' : pmt ? area.section : departmentOf(area.section);
        return { area, pmt, title: buildTitle(new Date(task.assigned_at), task.task_text, machine, task, location) };
    }

    // A voice task that was read after it was made: its new text, or removed.
    async function renameTask(task) {
        const id = task.todoist_task_id;
        if (task.todoist_rename === 'drop') {
            try {
                await todoist.deleteTask(id);
            } catch (error) {
                if (error.status !== 404) throw error;
            }
            log(`[Todoist] Removed ${taskNo(task)}: no work in the voice message`);
        } else {
            const { title } = placeOf(task);
            await todoist.updateTask(id, { title, dueDate: task.due_date, responsibleUid: assigneeId(task.assignee) });
            log(`[Todoist] Changed ${taskNo(task)} to the words of the voice message: ${title}`);
        }
        sql.doneRename.run(task.id);
    }

    // The Todoist description: who gave the work, and for a rework whose work did not hold.
    function describe(task, voice) {
        const from = voice?.sender || task.assigned_by;
        const old = task.rework_from && sql.byId.get(task.rework_from);
        const rework = old && `Rework of ${taskNo(old)}${old.completed_by ? `, done by ${old.completed_by}` : ''}`;
        return [from && `From ${from}`, rework].filter(Boolean).join('\n');
    }

    // The machine of a task, to compare two tasks: its Todoist header, else the machine said.
    function machineKey(task) {
        const { area } = placeOf(task);
        return area ? `area:${area.id}` : task.machine ? `said:${String(task.machine).toLowerCase()}` : null;
    }

    // A new task for the same machine and the same problem:
    // - the old task is still pending: it is said again, so no new task is made;
    // - the old task was completed before (at any time): the work did not hold, so
    //   it is a rework of that task.
    function linkReworks() {
        for (const task of sql.reworkUnchecked.all()) {
            sql.setReworkChecked.run(task.id);
            const key = machineKey(task);
            if (!key) continue;
            const { area } = placeOf(task);
            const skip = area ? areaWords(area.name) : String(task.machine || '').toLowerCase().split(/\W+/);
            const open = sql.pendingOthers.all(task.id, task.wa_msg_id)
                .find((t) => machineKey(t) === key && sameProblem(t.task_text, task.task_text, skip));
            if (open) {
                sql.cancel.run(task.id);
                log(`[Same task] Not made again: ${taskNo(open)} for ${open.assignee} is still pending: ${open.task_text}`);
                continue;
            }
            const old = sql.doneBetween.all('', task.assigned_at)
                .filter((t) => t.id !== task.id && machineKey(t) === key && sameProblem(t.task_text, task.task_text, skip))
                .at(-1);
            if (old) makeRework(task, old);
        }
    }

    // Marks a task as the next rework of old ("35-1", "35-2"...).
    function makeRework(task, old) {
        const root = Number(old.rework_of) || old.id;
        const no = (sql.lastRework.get(root)?.n || 0) + 1;
        sql.setRework.run(root, no, old.id, old.area, old.machine, task.id);
        const made = sql.byId.get(task.id);
        log(`[Rework] ${taskNo(made)} for ${made.assignee}: the work of ${taskNo(old)} (done by ${old.completed_by || old.assignee}) did not hold: ${made.task_text}`);
    }

    // "35 rework", or "rework" as a reply to a completed task: the same problem came
    // back. A new task "35-1" is made, for the person tagged, else for the same person.
    function useRework(message, at) {
        const ref = parseRework(message.body);
        let old = null;
        if (ref) {
            old = ref.sub ? sql.byRework.get(ref.no, ref.sub) : sql.byId.get(ref.no);
        } else if (message.quotedId && isReworkText(message.body)) {
            const { target } = resolveReply(message.groupId, message.quotedId);
            const done = (target?.tasks || []).filter((t) => t.status === 'completed');
            if (new Set(done.map((t) => t.item)).size > 1) {
                log(`[Rework] For which task? Send the ID with it, for example ${taskNo(done[0])} rework. Tasks: ${done.map((t) => taskNo(t)).join(', ')}`);
                return true;
            }
            old = done[0] || null;
        }
        if (!old) return false;
        if (old.status !== 'completed') {
            log(`[Rework] ${taskNo(old)} is ${old.status === 'pending' ? 'still open' : old.status}, so it is no rework: ${old.task_text}`);
            return true;
        }
        const parsed = parseTask(message.body, people, message.mentions, at);
        const names = parsed ? parsed.assignees.map((p) => p.name) : people.some((p) => p.name === old.assignee) ? [old.assignee] : [];
        if (names.length === 0) {
            log(`[Rework] ${taskNo(old)}: who does it? Tag the person, for example ${taskNo(old)} rework @name`);
            return true;
        }
        const due = parsed?.hasDate ? parsed.dueDate : nextDay(at);
        for (const name of names) sql.insert.run(message.id, message.groupId, name, old.task_text, at.toISOString(), due, message.sender);
        for (const task of sql.ofMessage.all(message.groupId, message.id)) if (!task.rework_of) makeRework(task, old);
        return true;
    }

    async function syncTask(task) {
        let taskId = task.todoist_task_id;
        if (!taskId) {
            const person = people.find((p) => p.name === task.assignee);
            if (!person) throw new Error(`"${task.assignee}" is no longer in config.json`);
            const voice = sql.voice.get(task.group_id, task.wa_msg_id.split('#')[0]);
            const { area, pmt, title } = placeOf(task);
            const details = {
                title,
                // Who gave the work (text or voice message).
                ...(describe(task, voice) && { description: describe(task, voice) }),
                sectionId: person.section,
                dueDate: task.due_date,
                label: task.assignee,
                // Work from a PMT group has the label PMT too.
                ...(pmtGroups.includes(task.group_id) && { labels: ['PMT'] }),
                ...(assigneeId(task.assignee) && { responsibleUid: assigneeId(task.assignee) }),
            };
            let created;
            // PMT work goes in the PMT project, in the section of its machine. Not
            // under the machine's header: it repeats, and Todoist opens the finished
            // sub-tasks of a repeating task again.
            const home = { ...details, sectionId: undefined, projectId: pmtHome() };
            const place = pmt
                ? (area ? { ...details, sectionId: area.sectionId || undefined, projectId: area.projectId } : home)
                : area ? { ...details, parentId: area.id } : details;
            try {
                created = await todoist.createTask(place);
            } catch (error) {
                // The machine's header task was deleted or moved: use the person's section.
                if (!area || ![400, 404].includes(error.status)) throw error;
                log(`[Todoist] Could not put it under "${area.name}": ${error.message}`);
                created = await todoist.createTask(pmt ? home : details);
            }
            taskId = created.id;
            sql.setTodoistId.run(taskId, task.id);
            // The app's Machines page shows it under the machine found here too.
            if (area && !task.area) sql.setArea.run(area.name, task.group_id, task.wa_msg_id);
            const where = pmt ? ` (PMT${area ? `, ${area.project} / ${area.name}` : ''})` : area && String(created.parent_id) === area.id ? ` (under ${area.name})` : '';
            log(`[Todoist] Added for ${task.assignee}${where}: ${title}`);
        }
        if (task.status !== 'completed') return;

        const duration = formatDuration(taskMs(task));
        try {
            if (!task.todoist_commented) {
                await todoist.addComment(taskId, `Completed in ${duration}`);
                sql.setCommented.run(task.id);
            }
            await todoist.closeTask(taskId);
        } catch (error) {
            // Someone deleted the task in Todoist, so there is nothing to close.
            if (error.status !== 404) throw error;
        }
        sql.setClosed.run(task.id);
        log(`[Todoist] Closed for ${task.assignee}: ${task.task_text} (completed in ${duration})`);
    }

    // Sends everything that Todoist does not have yet. Failed items stay in
    // SQLite and are tried again on the next call.
    async function sync() {
        linkReworks();
        for (const task of sql.renames.all()) {
            try {
                await renameTask(task);
            } catch (error) {
                log(`[Todoist] Failed, will retry: ${task.task_text} - ${error.message}`);
            }
        }
        for (const task of sql.unsynced.all()) {
            try {
                await syncTask(task);
            } catch (error) {
                log(`[Todoist] Failed, will retry: ${task.task_text} - ${error.message}`);
            }
        }
        // "01s": a comment in Todoist says when the work started.
        for (const task of sql.startNotes.all()) {
            try {
                const when = new Date(task.started_at);
                const time = `${toShortDate(toIsoDate(when))} ${when.toTimeString().slice(0, 5)}`;
                await todoist.addComment(task.todoist_task_id, `Started on ${time} by ${task.started_by}`);
                sql.setStartNoted.run(task.id);
            } catch (error) {
                log(`[Todoist] Start comment failed, will retry: ${task.task_text} - ${error.message}`);
            }
        }
    }

    // Tasks made by hand in Todoist (in projectId) and assigned there to a team
    // member. They are saved like WhatsApp tasks, so the photo and the marks page
    // count them. personOf(uid) gives the team name, or null.
    // A task of the bot that somebody gives to another person in Todoist moves to
    // that person here too. New tasks all start with usual.uid in Todoist (see
    // TODOIST_ASSIGNEE), so that one says nothing until the task was moved once.
    function followOwner(task, uid, personOf, usual) {
        if (task.status !== 'pending' || !uid || uid === task.todoist_uid) return;
        const isUsual = uid === usual?.uid;
        const person = personOf(uid) || (isUsual ? usual.person : null);
        if (!person || (isUsual && !task.todoist_uid)) return;
        sql.setOwner.run(person, uid, task.id);
        if (person !== task.assignee) log(`[Todoist] ${taskNo(task)} moved from ${task.assignee} to ${person}: ${task.task_text}`);
    }

    // The target in Todoist: the IDD written in the task, else its due date there.
    const targetOf = (idd, remote) => idd || (/^\d{4}-\d\d-\d\d/.test(remote.due?.date || '') ? remote.due.date.slice(0, 10) : null);

    // usual: { uid, person } of TODOIST_ASSIGNEE, or nothing.
    async function importTodoist({ projectId, groupId, personOf, usual = null }) {
        let remote;
        try {
            remote = await todoist.listTasks(projectId);
        } catch (error) {
            log(`[Todoist] Could not read tasks to import: ${error.message}`);
            return;
        }
        const headers = new Map(areas().map((a) => [a.id, a.name]));
        for (const t of remote) {
            if (t.checked || /^\*\s/.test(t.content)) continue;
            const added = new Date(t.added_at || Date.now());
            // "15.12.26,IR3,IR3 not working, IDD:20.12.26" -> "IR3,IR3 not working" and the date
            const idd = readTarget(String(t.content), added);
            const text = idd.text.replace(/^\s*(?:R?\d{2,6},\s*)?\d{1,2}[.,]\d{1,2}[.,]\d{2,4}[\s,:]+/, '') || t.content;
            const target = targetOf(idd.date, t);
            // Todoist sends 4 for P1 and 1 for P4. P4 is "no priority".
            const priority = t.priority > 1 ? 5 - t.priority : null;
            const known = sql.byTodoistId.get(String(t.id));
            if (known) {
                if (known.todoist_rename) continue; // our new text is not in Todoist yet
                // The text of a WhatsApp task stays as it was written in the group.
                const newText = known.wa_msg_id.startsWith('todoist:') ? text : known.task_text;
                const newDue = target || known.due_date;
                if (known.status === 'pending' && (newDue !== known.due_date || newText !== known.task_text)) {
                    sql.setTarget.run(newDue, newText, known.id);
                    if (newDue !== known.due_date) log(`[Todoist] ${taskNo(known)} target ${known.due_date} -> ${newDue}: ${newText}`);
                }
                if (known.status === 'pending' && (Number(known.priority) || null) !== priority) {
                    sql.setPriority.run(priority, String(t.id));
                    log(`[Todoist] ${taskNo(known)} ${priority ? `is P${priority}, finish first` : 'has no priority now'}: ${newText}`);
                }
                followOwner(known, String(t.responsible_uid || ''), personOf, usual);
                continue;
            }
            const person = personOf(t.responsible_uid);
            if (!person) continue;
            const due = target || nextDay(added);
            const by = memberName(t.assigned_by_uid || t.added_by_uid) || 'Todoist';
            const place = `todoist:${t.id}`;
            sql.insert.run(place, groupId, person, text, added.toISOString(), due, by);
            sql.setImported.run(String(t.id), headers.get(String(t.parent_id)) || null, groupId, place);
            sql.setPriority.run(priority, String(t.id));
            log(`[Todoist] Imported for ${person} (assigned in Todoist by ${by}): ${text}`);
        }
    }

    // "01s" / "01c" in a message, alone or as a reply. True if one was used.
    function useIdCodes(message, at) {
        const find = (c) => (c.sub ? sql.byRework.get(c.no, c.sub) : sql.byId.get(c.no));
        const found = parseIdCodes(message.body).filter(find);
        for (const code of found) startOrFinish(find(code), code.kind, message, at);
        return found.length > 0;
    }

    function startOrFinish(task, kind, message, at) {
        const no = taskNo(task);
        const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
        const helpers = JSON.parse(task.helpers || '[]');
        const sentS = same(message.sender, task.started_by) || helpers.some((h) => same(h, message.sender));
        if (task.status === 'completed' && kind === 'done' && sentS && !same(message.sender, task.completed_by)) {
            // Two people did the work: the second C gives the second person the credit too.
            const finishers = JSON.parse(task.finishers || '[]');
            if (finishers.some((f) => same(f, message.sender))) {
                log(`[ID] ${no} is already completed: ${task.task_text}`);
            } else {
                sql.setFinishers.run(JSON.stringify([...finishers, message.sender]), task.id);
                log(`[ID] ${no} done by ${message.sender} too, with ${task.completed_by}: ${task.task_text}`);
            }
        } else if (task.status !== 'pending') {
            log(`[ID] ${no} is already ${task.status}: ${task.task_text}`);
        } else if (kind === 'done' && !task.started_at) {
            sql.earlyC.run(message.sender, task.id);
            log(`[ID] ${no} is not completed, ${message.sender} sent C without S. First S, then C: ${task.task_text}`);
        } else if (kind === 'done') {
            markDone({ tasks: [task], openVoice: null }, at.toISOString(), message.sender);
            log(`[ID] ${no} done by ${message.sender}: ${task.task_text}`);
        } else if (task.started_at) {
            // Another person sends S too: they do the work together. Each one who
            // also sends C gets the credit.
            if (sentS) {
                log(`[ID] ${no} was already started: ${task.task_text}`);
            } else {
                sql.setHelpers.run(JSON.stringify([...helpers, message.sender]), task.id);
                log(`[ID] ${no}: ${message.sender} works on it too, with ${task.started_by}: ${task.task_text}`);
            }
        } else {
            sql.start.run(at.toISOString(), message.sender, task.id);
            log(`[ID] ${no} started by ${message.sender}: ${task.task_text}`);
        }
    }

// The one open task whose text is in the answered message (or the other way
    // round), for tasks given in Todoist that are also written in the group.
    function taskInText(text) {
        const wanted = normalize(String(text || ''));
        if (wanted.length < 12) return null;
        const found = sql.allPending.all().filter((t) => {
            const own = normalize(t.task_text);
            return own.length >= 12 && (wanted.includes(own) || own.includes(wanted));
        });
        return found.length === 1 ? found[0] : null;
    }

// "s" or "c" to a voice message that is not read yet: kept, and used when its
    // tasks are made (see makeVoiceTasks).
    function keepForVoice(voice, kind, message, at) {
        const fresh = sql.voice.get(voice.group_id, voice.wa_msg_id);
        if (kind === 'start') {
            sql.voiceStart.run(at.toISOString(), message.sender, voice.group_id, voice.wa_msg_id);
            log(`[Reply] "s" from ${message.sender} is kept: the voice message is not read yet. Its task starts at this time when it is read.`);
        } else if (fresh?.start_at) {
            sql.voiceDone.run(at.toISOString(), message.sender, voice.group_id, voice.wa_msg_id);
            log(`[Reply] "c" from ${message.sender} is kept: the task of the voice message is completed when it is read.`);
        } else {
            log(`[Reply] "c" from ${message.sender} to a voice message without "s" before it. First s, then c.`);
        }
    }

    // A reply with only "s" or "c" to a task message. True if it was one.
    function useReplyCode(message, at) {
        const kind = message.quotedId && parseReplyCode(message.body);
        if (!kind) return false;
        const { rootId, target } = resolveReply(message.groupId, message.quotedId);
        if (!target) {
            // "s" to a voice message in which Gemini found no task: it is work.
            const voice = message.quotedId && sql.voice.get(message.groupId, message.quotedId);
            if (kind === 'start' && voice?.status === 'other' && JSON.parse(voice.answer || '{}').transcript) {
                sql.voiceStart.run(at.toISOString(), message.sender, voice.group_id, voice.wa_msg_id);
                log(`[Reply] "s" from ${message.sender} to a voice message with no task found in it: it is made a task`);
                makeVoiceTasks(voice.group_id, voice.wa_msg_id);
                return true;
            }
            const task = taskInText(message.quotedText);
            if (task) {
                log(`[Reply] "${message.body.trim()}" from ${message.sender} answers a message with the text of task ${taskNo(task)}`);
                startOrFinish(task, kind, message, at);
                return true;
            }
            const about = message.quotedText ? ` (it answers: "${message.quotedText.replace(/\s+/g, ' ').slice(0, 80)}")` : '';
            log(`[Reply] "${message.body.trim()}" from ${message.sender} is not a reply to a known task${about}. Send ID + s, for example 07s`);
            return true;
        }
        sql.addLink.run(message.groupId, message.id, rootId);
        // More than one task in that message (a list, the photo): which one is not known.
        if (new Set(target.tasks.map((t) => t.item)).size > 1) {
            const ids = target.tasks.map((t) => taskNo(t)).join(', ');
            log(`[Reply] "${message.body.trim()}" is for which task? Send the ID with it. Tasks: ${ids}`);
            return true;
        }
        for (const task of target.tasks) startOrFinish(task, kind, message, at);
        if (target.tasks.length === 0) keepForVoice(target.openVoice, kind, message, at);
        return true;
    }

    // Finds tasks that someone completed or deleted directly in Todoist.
    async function checkTodoist() {
        for (const task of sql.openInTodoist.all()) {
            let remote;
            try {
                remote = await todoist.getTask(task.todoist_task_id);
            } catch (error) {
                if (error.status !== 404) {
                    log(`[Todoist] Could not check tasks: ${error.message}`);
                    return;
                }
                remote = { is_deleted: true };
            }
            if (remote.is_deleted) {
                sql.cancel.run(task.id);
                log(`[Todoist] Deleted there, not counted any more: ${task.task_text}`);
            } else if (remote.checked) {
                const at = new Date(remote.completed_at || Date.now()).toISOString();
                sql.complete.run(at, memberName(remote.completed_by_uid) || 'Todoist', task.id);
                sql.setClosed.run(task.id);
                log(`[Todoist] Completed there by hand: ${task.task_text}`);
            }
        }
    }

    // item is the number of the task in its message: 1, 2, 3...
    const tasksOf = (groupId, messageId) =>
        sql.byMessage
            .all(groupId, messageId, messageId, groupId, messageId, messageId)
            .map((t) => ({ ...t, item: Number(t.place.split('#')[1] || 0) + 1 }));
    const placeId = (messageId, index) => (index === 0 ? messageId : `${messageId}#${index}`);

    // The task message that was replied to: its tasks, and its voice row if it
    // was a voice message that still needs something. Null if it is no task.
    function findTarget(groupId, quotedId) {
        if (!quotedId) return null;
        const tasks = tasksOf(groupId, quotedId);
        const voice = sql.voice.get(groupId, quotedId);
        const openVoice = ['new', 'waiting'].includes(voice?.status) ? voice : null;
        return tasks.length > 0 || openVoice ? { tasks, openVoice } : null;
    }

    // Finds the task message of a reply. People also reply to an answer below the
    // task, for example to the "@VT" under a voice message. Then direct is false.
    function resolveReply(groupId, quotedId) {
        const target = findTarget(groupId, quotedId);
        if (target || !quotedId) return { rootId: quotedId, target, direct: Boolean(target) };
        const rootId = sql.link.get(groupId, quotedId)?.root_id ?? quotedId;
        return { rootId, target: findTarget(groupId, rootId), direct: false };
    }

    function markDone({ tasks, openVoice }, at, by) {
        for (const task of tasks) sql.complete.run(at, by, task.id);
        if (openVoice) sql.voiceDone.run(at, by, openVoice.group_id, openVoice.wa_msg_id);
    }

    // Somebody said who must do the work of a voice message.
    function assignVoice(voice, names, dueDate) {
        sql.voiceAssign.run(JSON.stringify(names), dueDate, voice.group_id, voice.wa_msg_id);
        if (voice.status !== 'new') makeVoiceTasks(voice.group_id, voice.wa_msg_id);
    }

    // Makes the tasks of an analyzed voice message. Safe to run again.
    function makeVoiceTasks(groupId, messageId) {
        const voice = sql.voice.get(groupId, messageId);
        const { transcript, tasks } = JSON.parse(voice.answer);
        const replyNames = voice.assign_to ? JSON.parse(voice.assign_to) : [];
        // The task made before it was read, if Gemini was busy then.
        const waitTask = sql.waitTaskOf.get(groupId, messageId);
        // The bot found no task, but a person replied with "@name", started it
        // with "s", or its task was already completed (in Todoist), so it is one.
        const used = waitTask && (waitTask.started_at || waitTask.status !== 'pending');
        if (tasks.length === 0 && (replyNames.length > 0 || voice.start_at || used) && transcript) {
            tasks.push({ people: [], text: transcript, dueDate: null });
        }

        let waiting = false;
        tasks.forEach((task, i) => {
            const spoken = task.people.length > 0;
            // No known name: an "@name" reply, else DEFAULT_PERSON (.env), else wait.
            const names = spoken ? task.people : replyNames.length > 0 ? replyNames : defaultPerson ? [defaultPerson] : [];
            const dueDate =
                (!spoken && voice.assign_due) || task.dueDate || nextDay(new Date(voice.sent_at));
            if (names.length === 0) {
                waiting = true;
                const heard = task.heardName ? ` (heard "${task.heardName}")` : '';
                log(`[Voice] Who is this for?${heard} Reply to it with @name: ${task.text}`);
            }
            names.forEach((name, k) => {
                if (i === 0 && k === 0 && waitTask) {
                    sql.fillWaitTask.run(task.text, name, dueDate, waitTask.id);
                    log(`[Voice] ${taskNo(waitTask)} is read now: ${task.text}`);
                } else {
                    sql.insert.run(placeId(messageId, i), groupId, name, task.text, voice.sent_at, dueDate, voice.sender);
                }
            });
            if (task.area) sql.setArea.run(task.area, groupId, placeId(messageId, i));
            if (task.machine) sql.setMachine.run(task.machine, groupId, placeId(messageId, i));
        });
        if (voice.start_at) {
            for (const task of tasksOf(groupId, messageId)) sql.start.run(voice.start_at, voice.start_by, task.id);
        }
        if (voice.done_at) {
            for (const task of tasksOf(groupId, messageId)) {
                sql.complete.run(voice.done_at, voice.done_by, task.id);
            }
        }
        if (tasks.length === 0 && waitTask && used) {
            sql.keepWaitTask.run(waitTask.id); // no words, but people used it: it stays
        } else if (tasks.length === 0 && waitTask) {
            sql.dropWaitTask.run(waitTask.id);
            log(`[Voice] ${taskNo(waitTask)} is removed: no work in the voice message`);
        }
        const status = waiting ? 'waiting' : tasks.length > 0 ? 'done' : 'other';
        sql.voiceStatus.run(status, groupId, messageId);
        if (status === 'other') log(`[Voice] No task in it: "${transcript.slice(0, 80)}"`);
    }

    // Gemini cannot read a voice message now: its task is made at once for
    // DEFAULT_PERSON, so it is seen live and S / C work. Its words come later.
    function makeWaitTask(voice) {
        const { group_id: groupId, wa_msg_id: messageId } = voice;
        if (!defaultPerson || tasksOf(groupId, messageId).length > 0) return;
        if (resolveReply(groupId, voice.quoted_id).target) return; // a reply to a task is no new task
        const text = `Voice message from ${voice.sender}, not read yet`;
        sql.insert.run(messageId, groupId, defaultPerson, text, voice.sent_at, nextDay(new Date(voice.sent_at)), voice.sender);
        sql.markWaitTask.run(groupId, messageId, defaultPerson);
        const task = sql.waitTaskOf.get(groupId, messageId);
        if (task) log(`[Voice] Gemini is busy, so task ${taskNo(task)} is made now. Its words come when Gemini reads it.`);
    }

    async function analyzeVoice(voice) {
        const { group_id: groupId, wa_msg_id: messageId } = voice;
        const sentAt = new Date(voice.sent_at);
        let answer;
        try {
            answer = await readVoice(voice.full_id, {
                sentAt,
                messageId,
                isReply: Boolean(resolveReply(groupId, voice.quoted_id).target),
            });
        } catch (error) {
            if (Date.now() - sentAt > VOICE_MAX_AGE) {
                sql.voiceStatus.run('failed', groupId, messageId);
                const when = sentAt.toLocaleString('en-GB', { hour12: true }).toUpperCase();
                log(`[Voice] Gave up on a message from ${voice.sender}, ${when}: ${error.message}`);
                return;
            }
            // Gemini busy (503) passes in a few minutes: wait 2, 4, 8, at most 10 minutes.
            // Free limit over for every model: wait till Google opens it again.
            // Other errors: wait 5, 10, 20, at most 30 minutes.
            const wait = error.retryAt
                ? Math.max(error.retryAt - Date.now(), MINUTE)
                : (error.status === 503 ? Math.min(2 * 2 ** voice.tries, 10) : Math.min(5 * 2 ** voice.tries, 30)) * MINUTE;
            sql.voiceRetry.run(Date.now() + wait, groupId, messageId);
            log(`[Voice] Failed, will retry: ${error.message}`);
            makeWaitTask(voice);
            return;
        }
        sql.voiceAnswer.run(JSON.stringify(answer), groupId, messageId);

        // Same rule as for text: a reply to a task never makes a new task.
        // A reply to an answer below the task can only complete it.
        const { rootId, target, direct } = resolveReply(groupId, voice.quoted_id);
        if (!target || !(direct || answer.completed)) {
            makeVoiceTasks(groupId, messageId);
            return;
        }
        sql.addLink.run(groupId, messageId, rootId);
        const names = [...new Set(answer.tasks.flatMap((t) => t.people))];
        if (answer.completed) markDone(target, voice.sent_at, voice.sender);
        if (target.openVoice && names.length > 0) {
            const dueDate = answer.tasks.find((t) => t.dueDate)?.dueDate ?? null;
            assignVoice(target.openVoice, names, dueDate);
        } else if (!answer.completed) {
            log(`[Voice] Reply is not a completion, ignored: "${answer.transcript.slice(0, 80)}"`);
        }
        sql.voiceStatus.run('reply', groupId, messageId);
    }

    // Analyzes voice messages that failed before or came when there was no key.
    async function retryVoice({ now = false } = {}) {
        if (!readVoice) return;
        for (const voice of sql.newVoice.all(now ? Number.MAX_SAFE_INTEGER : Date.now())) {
            await analyzeVoice(voice);
        }
        // "s" that was kept for a voice message in which no task was found then.
        for (const voice of sql.otherStarted.all()) {
            if (JSON.parse(voice.answer || '{}').transcript) makeVoiceTasks(voice.group_id, voice.wa_msg_id);
        }
        // Voice messages that waited for a name before DEFAULT_PERSON was set.
        if (defaultPerson) {
            for (const voice of sql.waitingVoice.all()) makeVoiceTasks(voice.group_id, voice.wa_msg_id);
        }
        await sync();
    }

    async function recordVoice(message) {
        const { groupId, id, voiceId, sender, quotedId } = message;
        if (sql.voice.get(groupId, id)) return; // already seen
        const sentAt = new Date(message.timestamp * 1000).toISOString();
        sql.addVoice.run(groupId, id, voiceId, sentAt, sender, quotedId);
        if (readVoice) await analyzeVoice(sql.voice.get(groupId, id));
        else log(`[Voice] Message from ${sender} saved, but GEMINI_API_KEY is empty in .env`);
    }

    // Makes one task for each line of a work list. own = people wrote it for
    // themselves in the morning: the target is the same day, and a line that is
    // still pending from an older list stays the same task.
    function addList(message, at, names, items, { own, dueDate }) {
        sql.addList.run(message.groupId, message.id, own ? names[0] : message.sender, at.toISOString());
        const known = tasksOf(message.groupId, message.id);
        items.forEach((item, i) => {
            const { text, done } = splitStatus(item);
            const due = extractDueDate(text, at);
            const taskText = tidy(due.text);
            if (!/\p{L}/u.test(taskText)) return;
            const id = placeId(message.id, i);
            for (const name of names) {
                if (known.some((t) => t.place === id && t.assignee === name)) continue;
                const same =
                    own &&
                    sql.pendingOf
                        .all(message.groupId, name)
                        .find((t) => normalize(t.task_text) === normalize(taskText));
                if (same) {
                    sql.addAlias.run(message.groupId, id, same.id);
                    if (done) sql.complete.run(at.toISOString(), message.sender, same.id);
                } else if (done) {
                    log(`[List] "${taskText}" is done, but it was not given as a task before`);
                } else {
                    const target = due.hasDate ? due.dueDate : dueDate;
                    sql.insert.run(
                        id, message.groupId, name, taskText, at.toISOString(), target, message.sender,
                    );
                }
            }
        });
    }

    // Our own list of pending tasks came into the group. Remember which number is
    // which task, so people can reply to it with "1 done".
    function linkPendingList(message, at, items) {
        sql.addList.run(message.groupId, message.id, '', at.toISOString());
        for (const { number, name, text } of items) {
            const task = sql.pendingOf.all(message.groupId, name).find((t) => t.task_text === text);
            if (task) sql.addAlias.run(message.groupId, placeId(message.id, number - 1), task.id);
        }
    }

    // Our pending photo: number n in the photo is task tasks[n-1].
    function linkPhoto(groupId, messageId, at, tasks) {
        sql.addList.run(groupId, messageId, '', at.toISOString());
        tasks.forEach((t, i) => sql.addAlias.run(groupId, placeId(messageId, i), t.id));
    }

    function finish(message, at, rootId, target) {
        let { tasks } = target;
        // "done" without a number below the list of everybody means only my own tasks.
        const isEverybody = sql.list.get(message.groupId, rootId)?.person === '';
        if (isEverybody && !parseDoneNumbers(message.body)) {
            tasks = tasks.filter((t) => t.assignee === message.person);
        }
        const finished = finishedTasks(message.body, tasks);
        if (finished.length === 0 && !target.openVoice) {
            log(`[Reply] Which task is done? Reply with the number: "${message.body.slice(0, 80)}"`);
        }
        markDone({ tasks: finished, openVoice: target.openVoice }, at.toISOString(), message.sender);
    }

    // A text without "@name" that asks for work, when DEFAULT_PERSON is set. It is
    // for the people named in it, else for DEFAULT_PERSON.
    function addPlainText(message, at, items) {
        let body = message.body;
        for (const m of message.mentions) body = body.split(`@${m.token}`).join(' ');
        if (!(items || [body]).some(isWorkText)) {
            log(`[Text] Not a task, ignored: "${message.body.slice(0, 80)}"`);
            return;
        }
        const named = peopleInText(body, people).map((p) => p.name);
        const names = named.length > 0 ? named : [defaultPerson];
        const { dueDate, text } = extractDueDate(body, at);
        if (items) {
            addList(message, at, names, items, { own: false, dueDate: nextDay(at) });
            return;
        }
        for (const name of names) {
            sql.insert.run(message.id, message.groupId, name, tidy(text), at.toISOString(), dueDate, message.sender);
        }
    }

    function recordText(message) {
        const at = new Date(message.timestamp * 1000);
        const pendingItems = parsePendingText(message.body);
        if (pendingItems) {
            linkPendingList(message, at, pendingItems);
            return;
        }
        if (isPhotoCaption(message.body)) return; // linked when it was sent
        if (useIdCodes(message, at)) return;
        if (useReplyCode(message, at)) return;
        if (useRework(message, at)) return;
        const { rootId, target, direct } = resolveReply(message.groupId, message.quotedId);
        const numbers = parseDoneNumbers(message.body);
        const done = isCompletion(message.body) || numbers?.length > 0;
        if (target) sql.addLink.run(message.groupId, message.id, rootId);

        // A reply to a task is "done", the missing name for a voice message, or
        // just conversation. It is never a new task. A reply to an answer below the
        // task can only complete it.
        if (target && (direct || done)) {
            if (done) finish(message, at, rootId, target);
            const named = target.openVoice && parseTask(message.body, people, message.mentions, at);
            if (named) {
                const names = named.assignees.map((p) => p.name);
                assignVoice(target.openVoice, names, named.hasDate ? named.dueDate : null);
            } else if (!done) {
                log(`[Reply] Not a completion, ignored: "${message.body.slice(0, 80)}"`);
            }
            return;
        }

        const parsed = parseTask(message.body, people, message.mentions, at);
        const items = parseList(message.body);

        // "1,3 done" without a reply: it belongs to the person's own list of today.
        if (!parsed && !message.quotedId && message.person && numbers?.length > 0) {
            const dayStart = new Date(at.getFullYear(), at.getMonth(), at.getDate());
            const list = sql.lastList.get(
                message.groupId, message.person, dayStart.toISOString(), at.toISOString(),
            );
            if (list) {
                const own = findTarget(message.groupId, list.wa_msg_id);
                if (own) finish(message, at, list.wa_msg_id, own);
                return;
            }
        }
        if (!parsed && items) {
            if (message.person) {
                addList(message, at, [message.person], items, { own: true, dueDate: toIsoDate(at) });
            } else if (defaultPerson && !message.quotedId) {
                addPlainText(message, at, items);
            } else {
                const who = `${message.sender} (phone ${message.senderPhone || 'unknown'})`;
                log(`[List] Ignored a list from ${who}. Add the phone in config.json if it is a work list`);
            }
            return;
        }
        if (!parsed && defaultPerson && !message.quotedId) {
            addPlainText(message, at, null);
            return;
        }
        if (!parsed) {
            for (const m of message.mentions) {
                log(`[Skipped] Tagged number ${m.phone || m.token} is not in config.json`);
            }
            return;
        }
        // Only "@name": it belongs to the voice message that was replied to, or to
        // the one that the same person sent just before.
        const voice =
            !parsed.taskText &&
            (message.quotedId
                ? sql.voice.get(message.groupId, rootId)
                : sql.lastVoice.get(
                      message.groupId,
                      message.sender,
                      new Date(at - NAME_AFTER_VOICE).toISOString(),
                      at.toISOString(),
                  ));
        if (voice) sql.addLink.run(message.groupId, message.id, voice.wa_msg_id);
        if (voice && ['new', 'waiting', 'other'].includes(voice.status)) {
            const names = parsed.assignees.map((p) => p.name);
            assignVoice(voice, names, parsed.hasDate ? parsed.dueDate : null);
            return;
        }
        if (!parsed.taskText) {
            log('[Skipped] A person is tagged but there is no task text');
            return;
        }
        if (items?.length >= 2) {
            const names = parsed.assignees.map((p) => p.name);
            // A date above the list is for all lines. A date in a line is only for that line.
            const header = message.body.split(/\n\s*(?:\d|[-*•])/)[0];
            const { dueDate } = extractDueDate(header, at);
            addList(message, at, names, items, { own: false, dueDate });
            return;
        }
        for (const person of parsed.assignees) {
            sql.insert.run(
                message.id,
                message.groupId,
                person.name,
                parsed.taskText,
                at.toISOString(),
                parsed.dueDate,
                message.sender,
            );
        }
    }

    function saveMessage(message, lines) {
        const at = new Date(message.timestamp * 1000);
        sql.addMessage.run(
            message.groupId, message.id, message.groupName || null, at.toISOString(), message.sender,
            message.voiceId ? 'voice' : 'text', String(message.body || '').slice(0, 2000), JSON.stringify(lines),
        );
        sql.oldMessages.run(new Date(at - MESSAGE_DAYS * 24 * 60 * MINUTE).toISOString());
    }

    async function handle(message) {
        notes = [];
        try {
            if (message.voiceId) await recordVoice(message);
            else recordText(message);
        } finally {
            const lines = notes;
            notes = null;
            saveMessage(message, lines);
        }
        sql.seen.run(message.groupId, message.timestamp);
        await sync();
    }

    function logOverdue(now = new Date()) {
        const tasks = sql.overdue.all(toIsoDate(now));
        log(`[${now.toLocaleString('en-GB', { hour12: true }).toUpperCase()}] Overdue tasks: ${tasks.length}`);
        for (const t of tasks) {
            log(`   ${t.assignee}: ${t.task_text} (target ${toShortDate(t.due_date)})`);
        }
        const waiting = sql.waitingVoice.all();
        if (waiting.length > 0) log(`Voice messages that need an @name reply: ${waiting.length}`);
        for (const v of waiting) {
            const words = JSON.parse(v.answer).transcript.slice(0, 80);
            log(`   ${v.sender}, ${new Date(v.sent_at).toLocaleString('en-GB', { hour12: true }).toUpperCase()}: ${words}`);
        }
    }

    // Completed in the app, after every SOP step was ticked. Like C on WhatsApp.
    async function completeFromApp(id, by, at = new Date()) {
        const task = sql.byId.get(Number(id));
        if (!task) return { error: 'Task not found.' };
        const no = taskNo(task);
        if (task.status !== 'pending') return { error: `${no} is already ${task.status}.` };
        if (!task.started_at) return { error: `First send ${no}s in the WhatsApp group.` };
        markDone({ tasks: [task], openVoice: null }, at.toISOString(), by);
        log(`[App] ${no} done by ${by} in the app (SOP ticked): ${task.task_text}`);
        await sync();
        return { ok: true, no };
    }

    return { handle, sync, retryVoice, checkTodoist, importTodoist, logOverdue, linkPhoto, completeFromApp };
}

module.exports = { createTracker };
