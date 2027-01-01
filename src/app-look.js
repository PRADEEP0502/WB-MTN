'use strict';

// How the PMI - MTN app looks: the styles, the small icons, the app icons and
// the manifest (it lets a phone add the app to the home screen, full screen).

const fs = require('fs');
const path = require('path');
const { CHART_STYLE } = require('./charts');
const { PHOTO_STYLE } = require('./pending-photo');

const APP_NAME = 'PMI - MTN';
const BACKGROUND = '#0b0b0d';
const ICON_DIR = path.join(__dirname, '..', 'assets', 'app');

const STYLE = `
/* An iPhone has its own SF font. Apple does not allow it on other phones, so they
   get Inter (free licence), which looks nearly the same. */
@font-face { font-family: "Inter App"; src: url(/app/inter.woff2) format("woff2"); font-weight: 100 900; font-display: swap; }
:root { color-scheme: dark; --bg: ${BACKGROUND}; --card: #17171a; --card2: #212126; --text: #f4f4f6; --soft: #9b9ba6; --line: #2a2a30;
  --main: #dc1a22; --red-text: #ff5b5f; --warn: #ffb04a; --good: #3ddc97; --radius: 18px;
  --top: env(safe-area-inset-top, 0px); --bottom: env(safe-area-inset-bottom, 0px); }
* { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
html { background: var(--bg); -webkit-text-size-adjust: 100%; text-size-adjust: 100%; overscroll-behavior-y: none; scroll-padding-top: 80px; }
body { margin: 0; background: radial-gradient(120% 420px at 50% -120px, rgba(220, 26, 34, .3), transparent) no-repeat, var(--bg); color: var(--text); font: 16px/1.45 -apple-system, BlinkMacSystemFont, "Inter App", Roboto, "Segoe UI", sans-serif; -webkit-font-smoothing: antialiased; }
a { color: var(--red-text); text-decoration: none; } p { margin: 0 0 12px; } svg { flex: none; }
.soft { color: var(--soft); } .bad { color: var(--warn); } .small { font-size: .84rem; }
/* Only headings are in capitals. */
h1, h2, .bar b { text-transform: uppercase; } #card h1 { text-transform: none; }
h1 { font-size: 1.85rem; font-weight: 800; margin: 0; letter-spacing: -.015em; line-height: 1.15; overflow-wrap: anywhere; }
h2 { font-size: .95rem; font-weight: 750; margin: 0; letter-spacing: .045em; }
:focus-visible { outline: 2px solid var(--red-text); outline-offset: 2px; }
.bar, .menu, .chips, .row, button, summary { -webkit-user-select: none; user-select: none; touch-action: manipulation; }

/* Going from page to page is a soft change, not a white flash. The bars stay. */
@view-transition { navigation: auto; }
::view-transition-old(root), ::view-transition-new(root) { animation-duration: .18s; }
.bar { view-transition-name: bar; } .menu { view-transition-name: menu; }
@media (prefers-reduced-motion: reduce) { @view-transition { navigation: none; } }

/* Computer: menu on the left. */
.app { display: grid; grid-template-columns: 236px minmax(0, 1fr); min-height: 100vh; }
.side { background: #101013; border-right: 1px solid var(--line); padding: 20px 12px; display: flex; flex-direction: column; gap: 14px; position: sticky; top: 0; height: 100vh; }
.brand { display: flex; align-items: center; gap: 11px; font-weight: 700; font-size: 1.12rem; letter-spacing: .01em; color: var(--text); white-space: nowrap; }
.brand img { width: 34px; height: 34px; border-radius: 9px; display: block; }
.side .brand { padding: 0 8px 6px; }
.menu { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 3px; }
.menu a { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-radius: 12px; color: #c9c9d1; font-size: .95rem; }
.menu a:hover { background: var(--card); } .menu a[aria-current] { background: var(--main); color: #fff; }
.menu svg { width: 20px; height: 20px; } .menu .phone { display: none; }
.me .avatar { width: 32px; height: 32px; font-size: .74rem; }
.me { margin-top: auto; display: flex; align-items: center; gap: 8px; padding: 10px; border-radius: 14px; background: var(--card); }
.me div { flex: 1; min-width: 0; font-size: .9rem; line-height: 1.25; overflow-wrap: anywhere; } .me small { display: block; color: var(--soft); font-size: .78rem; }
.me button { background: none; color: var(--red-text); padding: 4px; min-height: 0; font-size: .8rem; white-space: nowrap; }
.bar { display: none; }
main { padding: 30px 32px 48px; max-width: 1120px; }
.up { display: inline-flex; align-items: center; gap: 2px; margin: 0 0 8px -6px; } .up svg, .bar .back svg { width: 24px; height: 24px; }

.head { margin: 0 0 16px; } .head p { margin: 5px 0 0; }
.title { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin: 24px 2px 10px; } .title a { font-size: .92rem; padding: 4px 0; }
.card, .task, .tile, .list, .machine, dl.info, .filters { background: linear-gradient(180deg, #1d1d21, #161619); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .055); }
.card { border-radius: var(--radius); padding: 18px; margin: 0 0 12px; }
.card > h2 { margin-bottom: 12px; } .foot { margin: 16px 2px 0; }
.avatar { width: 40px; height: 40px; border-radius: 50%; background: #3a1418; color: #ff9a9c; display: grid; place-items: center; font-weight: 650; font-size: .88rem; flex: none; letter-spacing: .02em; }
.avatar.big { width: 58px; height: 58px; font-size: 1.2rem; } .avatar.mini { width: 24px; height: 24px; font-size: .6rem; }

/* Home. */
.hero { display: block; color: #fff; border-radius: 24px; padding: 20px 20px 18px; margin: 0 0 12px; position: relative; overflow: hidden;
  background: radial-gradient(circle at 100% 0, #f0373d 0, transparent 55%), linear-gradient(140deg, #b90f17, #5a0409); }
.hero b { display: block; font-size: 3.5rem; line-height: 1; font-weight: 750; letter-spacing: -.03em; font-variant-numeric: tabular-nums; margin: 2px 0 14px; }
.hero-in { display: flex; justify-content: space-between; align-items: center; margin: 0 0 14px; } .hero-in b { margin: 4px 0 0; } .hero small svg { width: 18px; height: 18px; }
.ring { position: relative; width: 104px; height: 104px; flex: none; display: grid; place-items: center; }
.ring svg { position: absolute; inset: 0; width: 100%; height: 100%; fill: none; stroke: rgba(255, 255, 255, .16); stroke-width: 9; } .ring .part { stroke: #fff; stroke-linecap: round; }
.ring span { position: relative; text-align: center; font-size: .74rem; line-height: 1.3; } .ring b { display: block; margin: 0; font-size: 1.4rem; line-height: 1.1; font-weight: 750; letter-spacing: -.02em; }
.hero small { display: flex; justify-content: space-between; align-items: center; font-size: .86rem; border-top: 1px solid rgba(255, 255, 255, .22); padding-top: 11px; }
.tiles { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; }
.tile { display: block; color: var(--soft); border-radius: var(--radius); padding: 15px 16px; font-size: .87rem; }
.tile b { display: block; font-size: 1.85rem; line-height: 1.15; font-weight: 700; color: var(--text); font-variant-numeric: tabular-nums; }
.tile.alert b { color: var(--warn); } .tile.ok b { color: var(--good); }
.tiles.three { grid-template-columns: repeat(3, 1fr); margin-top: 4px; }
.msgs { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.msg { position: relative; padding: 13px 15px 13px 18px; border-radius: 15px; background: linear-gradient(180deg, #1d1d21, #161619); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .055); overflow-wrap: anywhere; }
.msg::before { content: ""; position: absolute; left: 0; top: 13px; bottom: 13px; width: 3px; border-radius: 0 3px 3px 0; background: #55555e; }
.msg.k-made::before { background: var(--good); } .msg.k-action::before { background: #2f6fdb; } .msg.k-wait::before { background: var(--warn); } .msg.k-bad::before { background: var(--red-text); }
.msg .from { display: flex; justify-content: space-between; gap: 10px; font-size: .9rem; } .msg .from span { color: var(--soft); font-size: .8rem; text-align: right; }
.msg .said { margin: 5px 0 8px; color: #d9d9df; font-size: .92rem; white-space: pre-line; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
.msg .tag { display: inline-block; padding: 1px 7px; border-radius: 6px; background: var(--card2); color: var(--soft); font-size: .74rem; font-weight: 600; }
.msg .did { display: flex; gap: 8px; margin: 0; font-size: .85rem; color: var(--soft); } .msg .did i { flex: none; width: 8px; height: 8px; margin-top: 6px; border-radius: 50%; background: #55555e; }
.msg .did .pill { margin: 2px 0 0 2px; }
.msg.k-made .did i { background: var(--good); } .msg.k-action .did i { background: #2f6fdb; } .msg.k-wait .did i { background: var(--warn); } .msg.k-bad .did i { background: var(--red-text); }
.msg.k-bad .did span { color: var(--red-text); } .msg.k-wait .did span { color: var(--warn); }
.sign.whatsapp { background: #17845a; }

/* Machines: a plain list under each department. */
.mlist .mrow { min-height: 52px; padding: 10px 16px; gap: 12px; }
.mrow .mname { flex: 1; min-width: 0; font-weight: 600; overflow-wrap: anywhere; }
.mrow .count { align-self: center; margin: 0; line-height: 1.35; flex: none; min-width: 34px; padding: 3px 10px; border-radius: 99px; background: var(--card2); text-align: center; font-size: 1rem; font-weight: 750; font-variant-numeric: tabular-nums; }
.mrow.busy .count { background: var(--main); color: #fff; } .mrow.late .count { background: var(--warn); color: #1a1205; }
.mrow.free { opacity: .7; } .mrow.free .count { color: var(--soft); }
.dot { display: inline-block; flex: none; width: 9px; height: 9px; border-radius: 50%; background: #3a3a42; }
.mrow.busy .dot, .dot.busy { background: var(--main); } .mrow.late .dot, .dot.late { background: var(--warn); }
.mkey { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 16px; margin: 2px 0 14px; } .mkey > span { white-space: nowrap; }
.mfree { margin: -4px 0 12px; } .mfree > summary { padding: 0 4px; }
/* Machines under their department: one row that scrolls left and right. */
.machines { display: flex; gap: 10px; overflow-x: auto; overscroll-behavior-x: contain; scroll-snap-type: x proximity; scrollbar-width: thin; scrollbar-color: #3a3a42 transparent; padding-bottom: 6px; }
.machines .machine { flex: 0 0 158px; scroll-snap-align: start; }
.machine.free { opacity: .62; } .machine.free::before { background: #3a3a42; }
.machine .name { flex: 1; } .rank { display: inline-block; min-width: 22px; margin-right: 7px; padding: 1px 6px; border-radius: 99px; background: var(--main); color: #fff; font-size: .78rem; font-style: normal; font-weight: 700; text-align: center; }
.empty { margin: 0; padding: 12px 15px; border-radius: 13px; background: #141417; color: var(--soft); font-size: .9rem; }
.machine { display: flex; flex-direction: column; border-radius: var(--radius); padding: 13px 15px; color: var(--text); font-size: .84rem; position: relative; overflow: hidden; }
.machine .name { font-weight: 600; font-size: .98rem; overflow-wrap: anywhere; } .machine b { font-size: 1.9rem; line-height: 1.15; font-weight: 750; margin-top: 8px; font-variant-numeric: tabular-nums; }
.machine::before { content: ""; position: absolute; left: 0; top: 14px; bottom: 14px; width: 3px; border-radius: 0 3px 3px 0; background: var(--main); } .machine.late::before { background: var(--warn); }


/* Reports. */
.sum-top { display: flex; align-items: center; gap: 22px; } .sum .ring { width: 116px; height: 116px; } .sum .ring .part { stroke: var(--good); } .sum .ring span { color: var(--soft); } .sum .ring b { color: var(--text); }
.huge { display: block; font-size: 3rem; line-height: 1.05; font-weight: 780; letter-spacing: -.03em; font-variant-numeric: tabular-nums; }
.two { display: flex; justify-content: space-between; gap: 12px; } .two b { font-variant-numeric: tabular-nums; } .row .split { margin: 7px 0 6px; }

/* Task cards. */
.tasks { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 330px), 1fr)); gap: 10px; }
.task { display: flex; flex-direction: column; gap: 9px; color: var(--text); border-radius: var(--radius); padding: 14px 16px; content-visibility: auto; contain-intrinsic-size: auto 130px; }
.task .t1, .task .t3 { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: .82rem; color: var(--soft); }
.task .t1 > :first-child, .task .who { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.task .t2 { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.task .t3 { margin-top: auto; } .task .who { display: flex; align-items: center; gap: 8px; } .task .t3 > :last-child { flex: none; }
.pill { display: inline-block; flex: none; padding: 3px 10px; border-radius: 99px; font-size: .77rem; font-weight: 600; white-space: nowrap; background: var(--card2); color: #c9c9d1; }
.pills { display: flex; flex: none; gap: 6px; }
.pill.started { color: #fff; background: #2f6fdb; }
.sign.started { background: #2f6fdb; } .sign.completed { background: #17845a; }
.work .what { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; } .work small b { color: var(--text); font-weight: 600; }
.pill.first { color: #fff; background: #d0281f; }
.pill.overdue, .pill.done-late { color: var(--warn); background: rgba(255, 176, 74, .14); }
.pill.done { color: var(--good); background: rgba(61, 220, 151, .13); }
.pill.rework { color: #fff; background: #c2410c; }
.pill.pmt { color: #fff; background: #6d28d9; display: inline-flex; align-items: center; gap: 4px; }
.pill.pmt svg { width: 13px; height: 13px; }
.task.pmt, .card.pmt { box-shadow: inset 4px 0 0 #8b5cf6; }
.note-bad { display: grid; gap: 4px; border-left: 4px solid var(--warn); }
.note-bad b { color: var(--warn); } .note-bad span { color: var(--soft); font-size: .9rem; }
.rework-line b.before { color: var(--red-text); }
.rework-line b.now { color: var(--text, #fff); }
.rework-line b.done, .credit-names a { color: var(--good); }
.none { text-align: center; color: var(--soft); padding: 26px 18px; } .none svg { display: block; width: 34px; height: 34px; margin: 0 auto 8px; color: var(--good); }

/* Lists with one line for each thing, as in the phone's own settings. */
.list { list-style: none; margin: 0 0 12px; padding: 0; border-radius: var(--radius); overflow: hidden; }
.list > li + li { border-top: 1px solid var(--line); }
.row { display: flex; align-items: center; gap: 13px; padding: 12px 16px; min-height: 58px; width: 100%; color: var(--text); }
.row > div { flex: 1; min-width: 0; overflow-wrap: anywhere; } .row small { display: block; color: var(--soft); font-size: .83rem; margin-top: 1px; }
.row > svg:last-child { width: 18px; height: 18px; color: #62626d; margin-right: -4px; }
.sign { width: 34px; height: 34px; border-radius: 10px; background: var(--main); color: #fff; display: grid; place-items: center; flex: none; } .sign svg { width: 19px; height: 19px; }
/* More: every line has its own colour, as in the settings of a phone. */
.sign.photo { background: #2f6fdb; } .sign.marks { background: #b97400; } .sign.history { background: #7a54d6; } .sign.phone { background: #17845a; }
.badge { min-width: 26px; height: 26px; padding: 0 8px; border-radius: 13px; background: var(--main); color: #fff; font-size: .85rem; font-weight: 700; display: grid; place-items: center; font-variant-numeric: tabular-nums; }
.who-am-i { display: flex; align-items: center; gap: 15px; font-size: .9rem; } .who-am-i strong { display: block; font-size: 1.3rem; line-height: 1.2; overflow-wrap: anywhere; } .profile .avatar { background: rgba(255, 255, 255, .18); color: #fff; }
.profile ul { list-style: none; margin: 18px 0 0; padding: 14px 0 0; border-top: 1px solid rgba(255, 255, 255, .22); display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; font-size: .8rem; line-height: 1.3; } .profile:active { transform: none; opacity: 1; }
.profile li b { font-size: 1.6rem; margin: 0 0 2px; line-height: 1.1; }
.inside { padding: 2px 16px 16px; } h3 { font-size: .95rem; font-weight: 650; margin: 12px 0 4px; }
.sign-off { display: grid; justify-items: center; gap: 2px; margin: 30px 0 8px; color: var(--soft); font-size: .82rem; } .sign-off img { border-radius: 11px; margin-bottom: 6px; } .sign-off b { color: var(--text); font-size: .95rem; }
/* The app is already on the phone, so the help is not needed. */
@media (display-mode: standalone) { .install { display: none; } }

/* Marks. */
.person { margin-bottom: 10px; } .person > summary::after { margin-left: 4px; }
.two-marks { display: flex; gap: 6px; flex: none; } .mini-mark { width: 38px; padding: 4px 0 5px; border-radius: 11px; background: rgba(61, 220, 151, .13); color: var(--good); font-weight: 700; text-align: center; line-height: 1.15; } .mini-mark small { display: block; margin: 0; font-size: .64rem; font-weight: 600; color: inherit; opacity: .8; } .mini-mark.empty { background: var(--card2); color: var(--soft); }
.given { display: flex; align-items: center; gap: 13px; margin: 14px 0 0; } .given > div { min-width: 0; overflow-wrap: anywhere; } .given small { display: block; color: var(--soft); font-size: .85rem; }
.score { width: 46px; height: 46px; border-radius: 14px; display: grid; place-items: center; flex: none; font-size: 1.3rem; font-weight: 750; background: rgba(61, 220, 151, .13); color: var(--good); } .score.empty { background: var(--card2); color: var(--soft); }
fieldset { border: 0; margin: 0; padding: 0; min-width: 0; } legend { padding: 0; margin: 0 0 10px; font-weight: 600; }
.numbers { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; max-width: 420px; } .numbers label { position: relative; }
.numbers input { position: absolute; inset: 0; width: 100%; height: 100%; min-height: 0; margin: 0; opacity: 0; cursor: pointer; }
.numbers span { display: grid; place-items: center; height: 48px; border-radius: 13px; background: var(--card2); color: var(--text); font-size: 1.08rem; font-weight: 650; } .numbers input:checked + span { background: var(--main); color: #fff; } .numbers input:focus-visible + span { outline: 2px solid var(--red-text); outline-offset: 2px; }
.older { display: flex; align-items: center; justify-content: space-between; margin-top: 16px; padding-top: 13px; border-top: 1px solid var(--line); min-height: 44px; } .older svg { width: 18px; height: 18px; }
.note { display: flex; align-items: center; gap: 10px; padding: 12px 16px; border-radius: 14px; background: rgba(61, 220, 151, .13); color: var(--good); font-weight: 600; } .note.wrong { background: rgba(255, 176, 74, .14); color: var(--warn); }
.inner { margin-top: 8px; } .say { margin: 4px 0 6px; font-size: 1.12rem; letter-spacing: 0; text-transform: none; line-height: 1.25; }
.rings { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; } .sum.rings .ring { width: 88px; height: 88px; } .rings > div { flex: 1; min-width: 90px; } .rings > div b { display: block; }
.week-name { font-weight: 650; } .week-name small { display: block; font-weight: 400; color: var(--soft); font-size: .85rem; }

/* Pending tasks and the photo. */
.count { display: flex; align-items: center; gap: 14px; margin: 0 0 16px; font-size: 1.1rem; font-weight: 600; } .count small { display: block; font-weight: 400; color: var(--soft); font-size: .88rem; }
.button.share { display: flex; align-items: center; justify-content: center; gap: 10px; background: #178a4c; } .share svg { width: 21px; height: 21px; }
.photo-next { display: flex; align-items: center; gap: 15px; } .photo-next strong { display: block; font-size: 1.3rem; line-height: 1.3; } .photo-next .sign { width: 46px; height: 46px; border-radius: 14px; } .photo-next .sign svg { width: 25px; height: 25px; }
.row.out svg:first-child { width: 21px; height: 21px; color: inherit; margin: 0; }
button.row { background: none; border-radius: 0; text-align: left; font-weight: 400; } .row.out { color: var(--red-text); justify-content: center; gap: 9px; font-weight: 600; text-align: center; }
.split { display: flex; height: 6px; border-radius: 3px; overflow: hidden; background: var(--card2); margin-top: 8px; gap: 2px; }
.split i { display: block; height: 100%; } .split .ok { background: #199e70; } .split .late { background: #d95926; }
dl.info { margin: 0 0 12px; border-radius: var(--radius); padding: 0 16px; }
dl.info div { display: flex; justify-content: space-between; gap: 20px; padding: 13px 0; } dl.info div + div { border-top: 1px solid var(--line); }
dl.info dt { color: var(--soft); flex: none; } dl.info dd { margin: 0; text-align: right; overflow-wrap: anywhere; }
.task-text { font-size: 1.2rem; line-height: 1.45; margin: 12px 0 0; overflow-wrap: anywhere; }
ol.steps { margin: 0; padding: 0 18px 14px 36px; color: var(--soft); } ol.steps li { padding: 3px 0; } ol.steps b { color: var(--text); font-weight: 600; }

/* Forms and buttons. */
label { display: block; font-size: .86rem; color: var(--soft); }
/* 16px: a smaller size makes an iPhone zoom in when a field is pressed. */
input, select, textarea { font: inherit; font-size: 16px; width: 100%; padding: 11px 14px; border-radius: 13px; border: 1px solid transparent; background: var(--card2); color: var(--text); min-height: 48px; margin-top: 5px; }
input:focus, select:focus, textarea:focus { border-color: var(--main); outline: none; }
textarea { min-height: 320px; }
button, .button { font: inherit; font-weight: 600; background: var(--main); color: #fff; border: 0; border-radius: 13px; padding: 12px 22px; min-height: 48px; cursor: pointer; }
.button { display: block; text-align: center; }
.score-card { margin: 12px 0 0; }
.score-total { display: flex; align-items: baseline; gap: 6px; } .score-total > b { font-size: 2.2rem; font-weight: 800; color: var(--good); font-variant-numeric: tabular-nums; }
.score-total span { color: var(--soft); } .score-total small { display: block; font-size: .78rem; color: var(--warn); }
.parts { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 9px; }
.parts li { display: grid; grid-template-columns: 9.4rem 1fr 3.4rem; align-items: center; gap: 4px 10px; }
.parts .pname { font-size: .86rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } .parts .pname i { display: inline-block; font-style: normal; font-size: .66rem; color: var(--soft); background: var(--card2); border-radius: 99px; padding: 1px 6px; margin-left: 5px; }
.parts .pbar { height: 7px; border-radius: 99px; background: var(--card2); overflow: hidden; } .parts .pbar i { display: block; height: 100%; background: var(--good); border-radius: 99px; }
.parts b { text-align: right; font-variant-numeric: tabular-nums; } .parts b small { color: var(--soft); font-weight: 400; font-size: .72rem; }
.parts .pwhy { grid-column: 1 / -1; color: var(--soft); font-size: .74rem; margin-top: -4px; }
.checks { margin: 0; padding: 4px 16px 12px; } .checks li { display: grid; gap: 2px; padding: 9px 0; border-top: 1px solid var(--line); font-size: .9rem; }
.checks small { color: var(--soft); font-size: .76rem; } .checks li.overdue b { color: var(--warn); } .checks li.today b { color: var(--text); } .checks li.done b { color: var(--good); font-weight: 500; }
.sign.pmt { color: #c4b5fd; background: rgba(139, 92, 246, .16); }
.sign.sops { background: #0f7c8c; }
.note-good { border-left: 4px solid var(--good); color: var(--good); }
.sop-pick { display: flex; gap: 10px; align-items: end; margin: 14px 0; } .sop-pick label { flex: 1; } .sop-pick button { min-height: 48px; }
.sop-work h2 { margin: 0; } .sop-checks { list-style: none; margin: 12px 0; padding: 0; counter-reset: step; }
.sop-checks li { border-top: 1px solid var(--line); } .sop-checks label { display: flex; gap: 14px; align-items: flex-start; padding: 14px 2px; cursor: pointer; }
.sop-checks input { width: 26px; height: 26px; min-height: 0; margin: 0; flex: none; accent-color: var(--good); }
.sop-checks input:checked + span { color: var(--soft); text-decoration: line-through; }
.sop-buttons { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; } button.plain { background: var(--card2); color: var(--text); } button.plain.bad { color: var(--red-text); width: 100%; }
button:disabled { opacity: .45; cursor: not-allowed; }
.sop-steps li { padding: 6px 0; } .sop-steps li.ticked { color: var(--good); } .sop-steps li.ticked::after { content: " ✓"; }
.notify { display: grid; gap: 10px; margin-bottom: 12px; } .notify p { margin: 0; }
textarea { min-height: 180px; resize: vertical; line-height: 1.5; }
.tl-parts { display: grid; gap: 10px; } .tl-parts label { display: grid; gap: 4px; } .tl-parts small { color: var(--soft); }
.auto-part { display: grid; gap: 6px; padding: 10px; border: 1px solid var(--line); border-radius: 12px; } .tl-parts .ok-tick { display: flex; gap: 10px; align-items: center; min-height: 44px; } .ok-tick input { width: 22px; height: 22px; margin: 0; flex: none; }
form.mark { display: grid; gap: 14px; border-top: 1px solid var(--line); padding-top: 14px; margin-top: 14px; }
.search { position: relative; } .search svg { position: absolute; left: 14px; top: 14px; width: 20px; height: 20px; color: var(--soft); }
.search input { padding-left: 44px; margin: 0; background: var(--card); -webkit-appearance: none; appearance: none; }
.person-day { padding: 14px 14px 4px; margin-bottom: 12px; } .pd-head { display: flex; align-items: center; gap: 12px; margin: -6px -6px 8px; padding: 6px; border-radius: 12px; color: var(--text); } .pd-head > div { flex: 1; min-width: 0; } .pd-more { display: flex; align-items: center; gap: 2px; flex: none; color: var(--main); font-size: .85rem; font-weight: 600; } .pd-more svg { width: 16px; height: 16px; } a.pd-head:active { background: var(--card2); } .pd-head small { display: block; color: var(--soft); font-size: .83rem; }
.dayhead { margin: 12px 2px 6px; font-size: .8rem; font-weight: 600; color: var(--soft); text-transform: uppercase; letter-spacing: .04em; }
.person-day .list { background: var(--card2, rgba(255, 255, 255, .03)); } .dayrow { align-items: flex-start; border-left: 3px solid transparent; } .dayrow.k-done { border-left-color: var(--good); } .dayrow.k-started { border-left-color: #e0a13a; } .dayrow.k-given { border-left-color: #62626d; }
.dayrow .dtext { display: block; margin-top: 3px; } .dayrow .pills { display: flex; gap: 4px; flex: none; }
.chips { display: flex; gap: 6px; overflow-x: auto; margin: 12px -16px; padding: 0 16px; scrollbar-width: none; } .chips::-webkit-scrollbar { display: none; }
.pager { display: grid; grid-template-columns: 44px 1fr 44px; align-items: center; gap: 8px; margin: 0 0 12px; }
.pager > a { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 99px; background: var(--card); color: #fff; }
.pager div { display: grid; text-align: center; } .pager b { font-size: 1.05rem; }
.chips a { flex: none; padding: 8px 12px; border-radius: 99px; background: var(--card); color: #c9c9d1; font-size: .88rem; } .chips [aria-current] { background: var(--main); color: #fff; font-weight: 600; }
details > summary { cursor: pointer; list-style: none; display: flex; align-items: center; justify-content: space-between; min-height: 44px; } summary::-webkit-details-marker { display: none; }
details > summary::after { content: ""; width: 8px; height: 8px; border: solid var(--soft); border-width: 0 2px 2px 0; transform: rotate(45deg); margin: -4px 4px 0 12px; flex: none; transition: transform .15s; }
details[open] > summary::after { transform: rotate(-135deg); margin-top: 4px; }
.filters { border-radius: var(--radius); padding: 4px 16px; } .filters .fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; align-items: end; padding: 4px 0 14px; }
.facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(96px, 1fr)); gap: 8px; margin: 12px 0 0; padding: 0; list-style: none; }
.facts li { background: var(--card2); border-radius: 13px; padding: 10px 12px; font-size: .79rem; line-height: 1.3; color: var(--soft); } .facts b { display: block; font-size: 1.2rem; color: var(--text); font-variant-numeric: tabular-nums; }
ul.plain { list-style: none; margin: 0; padding: 0; } ul.plain li { padding: 11px 0; border-top: 1px solid var(--line); overflow-wrap: anywhere; } ul.plain small { display: block; color: var(--soft); margin-top: 2px; }

/* The first page, before logging in. */
.hello { min-height: 100vh; min-height: 100dvh; max-width: 400px; margin: 0 auto; padding: calc(28px + var(--top)) 24px calc(28px + var(--bottom)); display: flex; flex-direction: column; justify-content: center; }
.hello img { width: 124px; height: 124px; display: block; margin: 0 auto 18px; } .hello h1, .hello .soft { text-align: center; } .hello .soft { margin: 6px 0 26px; } .hello p.bad { text-align: center; }
.hello button { width: 100%; margin-top: 8px; } .hello input { background: var(--card); min-height: 52px; }

.charts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 440px), 1fr)); gap: 0 14px; }
table { border-collapse: collapse; width: 100%; font-size: .88rem; } th { color: var(--soft); font-weight: 500; }
th, td { text-align: left; padding: 9px 8px 9px 0; border-bottom: 1px solid var(--line); } td.n, th.n { text-align: right; font-variant-numeric: tabular-nums; }
.photo-wrap { overflow-x: auto; border-radius: 12px; }
.report-tools { display: flex; gap: 8px; margin: 0 0 12px; } .report-tools .button, .report-tools button { flex: 1; display: flex; align-items: center; justify-content: center; gap: 6px; padding: 11px 12px; font-size: .92rem; }
.report-tools .button.plain { background: var(--card2); color: var(--text); } .report-tools svg { width: 18px; height: 18px; transform: rotate(90deg); }
.now-card { margin-bottom: 12px; } .now-card a { color: var(--text); }
.table-wrap { overflow-x: auto; margin: -4px -4px 0; padding: 0 4px; }
table.compare { font-size: .84rem; white-space: nowrap; } table.compare th:first-child { position: sticky; left: 0; background: #1a1a1d; padding-right: 12px; color: var(--text); font-weight: 600; } table.compare thead th { font-size: .74rem; }
table.compare td.warn { color: var(--warn); } table.compare td.bad { color: var(--red-text); font-weight: 700; }
@media print {
  body, .app { background: #fff !important; color: #000 !important; } .bar, .side, .tabbar, .chips, .report-tools, .pager a, nav.menu, .foot + *, .filters summary::after { display: none !important; }
  .card, .list, .task, .tile { background: #fff !important; box-shadow: none !important; border: 1px solid #ccc; break-inside: avoid; } * { color: #000 !important; } table.compare th:first-child { background: #fff; }
  details.filters > *:not(summary) { display: block; }
}
${CHART_STYLE}
${PHOTO_STYLE}

@media (hover: hover) { .task:hover, a.row:hover, a.tile:hover, .machine:hover { background: var(--card2); } button:hover, .button:hover { filter: brightness(1.1); } }
.task:active, a.row:active, button.row:active, a.tile:active, .machine:active { background: var(--card2); } .hero:active, .button:active, button:active { opacity: .85; }
.task, .tile, .hero, .button, .machine { transition: transform .12s; } .task:active, .tile:active, .machine:active, .hero:active { transform: scale(.98); }

/* Phone: a bar with the name at the top, five tabs at the bottom. */
@media (max-width: 760px) {
  .app { display: block; padding-bottom: calc(92px + var(--bottom)); }
  .side { display: contents; } .side .brand, .side .me, .menu .computer, .up { display: none; } .menu .phone { display: block; }
  .bar { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; position: sticky; top: 0; z-index: 5; min-height: calc(56px + var(--top)); padding: var(--top) 16px 0;
    background: linear-gradient(rgba(38, 10, 13, .82), rgba(14, 11, 13, .7)); -webkit-backdrop-filter: blur(20px); backdrop-filter: blur(20px); }
  .bar.home { grid-template-columns: 1fr auto; } .bar b { font-weight: 650; white-space: nowrap; }
  .bar .back { display: inline-flex; align-items: center; margin-left: -8px; min-height: 44px; } .bar .avatar { width: 36px; height: 36px; font-size: .8rem; }
  /* The tabs float over the page, like glass. */
  .menu { position: fixed; left: 12px; right: 12px; bottom: calc(10px + var(--bottom) * .6); z-index: 5; flex-direction: row; gap: 2px; padding: 5px; border-radius: 30px; max-width: 480px; margin: 0 auto;
    background: rgba(30, 30, 35, .82); -webkit-backdrop-filter: blur(24px) saturate(1.6); backdrop-filter: blur(24px) saturate(1.6); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .09), 0 10px 34px rgba(0, 0, 0, .55); }
  .menu li { flex: 1 1 0; min-width: 0; }
  .menu a, .menu a:hover, .menu a[aria-current] { flex-direction: column; justify-content: center; gap: 3px; padding: 4px 0; min-height: 52px; border-radius: 25px; background: none; color: #9a9aa5; font-size: 11px; font-weight: 500; line-height: 1.2; }
  .menu svg { width: 24px; height: 24px; } .menu a[aria-current] { color: #fff; background: var(--main); }
  main { padding: 10px 16px 24px; } .sub .head h1 { display: none; } .sub .head { margin-bottom: 12px; } .sub .head:not(:has(p)) { display: none; }
  .machines { margin: 0 -16px; padding: 0 16px; scroll-padding: 0 16px; scrollbar-width: none; } .machines::-webkit-scrollbar { display: none; }
  .tiles { grid-template-columns: 1fr 1fr; gap: 10px; } .card { padding: 16px; }
  .filters .fields { grid-template-columns: 1fr 1fr; } .filters button { grid-column: 1 / -1; } .filters label { min-width: 0; }
  .facts { grid-template-columns: repeat(3, 1fr); }
  svg.chart .axis { font-size: 17px; } .photo-wrap #card { zoom: .471; }
}
@media (min-width: 761px) { .chips { margin-left: 0; margin-right: 0; padding: 0; } }
@media (max-width: 385px) { .photo-wrap #card { zoom: .431; } }
@media (max-width: 350px) { .photo-wrap #card { zoom: .378; } .bar { padding-left: 12px; padding-right: 12px; } }
`;

