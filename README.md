# PMI - MTN: WhatsApp Task Tracker

This bot reads task messages (text and voice) from your WhatsApp groups and adds them to Todoist.
It sends only one thing: a photo of the pending work, to one group, at fixed times (see "Pending work photo").
All other sending functions are blocked in `src/read-only.js`.

## What you need

- Node.js 20 or newer
- A phone with WhatsApp
- A Todoist account
- For voice messages: a Google Gemini API key

## Setup (one time)

Open a terminal in this folder.

1. Install the packages:

   ```
   npm install
   ```

2. Make your settings files (skip a file if you already have it):

   ```
   copy .env.example .env
   copy config.example.json config.json
   ```

3. Find your group IDs:

   ```
   npm run groups
   ```

   Scan the QR code: WhatsApp > Settings > Linked devices > Link a device. You scan only once.
   Put the IDs in `.env`, with commas between them:

   ```
   WA_GROUP_IDS=120363012345678901@g.us,120363098765432109@g.us
   ```

4. In Todoist, open Settings > Integrations > Developer and copy the API token. Put it in `.env`:

   ```
   TODOIST_API_TOKEN=your_token
   ```

5. In Todoist, choose the section for the tasks (one for all people, or one for each person). Then find the section IDs:

   ```
   npm run sections
   ```

6. Put each person in `config.json`:

   ```json
   {
     "VT": { "section": "section_id_here", "phone": "919800000000" },
     "RK": "section_id_here"
   }
   ```

   - Many people can use the same section. Each Todoist task gets the person's name as a label.
   - The name is what people type after `@`. Capital or small letters are both fine.
   - Add `spoken` for voice messages: the names people say, for example `"spoken": ["Venkat", "Venkat sir"]`.
   - Add `todoist` with the person's Todoist login (Gmail) or Todoist name, for example `"todoist": "name@gmail.com"`. Tasks assigned to them by hand in Todoist are then added to the bot too, and a task of the bot that is given to them in Todoist moves to them. The target is the IDD at the end of the Todoist task (`IDD:20.12.26`, `21/12/26`), else the due date there, else the next day. If either is changed in Todoist, the app and the photo follow within 5 minutes. A task with priority P1, P2 or P3 in Todoist is shown at the top as "Finish first", in the app and in the photo. If `TODOIST_ASSIGNEE` is empty, new tasks are assigned to them in Todoist (their name and photo show on the task). They must be a member of the Todoist project.
   - Add `emp_code` (PMI employee code) if the person's tasks must go into `data/pmi-tasks.json`.
   - Add `phone` (with country code) if people pick the person from WhatsApp's `@` list. WhatsApp then sends a number, not the name.

7. For voice messages, make a key at https://aistudio.google.com/apikey and put it in `.env`:

   ```
   GEMINI_API_KEY=your_key
   ```

   Turn on billing for this key. The free plan allows only about 20 voice messages a day. Also, on the free plan, Google may use your voice messages to improve its products, and people may listen to them.
   Without a key, the bot reads only text messages.

## Run the bot

```
npm start
```

Keep the terminal open. Press Ctrl+C to stop.

If the bot was off for some time, it reads the missed messages when it starts again (up to the last 300 in each group). It does not import messages from before the first start.

## How to write a task

```
@VT Get AO mam cabin key from JMD sir by 08.12.26
```

| You write | Target date |
| --- | --- |
| `by 08.12.26` or `by 08/12/2026` | that date |
| `by today` | same day |
| `by tomorrow` | next day |
| nothing | next day |

The Todoist title has this order: ID, date, machine, location, main subject, sub subject, for example `54, 28.12.26, STENTER -1, Finishing, 1st & 2nd padder, air regulator problem, IDD:`. The location is the department of the machine (its Todoist section). The main subject is the part before the first comma ("Stenter 1, padder, air leak" gives "padder"); without a comma it is the first machine part named in the text (motor, pump, pipe, belt...), else "General". The machine name is not written two times. Best way to write a task: `machine, part, problem`.

If you tag two people in one message, each person gets a task.

With `DEFAULT_PERSON=Name` in .env, `@name` is not needed. A text that asks for work or tells about a problem ("2T bearing check pannanum", "floor light not working") becomes a task. It goes to the person named in it, else to `DEFAULT_PERSON`. Short talk ("ok sir"), questions, replies and finished work are not tasks. The terminal shows what was ignored.

## Morning work list

