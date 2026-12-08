'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, Notification, Menu, protocol, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { JsonStore } = require('./store');
const { defaultSettings } = require('./defaults');
const { DownloadManager } = require('./downloads');
const { Library } = require('./library');
const engine = require('./engine');
const media = require('./media');
const stream = require('./stream');
const http = require('./http');
const updates = require('./updates');
const { sanitizeSettings } = require('./settings-schema');
const { isKnownFolder, samePathish } = require('./folders');

const isMac = process.platform === 'darwin';

// Some graphics drivers fail on certain videos; the player offers to switch to software decoding.
try {
  const saved = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'settings.json'), 'utf8'));
  if (saved.hardwareDecode === false) app.commandLine.appendSwitch('disable-accelerated-video-decode');
} catch {
  /* first run */
}
const ENGINE_CHECK_INTERVAL = 24 * 60 * 60 * 1000; // daily: sites change often

let win = null;
let settings;
let library;
let manager;
let engineBusy = null;
// Program files the user picked in the native file dialog; only these may become the yt-dlp/FFmpeg path.
const pickedFiles = new Set();
let updateInfo = null;

// Compatibility playback stream (see stream.js); must be registered before the app is ready.
protocol.registerSchemesAsPrivileged([
  { scheme: stream.SCHEME, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } },
]);

