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

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Queue of yt-dlp jobs with a configurable number of parallel downloads.
 * Emits: 'update' (job), 'removed' (id), 'complete' (job)
 */
class DownloadManager extends EventEmitter {
  constructor(getSettings) {
    super();
    this.getSettings = getSettings;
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

  start(job) {
    const settings = this.getSettings();
    if (!engine.isInstalled(settings)) {
      return this.fail(job, 'The download engine isn’t installed yet. Open Settings → Download engine.');
    }
    try {
      fs.mkdirSync(job.dir, { recursive: true });
    } catch (err) {
      return this.fail(job, `Can’t write to the download folder: ${err.message}`);
    }

    job.tempDir = path.join(os.tmpdir(), 'stashr', job.id);
    Object.assign(job, { status: 'starting', progress: 0, phase: '', error: '', speed: null, eta: null });
    this.emitUpdate(job, true);

    const proc = spawn(engine.binaryPath(settings), engine.downloadArgs(job, settings), {
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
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
        Object.assign(job, { status: 'done', progress: 1, total: size, speed: null, eta: null, finishedAt: Date.now() });
        this.emitUpdate(job, true);
        this.emit('complete', job);
      } else if (job.status !== 'error') {
        const errLine = [...errLines].reverse().find((l) => l.startsWith('ERROR:'));
        this.fail(job, errLine ? engine.humanizeError(errLine) : `Download failed (exit code ${code}).`, errLines.join('\n'));
        return;
      }
      this.pump();
    });
  }

  onLine(job, line) {
    if (line.startsWith(engine.PROGRESS_PREFIX)) {
      const [dl, total, estimate, speed, eta, vcodec] = line.slice(engine.PROGRESS_PREFIX.length).split('|');
      const d = num(dl);
      const t = num(total) || num(estimate);
      job.phase = job.mode === 'audio' ? 'audio' : vcodec === 'none' ? 'audio' : 'video';
      job.progress = d != null && t ? Math.min(1, d / t) : job.progress;
      job.total = t;
      job.speed = num(speed);
      job.eta = num(eta);
      job.status = job.progress >= 1 ? 'processing' : 'downloading';
      this.emitUpdate(job, job.status === 'processing');
    } else if (line.startsWith(engine.META_PREFIX)) {
      job.meta = engine.parseMetaLine(line);
    } else if (line.startsWith(engine.FILE_PREFIX)) {
      job.filePath = line.slice(engine.FILE_PREFIX.length).trim();
    }
  }

  fail(job, message, details = '') {
    Object.assign(job, { status: 'error', error: message, details, speed: null, eta: null });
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
    Object.assign(job, { status: 'queued', progress: 0, error: '', details: '', filePath: '', meta: null, dir: this.getSettings().downloadDir });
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
