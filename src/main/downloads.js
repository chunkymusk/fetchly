'use strict';
const { EventEmitter } = require('events');
const { spawn } = require('child_process');
const readline = require('readline');
const fs = require('fs');
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const engine = require('./engine');

const ACTIVE = new Set(['starting', 'downloading', 'processing']);
const FINISHED = new Set(['done', 'error', 'canceled']);

// Each failed attempt moves one step down this ladder before giving up.
const STRATEGIES = [
  { cookies: true }, // as configured
  { cookies: true, alt: true }, // other site clients
  { cookies: true, alt: true, simple: true }, // any format that works
];
const MAX_ATTEMPTS = 7;

/** True when a file can actually be created in `dir` (catches macOS privacy blocks too). */
function canWrite(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.stashr-write-test-${process.pid}`);
    fs.writeFileSync(probe, '');
    fs.rmSync(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Queue of yt-dlp jobs with a configurable number of parallel downloads.
 * Emits: 'update' (job), 'removed' (id), 'complete' (job)
 */
class DownloadManager extends EventEmitter {
  /**
   * @param getSettings   returns current settings
   * @param opts.fallbackDirs  folders to save into when the chosen one is blocked
   * @param opts.updateEngine  async () => boolean, refreshes yt-dlp (used once as a last resort)
   */
  constructor(getSettings, { fallbackDirs = [], updateEngine = null } = {}) {
    super();
    this.getSettings = getSettings;
    this.fallbackDirs = fallbackDirs;
    this.updateEngine = updateEngine;
    this.engineRefreshed = false;
    this.jobs = new Map();
    this.procs = new Map();
    this.lastEmit = new Map();
  }

  list() {
    return [...this.jobs.values()];
  }

  activeCount() {
    return this.list().filter((j) => ACTIVE.has(j.status)).length;
  }

  add(items, opts) {
    const settings = this.getSettings();
    const ids = [];
    for (const item of items) {
      const job = {
        id: crypto.randomUUID(),
        url: item.url,
        title: item.title || item.url,
        thumbnail: item.thumbnail || '',
        uploader: item.uploader || '',
        duration: item.duration || null,
        extractor: item.extractor || '',
        mode: opts.mode === 'audio' ? 'audio' : 'video',
        quality: String(opts.quality || settings.videoQuality || 'best'),
        container: opts.container || settings.videoContainer,
        audioFormat: opts.audioFormat || settings.audioFormat,
        dir: settings.downloadDir,
        status: 'queued',
        progress: 0,
        phase: '',
        speed: null,
        eta: null,
        total: null,
        error: '',
        filePath: '',
        createdAt: Date.now(),
      };
      this.jobs.set(job.id, job);
      ids.push(job.id);
      this.emitUpdate(job, true);
    }
    this.pump();
    return ids;
  }

  pump() {
    const { concurrency = 2 } = this.getSettings();
    let active = this.activeCount();
    for (const job of this.jobs.values()) {
      if (active >= Math.max(1, concurrency)) break;
      if (job.status === 'queued') {
        this.start(job);
        active++;
      }
    }
  }

  /** Switches the job to the first usable fallback folder. Returns false when there is none. */
  useFallbackDir(job) {
    const next = this.fallbackDirs.find((d) => d && path.resolve(d) !== path.resolve(job.dir) && canWrite(d));
    if (!next) return false;
    job.savedElsewhere = true;
    job.dir = next;
    return true;
  }

  start(job) {
    const settings = this.getSettings();
    if (!engine.isInstalled(settings)) {
      return this.fail(job, 'The download engine is still being set up. It will be ready in a moment — press Retry.');
    }
    if (!canWrite(job.dir) && !this.useFallbackDir(job)) {
      return this.fail(job, 'Stashr isn’t allowed to save to your download folder. Choose another folder in Settings → Downloads.', '', 'folder');
    }

    job.attempt = job.attempt || 0;
    job.level = job.level || 0;
    job.tempDir = path.join(os.tmpdir(), 'stashr', `${job.id}-${job.attempt}`);
    Object.assign(job, { status: 'starting', progress: 0, phase: '', error: '', speed: null, eta: null, filePath: '', plan: null, parts: {}, downloaded: 0 });
    this.emitUpdate(job, true);

    const base = STRATEGIES[Math.min(job.level, STRATEGIES.length - 1)];
    // First try starts from the lookup the user just did (no second request to the site).
    const infoFile = job.level === 0 && !job.freshLookup ? engine.cachedInfoFile(job.url) : null;
    job.usedInfo = !!infoFile;
    const strategy = { ...base, cookies: base.cookies && !job.noCookies, infoFile };
    const proc = spawn(engine.binaryPath(settings), engine.downloadArgs(job, settings, strategy), {
      windowsHide: true,
      env: engine.engineEnv(),
    });
    this.procs.set(job.id, proc);
    const errLines = [];

    readline.createInterface({ input: proc.stdout }).on('line', (line) => this.onLine(job, line));
    readline.createInterface({ input: proc.stderr }).on('line', (line) => {
      if (line.trim()) errLines.push(line);
      if (errLines.length > 40) errLines.shift();
    });

    proc.on('error', (err) => {
      this.procs.delete(job.id);
      this.fail(job, `Couldn’t start the download engine: ${err.message}`);
    });

    proc.on('close', (code) => {
      this.procs.delete(job.id);
      fs.rm(job.tempDir, { recursive: true, force: true }, () => {});
      if (job.canceling) {
        job.canceling = false;
        Object.assign(job, { status: 'canceled', speed: null, eta: null });
        this.emitUpdate(job, true);
      } else if (code === 0 && job.filePath) {
        let size = null;
        try {
          size = fs.statSync(job.filePath).size;
        } catch {
          /* ignore */
        }
        Object.assign(job, {
          status: 'done', progress: 1, total: size, speed: null, eta: null, finishedAt: Date.now(),
          note: job.savedElsewhere ? `Saved in ${job.dir} because your download folder was blocked` : '',
        });
        this.emitUpdate(job, true);
        this.emit('complete', job);
      } else if (job.status !== 'error') {
        this.recover(job, code, errLines);
        return;
      }
      this.pump();
    });
  }

  /** Decides how to try again after a failed attempt, or gives up with a clear message. */
  async recover(job, code, errLines) {
    const errLine = [...errLines].reverse().find((l) => l.startsWith('ERROR:')) || '';
    const all = errLines.join('\n');
    const kind = engine.classifyError(errLine || all);
    const giveUp = () =>
      this.fail(job, errLine ? engine.humanizeError(errLine) : `The download stopped unexpectedly (code ${code}).`, all, kind === 'permission' ? 'folder' : '');
    job.attempt = (job.attempt || 0) + 1;
    // Rate limits get worse with every retry; a bot check gets one more try with other clients.
    if (job.canceling || job.attempt >= MAX_ATTEMPTS || kind === 'fatal' || kind === 'ratelimit') return giveUp();
    if (kind === 'botcheck' && job.level >= 1) return giveUp();

    let note = '';
    if (job.usedInfo && !job.freshLookup) {
      // The saved lookup may have gone stale; look the link up again before anything else.
      job.freshLookup = true;
      job.attempt -= 1;
      note = '';
    } else if (kind === 'cookies' && !job.noCookies && engine.usesCookies(this.getSettings())) {
      job.noCookies = true;
      note = 'Couldn’t read browser cookies — continuing without them';
    } else if (kind === 'permission') {
      if (!this.useFallbackDir(job)) return giveUp();
      note = 'Your download folder is blocked — saving to another folder';
    } else if (kind === 'network') {
      if (job.attempt > 2) return giveUp();
      note = 'Connection dropped — retrying';
      await new Promise((r) => setTimeout(r, 4000));
    } else if (job.level < STRATEGIES.length - 1) {
      job.level += 1;
      note = `Trying another method (${job.level + 1} of ${STRATEGIES.length})`;
    } else if (!job.triedAlt && engine.alternateUrl(job.url)) {
      job.triedAlt = true;
      job.url = engine.alternateUrl(job.url);
      job.level = 0;
      note = 'Trying the site’s player link';
    } else if (this.updateEngine && !this.engineRefreshed && this.procs.size === 0) {
      // Sites change often; a fresh engine fixes most remaining failures.
      this.engineRefreshed = true;
      Object.assign(job, { status: 'starting', note: 'Updating the download engine and trying again' });
      this.emitUpdate(job, true);
      const ok = await this.updateEngine().catch(() => false);
      if (!ok) return giveUp();
      job.level = 0;
      note = 'Engine updated — trying again';
    } else {
      return giveUp();
    }
    if (job.canceling || job.status === 'canceled') return;
    job.note = note;
    this.start(job);
  }

  onLine(job, line) {
    if (line.startsWith(engine.PROGRESS_PREFIX)) {
      const [dl, total, estimate, speed, , vcodec, formatId] = line.slice(engine.PROGRESS_PREFIX.length).split('|');
      const d = num(dl);
      const t = num(total) || num(estimate);
      job.phase = job.mode === 'audio' ? 'audio' : vcodec === 'none' ? 'audio' : 'video';
      // Progress over the whole file: video and audio parts together, not one part at a time.
      const key = formatId && formatId !== 'NA' ? formatId : '_';
      job.parts = job.parts || {};
      job.parts[key] = { done: d || 0, total: t || (job.parts[key] && job.parts[key].total) || 0 };
      const plan = job.plan || {};
      const ids = new Set([...Object.keys(plan), ...Object.keys(job.parts)]);
      let all = 0;
      let got = 0;
      for (const id of ids) {
        const p = job.parts[id];
        all += (p && p.total) || plan[id] || 0;
        got += p ? Math.min(p.done, p.total || p.done) : 0;
      }
      job.total = all || t;
      job.downloaded = got;
      job.progress = job.total ? Math.min(1, got / job.total) : job.progress;
      job.speed = num(speed);
      job.eta = job.speed && job.total ? Math.max(0, (job.total - got) / job.speed) : null;
      const allDone = [...ids].every((id) => job.parts[id] && job.parts[id].total && job.parts[id].done >= job.parts[id].total);
      job.status = allDone ? 'processing' : 'downloading';
      this.emitUpdate(job, job.status === 'processing');
    } else if (line.startsWith(engine.PLAN_PREFIX)) {
      // "<video id>=<bytes>|<audio id>=<bytes>|<combined id>=<bytes>"; "NA" where a part doesn't exist
      const parts = line.slice(engine.PLAN_PREFIX.length).split('|').map((p) => p.split('='));
      const split = parts.slice(0, 2).filter(([id]) => id && id !== 'NA');
      const chosen = split.length ? split : parts.slice(2).filter(([id]) => id && id !== 'NA');
      job.plan = Object.fromEntries(chosen.map(([id, size]) => [id, num(size) || 0]));
    } else if (line.startsWith(engine.META_PREFIX)) {
      job.meta = engine.parseMetaLine(line);
    } else if (line.startsWith(engine.FILE_PREFIX)) {
      job.filePath = line.slice(engine.FILE_PREFIX.length).trim();
    }
  }

  fail(job, message, details = '', fix = '') {
    Object.assign(job, { status: 'error', error: message, details, fix, note: '', speed: null, eta: null });
    this.emitUpdate(job, true);
    this.pump();
  }

  emitUpdate(job, force = false) {
    const now = Date.now();
    if (!force && now - (this.lastEmit.get(job.id) || 0) < 150) return;
    this.lastEmit.set(job.id, now);
    this.emit('update', { ...job });
  }

  killProc(proc) {
    if (!proc || proc.exitCode != null) return;
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true });
    } else {
      proc.kill('SIGTERM');
    }
  }

  cancel(id) {
    const job = this.jobs.get(id);
    if (!job) return;
    const proc = this.procs.get(id);
    if (proc) {
      job.canceling = true;
      this.killProc(proc);
    } else if (job.status === 'queued') {
      job.status = 'canceled';
      this.emitUpdate(job, true);
    }
  }

  retry(id) {
    const job = this.jobs.get(id);
    if (!job || !FINISHED.has(job.status)) return;
    Object.assign(job, {
      status: 'queued', progress: 0, error: '', details: '', fix: '', note: '', filePath: '', meta: null,
      dir: this.getSettings().downloadDir, attempt: 0, level: 0, noCookies: false, savedElsewhere: false,
    });
    this.engineRefreshed = false;
    this.emitUpdate(job, true);
    this.pump();
  }

  remove(id) {
    const job = this.jobs.get(id);
    if (!job) return;
    if (ACTIVE.has(job.status)) this.cancel(id);
    this.jobs.delete(id);
    this.lastEmit.delete(id);
    this.emit('removed', id);
  }

  clearFinished() {
    for (const job of this.list()) if (FINISHED.has(job.status)) this.remove(job.id);
  }

  cancelAll() {
    for (const [id] of this.procs) this.cancel(id);
  }
}

module.exports = { DownloadManager };