const ICONS = {
    sops: '<rect x="5" y="4.5" width="14" height="16.5" rx="2.5"/><path d="M9 4.5V3h6v1.5M9 10h6M9 14h6M9 18h3"/>',
    pmt: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3.5 17.5a1.8 1.8 0 0 0 2.5 2.5l5.8-5.8a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.3-.4-.4-2.3z"/>',
    home: '<path d="M3.5 11L12 4l8.5 7"/><path d="M5.5 9.5V20h13V9.5"/><path d="M10 20v-5.5h4V20"/>',
    tasks: '<rect x="5" y="4.5" width="14" height="16.5" rx="2.5"/><path d="M9 4.5V3h6v1.5M8.5 13l2.5 2.5 4.5-5"/>',
    reports: '<path d="M5 20v-7M12 20V4M19 20v-11"/>',
    more: '<circle cx="5" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="19" cy="12" r="1.4" fill="currentColor"/>',
    marks: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
    pending: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8.5 10.500h7"/>',
    history: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    photo: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 8"/>',
    phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.500h2"/>',
    share: '<path d="M12 15V4M8 7.5L12 3.5l4 4"/><path d="M6 11H5v9.500h14V11h-1"/>',
    out: '<path d="M14 4H6v16h8M10.5 12H21M17.5 8.5L21 12l-3.5 3.5"/>',
    go: '<path d="M9 5l7 7-7 7"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
    ok: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.8 2.8L16 9.5"/>',
    whatsapp: '<path d="M4 20l1.3-4.2A8.5 8.5 0 1 1 8.4 19z"/><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1.2-1.6-2-1-1 .8a4 4 0 0 1-1.9-1.9l.8-1-1-2z"/>',
};
// A gear is easier to draw with numbers than by hand.
ICONS.machines = (() => {
    const points = [];
    for (let i = 0; i < 8; i++) {
        for (const [turn, r] of [[-0.3, 7], [-0.17, 9.6], [0.17, 9.6], [0.3, 7]]) {
            const a = (i * Math.PI) / 4 + turn;
            points.push(`${(12 + r * Math.sin(a)).toFixed(1)} ${(12 - r * Math.cos(a)).toFixed(1)}`);
        }
    }
    return `<path d="M${points.join('L')}z"/><circle cx="12" cy="12" r="3"/>`;
})();