app.setAppUserModelId('app.fetchly.desktop');

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function isHttpUrl(value) {
  try {
    const u = new URL(String(value));
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function knownFolder(dir) {
  return isKnownFolder(dir, {
    folders: [settings.get().downloadDir, app.getPath('userData'), ...(manager ? manager.fallbackDirs || [] : [])],
    files: [...(library ? library.store.get().map((i) => i.filePath) : []), ...(manager ? manager.list().map((j) => j.filePath) : [])],
  });
}

/* ------------------------------------------------------------------ */
/* Window                                                              */
/* ------------------------------------------------------------------ */

function createWindow() {
  const b = settings.get().windowBounds || {};
  win = new BrowserWindow({
    width: b.width || 1200,
    height: b.height || 780,
    x: b.x,
    y: b.y,
    minWidth: 920,
    minHeight: 600,
    show: false,
    title: 'Stashr',
    backgroundColor: '#0e0f13',
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    titleBarStyle: 'hidden',
    ...(isMac
      ? { trafficLightPosition: { x: 18, y: 16 } }
      : { titleBarOverlay: { color: '#0e0f13', symbolColor: '#9a9ca5', height: 48 } }),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  if (b.maximized) win.maximize();
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());

  // Never navigate away from the app; open external links in the browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isHttpUrl(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('will-attach-webview', (e) => e.preventDefault());

  const saveBounds = () => {
    if (!win || win.isDestroyed()) return;
    const maximized = win.isMaximized();
    const bounds = maximized ? (settings.get().windowBounds || {}) : win.getBounds();
    settings.patch({ windowBounds: { ...bounds, maximized } });
  };
  win.on('resize', saveBounds);
  win.on('move', saveBounds);
  win.on('closed', () => {
    win = null;
  });
}

/* ------------------------------------------------------------------ */
/* Engine (yt-dlp) management                                          */
/* ------------------------------------------------------------------ */

async function engineStatus() {
  const s = settings.get();
  return {
    installed: engine.isInstalled(s),
    version: await engine.version(s),
    path: engine.binaryPath(s),
    custom: !!(s.ytdlpPath || '').trim(),
    ffmpeg: engine.ffmpegPath(s),
    busy: !!engineBusy,
    lastCheck: s.lastEngineCheck,
  };
}

function installEngine({ silent = false } = {}) {
  if (engineBusy) return engineBusy;
  if (manager.activeCount() > 0 && engine.isInstalled(settings.get())) {
    return Promise.reject(new Error('Finish or cancel active downloads before updating the engine.'));
  }
  let last = 0;
  send('engine:progress', { state: 'downloading', received: 0, total: 0, silent });
  engineBusy = engine
    .install(({ received, total }) => {
      const now = Date.now();
      if (now - last > 120) {
        last = now;
        send('engine:progress', { state: 'downloading', received, total, silent });
      }
    })
    .then(async () => {
      settings.patch({ lastEngineCheck: Date.now() });
      const status = await engineStatus();
      send('engine:progress', { state: 'done', silent, status });
      return status;
    })
    .catch((err) => {
      send('engine:progress', { state: 'error', message: err.message, silent });
      throw err;
    })
    .finally(() => {
      engineBusy = null;
    });
  return engineBusy;
}

async function runUpdateCheck() {
  const info = await updates.checkForUpdate(app.getVersion());
  settings.patch({ lastAppUpdateCheck: Date.now() });
  updateInfo = info.available ? info : null;
  if (updateInfo) send('app:update', updateInfo);
  return info;
}

function maybeCheckAppUpdate() {
  const s = settings.get();
  if (!app.isPackaged || !s.checkAppUpdates) return;
  if (Date.now() - (s.lastAppUpdateCheck || 0) < ENGINE_CHECK_INTERVAL) return;
  runUpdateCheck().catch(() => {}); // offline or rate-limited: try again next launch
}

function maybeAutoUpdateEngine() {
  const s = settings.get();
  if ((s.ytdlpPath || '').trim()) return; // user manages their own binary
  if (!engine.isInstalled(s)) {
    installEngine().catch(() => {});
  } else if (s.autoUpdateEngine && Date.now() - (s.lastEngineCheck || 0) > ENGINE_CHECK_INTERVAL) {
    installEngine({ silent: true }).catch(() => {});
  }
}

/* ------------------------------------------------------------------ */
/* Downloads → library, notifications and taskbar progress             */
/* ------------------------------------------------------------------ */

function updateTaskbarProgress() {
  if (!win || win.isDestroyed()) return;
  const active = manager.list().filter((j) => ['starting', 'downloading', 'processing'].includes(j.status));
  if (!active.length) return win.setProgressBar(-1);
  const avg = active.reduce((sum, j) => sum + (j.progress || 0), 0) / active.length;
  win.setProgressBar(Math.max(0.01, avg));
}

/* ------------------------------------------------------------------ */
/* Library: offline thumbnails and folder import                       */
/* ------------------------------------------------------------------ */

let thumbsBusy = false;
async function cacheThumbs(ids) {
  if (thumbsBusy && !ids) return;
  if (!ids) thumbsBusy = true;
  try {
    const ffmpeg = engine.ffmpegPath(settings.get());
    const added = await library.cacheThumbs(ffmpeg, ids);
    const probed = ffmpeg ? await library.probeMissing(ffmpeg, ids) : 0;
    if (added || probed) send('library:changed');
  } catch (err) {
    console.error('[thumbs]', err);
  } finally {
    if (!ids) thumbsBusy = false;
  }
}

let scanBusy = null;
function scanFolder() {
  if (scanBusy) return scanBusy;
  const dir = settings.get().downloadDir;
  scanBusy = library
    .scanFolder(dir, engine.ffmpegPath(settings.get()), (p) => send('library:scan', p))
    .then((added) => {
      send('library:changed');
      return added;
    })
    .finally(() => {
      scanBusy = null;
    });
  return scanBusy;
}

/** Brings settings, library and the engine over from the app's old name. */
function migrateFromFetchly() {
  const dataDir = app.getPath('userData');
  const oldDir = path.join(app.getPath('appData'), 'Fetchly');
  if (samePathish(oldDir, dataDir) || !fs.existsSync(oldDir)) return;
  if (fs.existsSync(path.join(dataDir, 'settings.json'))) return;
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    for (const name of ['settings.json', 'library.json', 'bin']) {
      const src = path.join(oldDir, name);
      if (fs.existsSync(src)) fs.cpSync(src, path.join(dataDir, name), { recursive: true });
    }
  } catch (err) {
    console.error('[migrate]', err);
  }
}

function wireManager() {
  manager.on('update', (job) => {
    send('downloads:update', job);
    updateTaskbarProgress();
  });
  manager.on('removed', (id) => {
    send('downloads:removed', id);
    updateTaskbarProgress();
  });
  manager.on('complete', (job) => {
    const entry = library.addFromJob(job);
    send('library:changed');
    cacheThumbs([entry.id]);
    const s = settings.get();
    if (s.notifications && Notification.isSupported()) {
      const n = new Notification({
        title: 'Download complete',
        body: job.title,
        silent: false,
      });
      n.on('click', () => {
        if (!win) return;
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
        send('app:play', entry.id);
      });
      n.show();
    }
    if (win && !win.isFocused() && isMac) app.dock.bounce('informational');
  });
}

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */

function registerIpc() {
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    platform: process.platform,
    dataDir: app.getPath('userData'),
  }));

  ipcMain.handle('settings:get', () => settings.get());
  ipcMain.handle('settings:set', (_e, patch) => {
    const { clean, problems } = sanitizeSettings(patch, { current: settings.get(), pickedFiles });
    if (problems.length) throw new Error(`Setting not saved: ${problems.join('; ')}.`);
    const next = settings.patch(clean);
    if ('proxy' in clean) http.applyProxy(next.proxy).catch(() => {});
    if ('concurrency' in clean) manager.pump();
    return next;
  });
  ipcMain.handle('settings:reset', () => {
    const keep = { windowBounds: settings.get().windowBounds, lastEngineCheck: settings.get().lastEngineCheck };
    return settings.set({ ...defaultSettings(), ...keep });
  });

  ipcMain.handle('dialog:chooseFolder', async (_e, current) => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Choose download folder',
      defaultPath: current || settings.get().downloadDir,
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled ? null : res.filePaths[0];
  });
  ipcMain.handle('dialog:chooseFile', async (_e, title) => {
    const res = await dialog.showOpenDialog(win, { title: title || 'Choose file', properties: ['openFile'] });
    if (res.canceled) return null;
    pickedFiles.add(res.filePaths[0]);
    return res.filePaths[0];
  });

  ipcMain.handle('window:overlay', (_e, { color, symbolColor }) => {
    if (!win || isMac || typeof win.setTitleBarOverlay !== 'function') return;
    try {
      win.setTitleBarOverlay({ color, symbolColor, height: 48 });
      win.setBackgroundColor(color);
    } catch {
      /* unsupported on this platform */
    }
  });

  ipcMain.handle('app:relaunch', () => {
    settings.flush();
    library.flush();
    app.relaunch();
    app.exit(0);
  });

  // Settings → "Check downloads": every step a download needs, tested for real.
  ipcMain.handle('app:diagnose', async () => {
    const s = settings.get();
    const checks = [];
    const add = (id, label, ok, detail) => checks.push({ id, label, ok, detail });
    add('engine', 'Download engine', engine.isInstalled(s), (await engine.version(s)) || 'Not installed');
    const ff = engine.ffmpegPath(s);
    add('ffmpeg', 'Video tools (FFmpeg)', !!ff && fs.existsSync(ff), ff ? 'Ready' : 'Missing');
    let writable = false;
    try {
      fs.mkdirSync(s.downloadDir, { recursive: true });
      const probe = path.join(s.downloadDir, '.stashr-check');
      fs.writeFileSync(probe, '');
      fs.rmSync(probe, { force: true });
      writable = true;
    } catch {
      /* blocked */
    }
    add('folder', 'Save folder', writable, writable ? s.downloadDir : `Can’t save to ${s.downloadDir}${isMac ? ' (allow it in System Settings → Privacy & Security → Files and Folders)' : ''}`);
    if (engine.isInstalled(s)) {
      try {
        const info = await engine.getInfo(s, 'https://www.youtube.com/watch?v=jNQXAC9IVRw');
        add('site', 'Reach YouTube', true, `Found “${info.title}” (up to ${info.maxHeight || '?'}p)`);
      } catch (err) {
        add('site', 'Reach YouTube', false, err.message);
      }
    }
    return checks;
  });

  // Settings → "Uninstall Stashr". Downloaded videos are never touched.
  ipcMain.handle('app:uninstall', async (_e, { removeData = false } = {}) => {
    const exe = process.execPath;
    const portable = process.env.PORTABLE_EXECUTABLE_FILE;
    if (!app.isPackaged) return { ok: false, message: 'Uninstall works in the installed app only.' };
    settings.flush();
    library.flush();
    manager.cancelAll();
    stream.stopAll();
    const dataDir = app.getPath('userData');
    if (isMac) {
      const bundle = exe.replace(/\/Contents\/MacOS\/[^/]+$/, '');
      try {
        if (removeData) await shell.trashItem(dataDir).catch(() => {});
        await shell.trashItem(bundle);
      } catch (err) {
        return { ok: false, message: `Couldn’t move Stashr to the Trash: ${err.message}. Drag it from Applications to the Trash instead.` };
      }
      app.exit(0);
      return { ok: true };
    }
    if (portable) {
      if (removeData) await shell.trashItem(dataDir).catch(() => {});
      shell.showItemInFolder(portable);
      return { ok: true, portable: true, message: 'This is the portable version: close Stashr and delete the file to remove it.' };
    }
    const uninstaller = path.join(path.dirname(exe), 'Uninstall Stashr.exe');
    if (!fs.existsSync(uninstaller)) return { ok: false, message: 'Uninstaller not found. Use Windows Settings → Apps → Installed apps → Stashr.' };
    if (removeData) {
      // Deleted after the app exits, since its files are in use while running.
      const { spawn } = require('child_process');
      spawn('cmd.exe', ['/c', `timeout /t 3 /nobreak >nul & rmdir /s /q "${dataDir}"`], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    }
    const { spawn } = require('child_process');
    spawn(uninstaller, [], { detached: true, stdio: 'ignore' }).unref();
    app.exit(0);
    return { ok: true };
  });

  // Update notice: looks at GitHub's latest release and reports; never installs anything.
  ipcMain.handle('app:checkUpdate', async () => {
    const info = await runUpdateCheck();
    return info;
  });

  ipcMain.handle('clipboard:read', async () => String((await clipboard.readText()) || '').trim());

  ipcMain.handle('shell:openExternal', (_e, url) => {
    if (isHttpUrl(url)) shell.openExternal(url);
  });
  ipcMain.handle('shell:openFolder', (_e, dir) => {
    const own = settings.get().downloadDir;
    // Only folders Stashr itself knows about can be opened; anything else falls back to the download folder.
    const target = dir && knownFolder(dir) ? path.resolve(String(dir)) : own;
    if (target === own) fs.mkdirSync(target, { recursive: true });
    return shell.openPath(target);
  });
  ipcMain.handle('shell:openDataFolder', () => shell.openPath(app.getPath('userData')));

  // Engine
  ipcMain.handle('engine:status', () => engineStatus());
  ipcMain.handle('engine:install', () => installEngine());

  // Info lookup
  ipcMain.handle('info:fetch', async (_e, url) => {
    if (!isHttpUrl(url)) throw new Error('That doesn’t look like a valid link.');
    const s = settings.get();
    if (!engine.isInstalled(s)) {
      if (engineBusy) await engineBusy;
      else throw new Error('The download engine isn’t installed yet. Open Settings → Download engine.');
    }
    return engine.getInfo(settings.get(), url);
  });

  // Downloads
  ipcMain.handle('downloads:list', () => manager.list());
  ipcMain.handle('downloads:add', (_e, items, opts) => {
    const valid = (Array.isArray(items) ? items : []).filter((i) => i && isHttpUrl(i.url));
    if (!valid.length) throw new Error('Nothing to download.');
    return manager.add(valid, opts || {});
  });
  ipcMain.handle('downloads:cancel', (_e, id) => manager.cancel(id));
  ipcMain.handle('downloads:retry', (_e, id) => manager.retry(id));
  ipcMain.handle('downloads:remove', (_e, id) => manager.remove(id));
  ipcMain.handle('downloads:clearFinished', () => manager.clearFinished());
  ipcMain.handle('downloads:open', (_e, id) => {
    const job = manager.jobs.get(id);
    if (job && job.filePath) return shell.openPath(job.filePath);
  });
  ipcMain.handle('downloads:reveal', (_e, id) => {
    const job = manager.jobs.get(id);
    if (job && job.filePath) shell.showItemInFolder(job.filePath);
  });

  // Library
  ipcMain.handle('library:list', () => library.list());
  ipcMain.handle('library:open', (_e, id) => {
    const item = library.get(id);
    if (item) return shell.openPath(item.filePath);
  });
  ipcMain.handle('library:reveal', (_e, id) => {
    const item = library.get(id);
    if (item) shell.showItemInFolder(item.filePath);
  });
  ipcMain.handle('library:remove', (_e, id) => {
    library.remove(id);
    send('library:changed');
  });
  ipcMain.handle('library:trash', async (_e, id) => {
    const item = library.get(id);
    if (!item) return;
    if (fs.existsSync(item.filePath)) await shell.trashItem(item.filePath);
    library.remove(id);
    send('library:changed');
  });
  ipcMain.handle('library:update', (_e, id, patch) => {
    const item = library.update(id, patch);
    // Playback position updates are frequent; don't re-render the library for them
    if (patch && ('title' in patch || 'favorite' in patch || 'watched' in patch)) send('library:changed');
    return item;
  });
  ipcMain.handle('library:scan', () => scanFolder());
  // Details for the info panel: file tech info (always offline) and, when online, the
  // description and stats for items downloaded before details were saved.
  ipcMain.handle('library:details', async (_e, id, refresh = false) => {
    let item = library.get(id);
    if (!item) return null;
    const ffmpeg = engine.ffmpegPath(settings.get());
    let error = '';
    if (!item.tech && ffmpeg && fs.existsSync(item.filePath)) {
      const p = await media.probe(ffmpeg, item.filePath);
      item = library.setFields(id, { tech: { width: p.width, height: p.height, fps: p.fps, vcodec: p.vcodec, acodec: p.acodec, bitrate: p.bitrate } });
    }
    if (item.url && (refresh || !item.meta)) {
      try {
        item = library.setFields(id, { meta: await engine.getDetails(settings.get(), item.url), metaAt: Date.now() });
      } catch (err) {
        error = item.meta ? '' : engine.humanizeError(String(err.message || err));
      }
    }
    return { meta: item.meta || null, tech: item.tech || null, error };
  });
  // Decides how the player should load a file: directly, or through the conversion stream.
  ipcMain.handle('player:prepare', async (_e, id) => {
    let item = library.get(id);
    if (!item) return null;
    const ffmpeg = engine.ffmpegPath(settings.get());
    if ((!item.tech || !item.duration) && ffmpeg && fs.existsSync(item.filePath)) {
      const p = await media.probe(ffmpeg, item.filePath);
      item = library.setFields(id, {
        tech: { width: p.width, height: p.height, fps: p.fps, vcodec: p.vcodec, acodec: p.acodec, bitrate: p.bitrate },
        ...(item.duration ? {} : { duration: p.duration }),
      });
    }
    return {
      direct: stream.canPlayDirect(item.ext, item.tech),
      canConvert: !!ffmpeg,
      duration: item.duration || 0,
      streamUrl: `${stream.SCHEME}://media/${encodeURIComponent(id)}`,
    };
  });
  ipcMain.handle('player:stop', () => stream.stopAll());
  ipcMain.handle('player:frame', (_e, id, t) => {
    const item = library.get(id);
    const ffmpeg = engine.ffmpegPath(settings.get());
    if (!item || !ffmpeg || item.type === 'audio') return null;
    return media.frameAt(ffmpeg, item.filePath, Number(t) || 0);
  });
  ipcMain.handle('library:removeMissing', () => {
    library.removeMissing();
    send('library:changed');
  });
}