A team member writes the work of the day in the group, in one message:

```
1. V3 filter clean
2. AIIMS gasket change
3. Report
```

- Each line becomes one task for the person who sent it. The target is the same day.
- The bot knows the person by the `phone` in `config.json`. If the phone is missing, the terminal shows the number and the list is ignored.
- To complete: reply to the list with `1 done` or `1,3 done`. Only `done` completes the whole list. `1 done` also works without a reply, for the list of the same day.
- If a pending task is written again the next day, it stays the same task, so the time is counted from the first day.
- A leader can give a list too: write `@VT` in the first line and the list below it.

In the evening, the TL opens the marks page (see below) and presses **Send today's pending tasks to the group**. WhatsApp opens with the list, and the TL sends it. The bot does not send it. People can reply to that message with `1 done`.

## Voice messages

Record a normal WhatsApp voice message in Tamil, English or both. Say the name, the work and the date:

> "VT, filter clean pannidu, naalaikulla"

- The bot makes the Todoist task in English, in the same form as a written task: machine, location, main subject (the part, like Padder or Motor), sub subject (the problem and all details). Gemini is asked to write the work as "main subject, sub subject". The spoken words are in the task description, so you can check them.
- If no date is spoken, the target is the next day.
- If no known name is spoken, the bot waits. **Reply to the voice message** with `@VT` (or `@VT by 08.12.26`) and it makes the task. You can also send only `@VT` as the next message, within 5 minutes. The terminal shows the waiting messages every hour.
- With `DEFAULT_PERSON=Name` in .env (a name in config.json), a voice message with no known name does not wait: its task goes to that person.
- One voice message can have many tasks.
- If a place or machine name comes out wrong, add it to `VOICE_WORDS` in `.env` and start the bot again.
- To complete a task, you can also reply to the task message with a voice message like "mudinjiduchu".
- If the bot understood it wrong, delete the task in Todoist and type it as a text message. Deleted tasks are not counted.
- Only recorded voice messages are read, not songs or other audio files.

## How to complete a task

Short codes (small or capital letter):

- **Reply to the task message** (text or voice) with only `s`: the work is started. With only `c`: the work is completed, and the task is closed in Todoist.
- Or send the task ID with the letter, in any watched group: first `01s` (started), then `01c` (completed). `c` without `s` before it does not complete the task: the app shows "C without S" and the next photo lists the ID. Use this for the photo and for messages with more than one task. Write `01c` without other words, because "60c" in a sentence can be a temperature.
- **Two or more people on one task:** each of them sends `01s`, and each of them sends `01c` when the work is done. The first `01c` completes the task. **Everybody who sent both S and C gets the full credit** in the marks (Duration, SOP, Rework, Communication) and in their task list. Somebody who sent S but no C gets no credit for it. The task page shows them all at "Started" and "Completed by". (Tasks completed before this rule: everybody who sent S keeps the credit.)
- The older letter `d` still works in place of `c`.

**Reply to the task message** (quote it) with one of these words:

done, completed, finished, ok done, mudinjiduchu, mudichitten

The bot closes the Todoist task and adds a comment like "Completed in 1 days 3 hrs 20 mins".

- You can also reply to an answer below the task, for example to the `@VT` under a voice message.
- A normal message "done" without quoting does nothing.
- "not done", "done?" and "will be completed tomorrow" do not close the task.
- If the message had two people or many tasks, one "done" closes all of them.
- You can also complete the task in Todoist. The bot sees it within one hour. If you delete a task there, it is not counted.

## Rework (the same problem came back)

When a completed job did not hold, the new task gets the old ID with a number: `35-1` is the first rework of task 35, then `35-2`, and so on.