const MANIFEST = JSON.stringify({
    id: '/', name: APP_NAME, short_name: APP_NAME, description: 'Maintenance work of the team',
    start_url: '/', scope: '/', display: 'standalone', lang: 'en',
    background_color: BACKGROUND, theme_color: BACKGROUND,
    icons: [
        { src: '/app/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/app/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/app/icon-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
});

// Files that everybody may read, also before logging in. { address: { type, body } }
function publicFiles() {
    const files = { '/manifest.webmanifest': { type: 'application/manifest+json', body: MANIFEST } };
    for (const name of ['icon-192.png', 'icon-512.png', 'icon-maskable.png', 'apple-touch-icon.png', 'mark.png']) {
        try {
            files[`/app/${name}`] = { type: 'image/png', body: fs.readFileSync(path.join(ICON_DIR, name)) };
        } catch {
            console.log(`[App] Icon missing: assets/app/${name}`);
        }
    }
    try {
        files['/app/inter.woff2'] = { type: 'font/woff2', body: fs.readFileSync(path.join(ICON_DIR, 'inter.woff2')) };
    } catch {
        console.log('[App] Font missing: assets/app/inter.woff2');
    }
    files['/apple-touch-icon.png'] = files['/app/apple-touch-icon.png']; // the iPhone also asks here
    files['/favicon.ico'] = files['/app/mark.png'];
    return files;
}

module.exports = { APP_NAME, BACKGROUND, STYLE, ICONS, publicFiles };