/* ------------------------------------------------------------------ */
/* Lifecycle                                                           */
/* ------------------------------------------------------------------ */

/** Stashr's window needs no special permissions except full screen (player) and copying text to the clipboard. */
function lockDownSession() {
  const allowed = new Set(['fullscreen', 'clipboard-sanitized-write']);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => callback(allowed.has(permission)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));
}

function startApp() {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.whenReady().then(() => {
    lockDownSession();
    migrateFromFetchly();
    const dataDir = app.getPath('userData');
    settings = new JsonStore(path.join(dataDir, 'settings.json'), defaultSettings());
    http.applyProxy(settings.get().proxy).catch(() => {});
    // Moving from Fetchly: adopt the new brand color unless the user picked their own
    if ((settings.get().brandVersion || 1) < 2) {
      const s = settings.get();
      settings.patch({ brandVersion: 2, ...(s.accent === '#6366f1' ? { accent: '#10b981' } : {}) });
    }
    library = new Library(path.join(dataDir, 'library.json'), path.join(dataDir, 'thumbs'));
    stream.register(protocol, { lookup: (id) => library.get(id), ffmpegPath: () => engine.ffmpegPath(settings.get()) });
    // 1.3.1: browser cookies became opt-in for special cases only (they fail on most systems)
    if ((settings.get().brandVersion || 1) < 3) settings.patch({ brandVersion: 3, cookiesBrowser: 'none' });
    manager = new DownloadManager(() => settings.get(), {
      fallbackDirs: [path.join(app.getPath('videos'), 'Stashr'), path.join(app.getPath('home'), 'Stashr Downloads'), path.join(dataDir, 'Downloads')],
      updateEngine: async () => {
        if ((settings.get().ytdlpPath || '').trim()) return false;
        try {
          await (engineBusy || engine.install(() => {}));
          settings.patch({ lastEngineCheck: Date.now() });
          send('engine:progress', { state: 'done', silent: true, status: await engineStatus() });
          return true;
        } catch {
          return false;
        }
      },
    });
    wireManager();
    registerIpc();

    if (!isMac) Menu.setApplicationMenu(null);
    createWindow();
    win.webContents.once('did-finish-load', () => {
      maybeAutoUpdateEngine();
      maybeCheckAppUpdate();
      setTimeout(() => cacheThumbs(), 3000);
    });

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (!isMac) app.quit();
  });

  app.on('before-quit', () => {
    stream.stopAll();
    if (manager) manager.cancelAll();
    if (settings) settings.flush();
    if (library) library.flush();
  });
}

if (!app.requestSingleInstanceLock()) {
  // Another Stashr is already running; it will come to the front. Nothing else starts in this copy.
  app.quit();
} else {
  startApp();
}
