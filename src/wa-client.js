'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const qrcode = require('qrcode-terminal');
const puppeteer = require('puppeteer');
const { Client, LocalAuth } = require('whatsapp-web.js');
const { enforceReadOnly } = require('./read-only');

enforceReadOnly();

const PROGRESS_EVENTS = ['qr', 'authenticated', 'loading_screen'];
const ROOT = path.join(__dirname, '..');

// Use the normal Google Chrome if it is installed. The Chrome that puppeteer
// downloads is not signed, and on Windows it sometimes hangs at the start.
function findChrome() {
    return [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
        .filter(Boolean)
        .map((folder) => path.join(folder, 'Google', 'Chrome', 'Application', 'chrome.exe'))
        .find((file) => fs.existsSync(file));
}

// The library does not give us the browser until it answers, so a browser that
// hangs at the start could not be closed. Remember it here instead.
let browser = null;
const launch = puppeteer.launch.bind(puppeteer);
puppeteer.launch = async (options) => {
    browser = await launch(options);
    return browser;
};

// Closes WhatsApp and the browser, by force if the browser does not answer.
async function closeClient(client, limitMs = 8000) {
    let timer;
    const limit = new Promise((resolve) => {
        timer = setTimeout(resolve, limitMs);
    });
    const current = browser;
    const closing = client.destroy().then(() => current?.close());
    await Promise.race([closing.catch(() => {}), limit]);
    clearTimeout(timer);
    // Chrome keeps the login folder locked until all its processes are gone, so
    // a new Chrome cannot start before that. Kill the whole tree and wait.
    const chrome = current?.process();
    if (chrome && chrome.exitCode === null && chrome.signalCode === null) {
        const exited = new Promise((resolve) => chrome.once('exit', resolve));
        if (process.platform === 'win32') {
            spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F'], { stdio: 'ignore' });
        } else {
            chrome.kill('SIGKILL');
        }
        await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 10000))]);
    }
    browser = null;
    client.pupBrowser = null;
    client.pupPage = null;
    // The library watches for page reloads only once per client. Without this, it
    // would not watch the new page when we start again.
    client._framenavigatedRegistered = false;
}

// WhatsApp often reloads its page just after the login. Then the library stops
// halfway and never becomes ready. This removes the half-loaded part and lets the
// library connect to the page again.
async function reconnectPage(client) {
    await client.pupPage.evaluate(() => {
        delete window.WWebJS;
    });
    await client.inject();
}

// Creates the WhatsApp client. The login is saved in .wwebjs_auth, so the
// QR code is needed only the first time.
// A browser of an earlier run that did not close (the bot was stopped hard)
// still holds the WhatsApp login folder, and then WhatsApp cannot start:
// "The browser is already running". Stop only browsers that use that folder,
// and only when the program that opened them is gone: a bot that is still
// running keeps its browser.
function stopOldBrowser() {
    if (process.platform !== 'win32') return;
    const script = [
        '$d = $env:WB_AUTH_DIR',
        '$all = @(Get-CimInstance Win32_Process)',
        '$p = @($all | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($d) })',
        '$ids = @($p | ForEach-Object { $_.ProcessId })',
        '$roots = @($p | Where-Object { $ids -notcontains $_.ParentProcessId })',
        '$owned = @($roots | Where-Object { $o = $_.ParentProcessId; $all | Where-Object { $_.ProcessId -eq $o -and $_.Name -eq "node.exe" } })',
        'if ($owned.Count -gt 0) { "live"; exit }',
        '$p | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }',
        '$p.Count',
    ].join('; ');
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        env: { ...process.env, WB_AUTH_DIR: path.join(ROOT, '.wwebjs_auth') },
        encoding: 'utf8',
        timeout: 60000,
        windowsHide: true,
    });
    const count = Number(String(result.stdout || '').trim());
    if (count > 0) console.log(`Stopped ${count} old browser process(es) that held the WhatsApp login.`);
}

function createClient() {
    const client = new Client({
        authStrategy: new LocalAuth({ dataPath: path.join(ROOT, '.wwebjs_auth') }),
        webVersionCache: { type: 'local', path: path.join(ROOT, '.wwebjs_cache') },
        puppeteer: { headless: true, executablePath: findChrome(), timeout: 180000 },
    });

    client.on('qr', (qr) => {
        console.log('\nScan this QR code with your phone:');
        console.log('WhatsApp > Settings > Linked devices > Link a device\n');
        qrcode.generate(qr, { small: true });
        console.log('The code changes every few seconds. Always scan the newest one.');
    });
    client.on('authenticated', () => console.log('Login OK. Loading chats...'));

    return client;
}

// Starts the client and waits until it is ready to read messages. Sometimes the
// browser or the WhatsApp page hangs, also after the login, and the library waits
// forever. So if nothing happens for limitMs, close the browser and try again.
async function startClient(client, { tries = 3, limitMs = 90000, readyMs = 10000 } = {}) {
    stopOldBrowser();
    for (let attempt = 1; ; attempt++) {
        let timer;
        let progress;
        let onReady;
        const limit = new Promise((_, reject) => {
            progress = () => {
                clearTimeout(timer);
                timer = setTimeout(() => reject(new Error('WhatsApp did not load in time')), limitMs);
            };
            progress();
        });
        const ready = new Promise((resolve) => {
            onReady = resolve;
        });
        client.on('ready', onReady);
        // Normally the client is ready 1 or 2 seconds after the login.
        let reconnectTimer;
        const onLogin = () => {
            clearInterval(reconnectTimer);
            reconnectTimer = setInterval(() => {
                console.log('WhatsApp reloaded its page. Connecting again...');
                reconnectPage(client).catch(() => {}); // tried again after readyMs
            }, readyMs);
        };
        client.on('authenticated', onLogin);
        // A new QR code also counts, so there is enough time to scan it.
        for (const event of PROGRESS_EVENTS) client.on(event, progress);
        const starting = client.initialize();
        starting.catch(() => {}); // it also fails later, when we close a stuck browser
        try {
            await Promise.race([Promise.all([starting, ready]), limit]);
            return;
        } catch (error) {
            // Another copy is open. Trying again will not help.
            if (/already running/i.test(error?.message) || attempt >= tries) throw error;
            console.log(`${error?.message || 'Start failed'}. Trying again (${attempt + 1}/${tries})...`);
        } finally {
            clearTimeout(timer);
            clearInterval(reconnectTimer);
            client.off('ready', onReady);
            client.off('authenticated', onLogin);
            for (const event of PROGRESS_EVENTS) client.off(event, progress);
        }
        await closeClient(client);
    }
}

module.exports = { createClient, startClient, closeClient };