- Write `35 rework` (or `35 again`, `rework 35`). Add `@name` for another person; without it, the same person gets it.
- Or reply to the old task message with `rework`, `again` or `same problem`.
- The bot also finds it by itself: a new task for the **same machine** and the **same problem** at any time after the old one was completed. It is strict: **more than half** of the words of the problem must be in both, at least 2 ("6T pump leak" and "6T pump leaking again"). One common word is not enough, and only the place is not enough: "padder air hose cut" is not a rework of "padder dancing cylinder air regulator problem". Each time it comes back the number goes up: 35-1, 35-2, 35-3.
- Start and finish it like any task: `35-1s`, then `35-1c`.
- A task that is still pending has no rework. If the same machine and the same problem is said again while the old task is still pending, **no new task is made** (not in the app, not in Todoist). The terminal shows "[Same task] Not made again". Only when the old task is not there, a new task is made.
- Todoist shows "Rework of 35, done by ...". In the app, the task page shows **Rework of** and **Came back**, and the marks page shows the **Rework** count for the person who did the old work, in the week the problem came back. The TL sees it when giving the mark.
- **Credit:** work that did not hold gives **no credit** to the person who did it (they also lose 5 marks in the Rework part). The credit goes to the people who fixed it in the end. The task page shows one line: who did it before (red) and who fixed it (green). On the Tasks page, the **Rework** chip lists the reworks and the tasks whose problem came back; all of them have the **Rework** pill. On the old task, Credit shows the final fixers, for example "PandiyaRajan, Adaikala Raj (fixed in 93-2)".

## SOP and completing in the app

An SOP is the list of steps for one kind of work. When somebody sends `41s`, the app shows the SOP that fits task 41. They do each step, tick it, and press **Complete the task**. The app completes it only when **every step is ticked**. Then it is the same as `41c`: the task is completed, also in Todoist, and the credit goes to the person who pressed it.

- **Write the SOPs:** More, then **SOPs** (for a TL, the MD, the GM and Admins). Give each SOP a name, **keywords** (comma between them) and the steps, one on each line. An SOP fits a task when one of its keywords is in the task text or its machine; the one with the most matching words wins. The SOP without keywords is for all other work. At the first start there are 6 sample SOPs (their names end with "(sample)"): change or delete them.
- **Open it:** the notification, or the task page: **Open the SOP and complete**. The person can choose another SOP at the top. **Save the ticks** keeps the ticks for later. A task without `S` cannot be completed in the app.
- **Notifications on the phone:** each person presses **Turn on notifications** once, on their own phone. The button is on top of the home page until that phone has notifications on (it is also on More). On an iPhone, first put the app on the Home Screen (see "Put the app on my phone") and open it from there. Then, about 20 seconds after they send `S` (also a second person who sends `S` for the same task), the phone shows "41 started: open the SOP". Pressing it opens the SOP. Notifications need the https address (Tailscale Funnel).
- The bot still sends nothing on WhatsApp. The app asks the bot to complete the task on the same computer (port 3101, only 127.0.0.1; change it with `BOT_API_PORT` in `.env`). If the bot is not running, the app says so and nothing changes.
- The key for the notifications is made once in `data/vapid.json`. Keep the `data` folder: with a new key, everybody must press **Turn on notifications** again.

## PMT work

PMT work has its own WhatsApp group. Put its ID in `.env` as `PMT_GROUP_IDS` (run `npm run groups` with the bot stopped to see the ID). Work posted there becomes a task exactly like in the other group: the same team, `s` and `c`, marks and time. Two things are different:

- **Own ID numbers.** Normal tasks are numbered 01 to 5000. PMT tasks are numbered 5001 to 10000 and have an **R** in front: R5001, R5002, ... Send `R5001s` and `R5001c` (`5001s` works too). A rework of R5001 is R5001-1.
- The **PMT mark**:
  - In the app: a purple **PMT** pill with a wrench icon and a purple line on the task.
  - In Todoist: the label **PMT** (give the label a colour in Todoist once).
  - In the pending photo: a purple PMT mark before the work.
  - The PMT group gets its own photo at 07:00 and 19:00 with only the PMT work, titled **P-RT, R7 REPORT**. The main photo, titled **P-VT, R7 REPORT**, has no PMT work. The app page "Pending photo" shows both.
  - The P-RT, R7 REPORT also lists the **PMT checks due tomorrow** (from the Todoist PMT projects), each under the person it is assigned to in Todoist: one line for each machine with the number of checks (for example "PMT check · 2 checks · 6T · Tomorrow"), not every check. Checks without a person are under "Not assigned". They have no number: tick them in Todoist as usual. For our name to show, the person needs their Todoist login in config.json ("todoist"); otherwise their Todoist name is shown.

The Todoist PMT projects (`TODOIST_PMT_PROJECTS` in .env, comma between the IDs) have a header task for each machine (`* 6T`) with repeating checks under it. With them:

