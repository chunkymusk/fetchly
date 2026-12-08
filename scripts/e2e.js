// End-to-end check of the real app: starts Stashr's actual main process and window under Electron,
// then drives the interface through the same bridge the user's clicks use.
//   npm run test:e2e        (Linux: needs xvfb, e.g. `sudo apt install xvfb`; macOS/Windows: run `npx electron scripts/e2e.js`)
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'stashr-e2e-'));
app.setPath('userData', userData);

// A stand-in yt-dlp that always fails with a rate-limit error and counts how often it is started.
const fake = path.join(__dirname, '..', 'test', 'fixtures', 'fake-ytdlp.sh');
const countFile = path.join(userData, 'launches.txt');
process.env.COUNT_FILE = countFile;
process.env.FAKE_ERR = 'HTTP Error 429: Too Many Requests';
fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ ytdlpPath: fake, autoUpdateEngine: false, checkAppUpdates: false }));
app.commandLine.appendSwitch('disable-gpu');

// No network in the test: pretend the engine download is a no-op.
const engine = require('../src/main/engine');
engine.install = async () => {};

require('../src/main/main.js');

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  → ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  try {
    let win;
    for (let i = 0; i < 100 && !(win = BrowserWindow.getAllWindows()[0]); i++) await sleep(100);
    if (!win) throw new Error('The window never opened');
    const wc = win.webContents;
    if (wc.isLoading()) await new Promise((r) => wc.once('did-finish-load', r));
    const js = (code) => wc.executeJavaScript(code, true);
    await sleep(600);

    check('window loads the app page', (await js('location.protocol')) === 'file:');
    check('the real bridge is present, not the demo one', (await js('!!window.api && window.api.isMock === false')) === true);
    check('the demo backend is not loaded in the app', (await js("!document.querySelector('script[src*=\"mock-api\"]') && !window.__mock")) === true);
    check('the bridge exposes only named functions', (await js("Object.entries(window.api).filter(([k, v]) => typeof v === 'function' && k !== 'on').length")) === 38);
    check('no Node.js or Electron objects leak into the page', (await js("typeof require === 'undefined' && typeof process === 'undefined' && typeof module === 'undefined'")) === true);

    // Settings are validated in the main process
    const reject = (expr) => js(`(async () => { try { await ${expr}; return 'accepted'; } catch (e) { return String(e.message); } })()`);
    check('a bad theme is refused', /not saved/.test(await reject("window.api.setSettings({ theme: 'neon' })")));
    check('an injected yt-dlp path is refused', /Choose button/.test(await reject("window.api.setSettings({ ytdlpPath: '/bin/sh' })")));
    check('an escaping file name pattern is refused', /not saved/.test(await reject("window.api.setSettings({ filenameTemplate: '../%(title)s.%(ext)s' })")));
    check('a valid change is saved', (await js("window.api.setSettings({ theme: 'dark' }).then((s) => s.theme)")) === 'dark');
    check('concurrency is clamped', (await js('window.api.setSettings({ concurrency: 99 }).then((s) => s.concurrency)')) === 6);
    check('unknown settings never reach the file', (await js("window.api.setSettings({ evil: 1 }).then((s) => 'evil' in s)")) === false);

    // A rate limit is reported once, clearly, without hammering the site (through the real IPC path)
    const lookup = await reject("window.api.fetchInfo('https://www.youtube.com/watch?v=abc123')");
    const calls = fs.existsSync(countFile) ? fs.readFileSync(countFile, 'utf8').split('\n').filter((l) => l.startsWith('call:') && !l.includes('--version')).length : 0; // the status line asks for --version
    check('a 429 on Fetch is explained plainly', /limiting requests/i.test(lookup), lookup);
    check('…and yt-dlp was started only once', calls === 1, `${calls} launches`);

    // The page's powers are limited
    check('eval is blocked by the content security policy', (await js("(() => { try { eval('1'); return 'allowed'; } catch (e) { return 'blocked'; } })()")) === 'blocked');
    check('location access is denied', (await js("new Promise((r) => navigator.geolocation.getCurrentPosition(() => r('granted'), (e) => r(e.code === 1 ? 'denied' : 'error ' + e.code), { timeout: 4000 }))")) === 'denied');
    check('copying text still works', (await js("navigator.clipboard.writeText('stashr').then(() => 'ok', (e) => 'failed: ' + e.message)")) === 'ok');
    await js("(() => { try { location.href = 'https://example.com/'; } catch (e) {} })()");
    await sleep(500);
    check('the window cannot be navigated away from the app', (await js('location.protocol')) === 'file:');

    // The interface renders and the new settings controls exist
    await js("document.querySelector('[data-view=\"settings\"]').click()");
    await sleep(900);
    const text = await js('document.body.innerText');
    check('Settings page renders', /Download engine/.test(text) && /About/.test(text));
    check('update notice control is present', (await js("!!document.querySelector('#check-update')")) === true);
    check('custom yt-dlp uses a Choose button, not a text box', (await js("!!document.querySelector('#ytdlp-choose') && !document.querySelector('input[data-key=\"ytdlpPath\"]')")) === true);
    check('cookie setting explains the bot-check fix', /not a bot/i.test(text));
    const png = await wc.capturePage();
    fs.writeFileSync(path.join(os.tmpdir(), 'stashr-e2e-settings.png'), png.toPNG());

    await js("document.querySelector('[data-view=\"library\"]').click()");
    await sleep(500);
    check('Library page renders', (await js("!!document.querySelector('#view-library:not([hidden])')")) === true);
  } catch (err) {
    check('end-to-end run', false, err.message);
  }
  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  app.exit(failed ? 1 : 0);
});