- Work from the PMT group goes to the PMT project, in the **section of its machine** ("6T, steam trap leaking" goes to PMT-SOFTFLOW BULK, section SOFTFLOW BULK). It is not put under the header task, because Todoist opens the finished sub-tasks of a repeating task again. Work with no machine goes to the project with COMMON in its name. The location in the title is the section name.
- The app has a **PMT checklist** page (More → PMT checklist): every machine by name only (like "3T - 26") with its overdue count, overdue first. The single checks are not shown. A check ticked in Todoist moves to its next date; a check whose date has passed is overdue. The bot reads the PMT projects every 15 minutes.

## Pending work photo

At 7:00 am and 7:00 pm, Monday to Saturday, the bot sends a photo of the pending work of all groups in `WA_GROUP_IDS` to one group.
The photo shows each person's tasks with a number, and "Overdue" for tasks after their target date. It shows every pending task, also tasks with a later target date.
The message also has the same list as text. Reply to it with the number, for example `1 done`, to complete a task.

Set it in `.env`:

```
PENDING_PHOTO_GROUP=<group ID, also in WA_GROUP_IDS>
PENDING_PHOTO_TIMES=07:00,19:00
```

Leave `PENDING_PHOTO_GROUP` empty to stop the photo. If the PC is off at that time, that photo is not sent later.

## Reminders and report

- Reminders come from Todoist and from the pending work photo.
- Every hour, the bot shows overdue tasks in the terminal.
- To see the report for each person, and the time taken for each completed task:

  ```
  npm run report
  ```

## Performance marks

A small web page for weekly marks. It is separate from the PMI software.

The weekly mark is out of 100, in 7 parts:

| Part | Max | Who |
|---|---|---|
| Duration | 15 | Auto, from the tasks: each completed task gets full marks up to 2 hrs, 3/4 up to 4 hrs, half up to 8 hrs, 1/4 above. No task completed: 0. |
| Punctuality | 15 | **Auto from our HRMS** (the eSSL punch reports): 15, 1 less for each late day, 3 less for each absent day, never below 0. Only days with a report in the HRMS count. The TL ticks "correct" or changes it. Without the HRMS (or without the person's ticket number) the TL gives it. |
| SOP | 15 | Auto: completed tasks with every SOP step ticked in the app, out of all completed tasks. |
| Rework | 15 | Auto: 5 less for each rework of this person's work. |
| Ownership | 15 | The TM gives a mark about themself, the TL sees it and gives the final mark. |
| Team work | 15 | The TM gives a mark about themself, the TL sees it and gives the final mark. |
| Communication | 10 | Auto: completed tasks where the person sent S in the group, out of all completed tasks. Tell the team: send S when the work starts and C when it is done. |

- **Auto parts:** the TM does not give them. The TL ticks **correct** (the auto mark stays) or writes a new mark. Until the TL checks, the auto mark counts.
- **The TL mark is always the final mark.** After the TL gives the marks, the TM cannot change their own.
- The TL, the MD and the Admin see all parts, the TM's own marks and the total. The team member sees the auto parts and their own marks; the TL marks part by part and the reason stay private. Once the TL has given every part, the team member also sees the final total out of 100.
- The TL can give or change the marks this week and last week. Older weeks are closed.
- The weights are in `PARTS` in `src/marks.js`.
- Marks given in the older form (SOP, Ownership and Team work by the TL) count as TL marks. Marks from 1 to 10 are still shown in the history.

Setup:

1. Write each person and their TL in `team.json`. The name of a team member must be the same as in `config.json`. A person without a TL has `{}`.

   ```json
   {
     "VT": { "tl": "PRADEEP" },
     "PRADEEP": {}
   }
   ```

   For Punctuality from the HRMS, add each person's HRMS ticket number: `"VT": { "tl": "PRADEEP", "hrms": "1234" }`, and put the HRMS address in `.env`: `HRMS_URL=http://127.0.0.1:8081` (the HRMS on the same server), and the HRMS sign-in: `HRMS_USER=` and `HRMS_PASSWORD=` (the same as in the HRMS settings.env). The app reads the attendance every 30 minutes and only reads; it changes nothing in the HRMS.

   People who must see everybody, for example the managing director or the general manager, get a role: `"MD": { "role": "MD" }`, `"GM": { "role": "GM" }` or `"PRADEEP": { "role": "Admin" }`. Both see all tasks and all marks. They give no marks and have no tasks of their own here.

2. Make a PIN for everybody at once. The login ID is the name in team.json (capitals do not matter); the password is the 6 number PIN. People who have a PIN already keep it. Give each PIN only to that person.

   ```
   npm run pin -- --all
   ```

   Somebody forgot the PIN, or a new person: `npm run pin -- VT`.

3. Open the page in a second terminal, next to the bot:

   ```
   npm run marks
   ```

   Then open http://localhost:3000 on this computer.

Rules:

- Marks can be given for this week and last week. Older weeks are closed.
- A TM cannot change their mark after the TL gave one.
- The TL sees both marks. The TM sees only their own mark.
- Every change is kept in `data/marks.db`. Make a copy of this file sometimes.

### The PMI - MTN app

The page is made like a phone app. At the bottom are five buttons:

- **Home:** open, overdue, target today and completed tasks, and one line for each person. It updates itself every minute.
- **Tasks:** all tasks, with search and filters. Press a task to see everything about it.
- **Started work:** a task with `01s` gets a blue **Started** label with the time and the person. Home shows **Working now**, and My history shows the work the person started and completed in the last 14 days.
- **Voice messages are live:** if Gemini is busy, the task is made at once ("Voice message from NAME, not read yet") with an ID, in the app and in Todoist, so S and C work at once. When Gemini reads it, the same task gets the words, also in Todoist. If there is no work in it and nobody sent S, the task is removed.
- **Gemini free limit:** each Gemini model can read about 20 voice messages a day. When a model's limit is over, it is not asked again till the time Google gives (about 1:30 PM India time); the next model is used. When every model is over, the voice messages wait (their tasks are already made) and are read when Gemini opens again, with no download and no call in between.
- **S on a voice message makes it work:** when Gemini finds no task in a voice message but somebody replies to it with S, the words of the voice message become a task, started at that time.
- **WhatsApp page** (More > WhatsApp, for the TL, MD and Admin): every group message with what the bot did. Green: a task was made. Blue: S or C was used. Orange: a voice message waits for Gemini. Red: needs a look, for example an S to a message that is not a task. Choose Today, Yesterday or Last 7 days, or only "Need a look". Messages are kept for 60 days.
- **Machines:** first only the departments, each with its number of pending tasks. Press a department to see its machines, or **All** for every department. Every machine is under its department: Dyeing, Finishing, Boiler, Lab, Tank Side, Gas Shed, Lot Section, EB Room, Office, Hostel, MD House, Others. Each department is a simple list, one line for each machine: its name, the overdue tasks and the number of pending tasks (orange: overdue, red: pending work). Only machines with pending work are shown, the one with the most first. Departments with no pending work are not shown. The department is the Todoist section with the same name (SOFTFLOW is Dyeing; a section with another name is under Others). To add a machine, add its header task (`* **NAME**`) in that section.
- **Reports:** **Yesterday** (one day; the arrows go to the day before), a week (Monday to Sunday), a month or a year, with arrows for the week, month or year before: tasks completed, on time and late, for the team, each department and the machines with the most work. Yesterday (and any one day) also has **Who did what**: one card for each person, with one line for each task: **Completed** (S and C time, how long it took, on time or late, who did it with them), **Started** (still working, and for how long so far) and **Given, not started**. Press a name at the top to see only that person. Press **Full details** on a card for that person's page: completed in the last 30 days, on time %, average time, pending now, overdue, rework, done with others, the pending tasks, the work of the last 14 days and the marks. People with nothing that day are named at the end. **Now** (on top): tasks pending and overdue at this moment, and who has the most overdue. **Compare**: every person side by side for that time: given, completed, on time %, late, average time, rework, pending and overdue now, and (for the TL, MD and Admin, on a day or a week) the week's mark; * means the TL has not given every part yet. **Excel** downloads the report (the people, every task completed and every task pending now) as a file Excel opens; **PDF / Print** saves the page as a PDF. Under "Most work on", press a machine to see each task on it in that time (who did it, how long it took) and its pending tasks. A **week or a month** has Who did what too: press a name at the top (or in Team) to see each task of that person in that week or month.
- **More:** the pending photo, marks, the pending list for WhatsApp, and log out.

A TL sees their team. A TM sees only their own tasks.

To put it on the phone as an app, use the https address (see below):

- **iPhone:** open the address in Safari, press Share, then **Add to Home Screen**.
- **Android:** open the address in Chrome, press the three dots, then **Add to Home screen** or **Install app**.

Then open PMI - MTN from the new icon and log in once. The login stays for 30 days. A new PIN (`npm run pin`) logs that person out on every phone. It is not in the App Store or the Play Store. The icons are in `assets/app`. An iPhone shows the app in its own SF font. Other phones get Inter, a free font that looks nearly the same.

To open the page from phones on the office Wi-Fi, put `MARKS_HOST=0.0.0.0` in `.env` and start it again. This address has no encryption (http), so use it only on a Wi-Fi that you trust.

To open the page from any network, use Tailscale Funnel on the server. It gives a safe https address:

```
tailscale funnel --bg --https=10000 3000
```

Use a free port (443, 8443 or 10000), so other apps on the server keep their address. To stop it: `tailscale funnel --https=10000 off`. Never open port 3000 on the router. Everybody with the address sees the login page, but only a name with its PIN gets in. After 5 wrong PINs a name is blocked for 15 minutes.

## Time taken

A completed task counts for the maintenance team member (`team.json`) who finished it on WhatsApp or in Todoist, no matter who it was assigned to. If that person is not in the team, it counts for the team member who started it; else it is shown under "Other person". WhatsApp names are matched with the names in `team.json` ("adaikalaraj. A" is "Adaikala Raj"). If a name is too different, add it to `SENDER_NAMES` in `.env`.

The time runs from the start (`01s`) to the finish (`01c`). Without a start, it runs from the task message. Work done in one go (up to 12 hours) counts in full, **also in the night shift and on Sunday**: S at 10 pm and C at 1 am took 3 hours; S at 10 am and C at 2 pm on a Sunday took 4 hours. A task that took longer than 12 hours waited in between, so then only **office hours** count: 8 am to 8 pm, Monday to Saturday. A task given at 7 pm and done at 9 am the next day took 2 hours. Without `S`, a task that went over 8 pm or 8 am waited too: given at 7:30 pm and done at 7:20 am took 30 minutes (only office hours). So send `S` when the night shift starts the work. Change the hours with `OFFICE_HOURS=08:00-20:00` in `.env`.

## Machines and places

In the Todoist project set in `TODOIST_AREA_PROJECT` (.env), every header task like `* **24.07.26,6T mechine**` or `* **STENTER -1**` is a machine or place. The bot reads this list when it starts and every hour, so a new machine only needs a new header task in Todoist.

With `TODOIST_ASSIGNEE=Full Name` (.env), every new task is assigned in Todoist to that member of the project, so their photo shows on the task.

- In a voice message, say the machine: "RK, 6T machine filter clean pannunga". The task becomes a sub-task under **6T mechine**, with the person's label.
- In a text message, write it: `@VT stenter 1 chain oil`. In text, only names with a number (6T, V3, STENTER -1, SLIT OPEN-2) or with two words (OIL BOILER, SOFT FLOW FLOOR) are found. Words like "dryer" or "cleaning" are found only in voice messages.
- One sender always works in one place: `SENDER_PLACES=junior Process=MTN` (.env, the WhatsApp name = the header task). Their tasks go under **MTN** (LAB) when the task names no machine. A machine in the text still wins.
- No machine said: the task goes to the person's section, as before.

## Good to know

- If Todoist is not reachable, tasks are saved and tried again every 5 minutes.
- If someone edits a WhatsApp message later, the task does not change.
- If Gemini is not reachable, voice messages are saved and tried again for 7 days.
- The computer must stay awake. While it sleeps, the bot does nothing.
- Dates use the time zone of this computer.

## Problems

- **QR code looks broken:** make the terminal window bigger and wait for the next code.
- **No groups, or some are missing:** wait a minute and run `npm run groups` again.
- **"The browser is already running":** the bot or a helper is already open. Close it first. `npm run groups` and `npm start` cannot run together.
- **"Tagged number ... is not in config.json":** add that number as `phone` for the person.
- **You want to log out:** on your phone, go to Linked devices and remove this device. Then delete the `.wwebjs_auth` folder.

## Keep these private

- `.env` has your Todoist token and Gemini key.
- Voice messages from the groups in `.env`, and the names in `config.json`, are sent to Google Gemini. Tell the group about it.
- `.wwebjs_auth` has your WhatsApp login. Anyone who has this folder can read your chats.
- `data/tasks.db` has your task messages.

WhatsApp does not officially support bots like this one. There is a small risk that WhatsApp limits the account. Sending makes the risk a little higher, so the bot sends only two photos a day.

## For developers

- `npm test` runs the tests.
- The database uses `node-sqlite3-wasm`, not `better-sqlite3`, because Windows blocked the native file of `better-sqlite3` on the first computer. The `.db` file format is the same.
