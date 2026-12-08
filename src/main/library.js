'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { JsonStore } = require('./store');
const media = require('./media');

const EDITABLE = ['title', 'favorite', 'watched', 'position', 'lastPlayedAt'];
const FS_CACHE_MS = 3000;
// Changes that happen every few seconds during playback; saved less often than edits.
const FREQUENT = new Set(['position', 'lastPlayedAt']);
const samePath = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

/** Persistent list of downloaded (and imported) media, with offline thumbnails. */
class Library {
  constructor(file, thumbDir) {
    this.store = new JsonStore(file, []);
    this.thumbDir = thumbDir;
    this.fsCache = new Map();
  }

  /** File checks are remembered for a few seconds so a busy library doesn't re-check every file on every refresh. */
  fileInfo(file) {
    const now = Date.now();
    const hit = this.fsCache.get(file);
    if (hit && now - hit.at < FS_CACHE_MS) return hit;
    let info = { at: now, exists: false, size: null };
    try {
      const st = fs.statSync(file);
      info = { at: now, exists: st.isFile(), size: st.size };
    } catch {
      /* missing */
    }
    this.fsCache.set(file, info);
    return info;
  }

  list() {
    return this.store.get().map((item) => {
      const f = this.fileInfo(item.filePath);
      const size = f.exists ? f.size : item.size;
      let thumbUrl = item.thumbnail || '';
      if (item.thumbFile && this.fileInfo(item.thumbFile).exists) thumbUrl = pathToFileURL(item.thumbFile).href;
      return {
        ...item,
        size,
        missing: !f.exists,
        thumbUrl,
        fileUrl: f.exists ? pathToFileURL(item.filePath).href : '',
      };
    });
  }

  get(id) {
    return this.store.get().find((i) => i.id === id);
  }

  has(filePath) {
    return this.store.get().some((i) => samePath(i.filePath, filePath));
  }

  add(entry) {
    const rest = this.store.get().filter((i) => !samePath(i.filePath, entry.filePath) && i.id !== entry.id);
    this.store.set([entry, ...rest]);
    return entry;
  }

  addFromJob(job) {
    return this.add({
      id: job.id,
      url: job.url,
      title: job.title,
      thumbnail: job.thumbnail,
      uploader: job.uploader,
      duration: job.duration,
      extractor: job.extractor,
      type: job.mode === 'audio' ? 'audio' : 'video',
      quality: job.mode === 'audio' ? job.audioFormat : job.quality,
      ext: path.extname(job.filePath).slice(1).toLowerCase(),
      filePath: job.filePath,
      size: job.total,
      addedAt: Date.now(),
      favorite: false,
      watched: false,
      position: 0,
      ...(job.meta ? { meta: job.meta } : {}),
    });
  }

  /** Stores details fetched later (description, views, tech info...). */
  setFields(id, fields) {
    this.store.set(this.store.get().map((i) => (i.id === id ? { ...i, ...fields } : i)));
    return this.get(id);
  }

  update(id, patch) {
    const clean = {};
    for (const k of EDITABLE) if (patch && k in patch) clean[k] = patch[k];
    if (typeof clean.title === 'string') clean.title = clean.title.trim().slice(0, 300) || undefined;
    if (clean.title === undefined) delete clean.title;
    const keys = Object.keys(clean);
    if (keys.length && keys.every((k) => FREQUENT.has(k))) {
      // Playback position: edit in place and save at most every few seconds instead of rewriting the file each time.
      const item = this.get(id);
      if (item) {
        Object.assign(item, clean);
        this.store.touch(5000);
      }
      return item;
    }
    this.store.set(this.store.get().map((i) => (i.id === id ? { ...i, ...clean } : i)));
    return this.get(id);
  }

  remove(id) {
    const item = this.get(id);
    if (item && item.thumbFile) fs.rm(item.thumbFile, { force: true }, () => {});
    this.store.set(this.store.get().filter((i) => i.id !== id));
  }

  removeMissing() {
    for (const i of this.store.get()) if (!fs.existsSync(i.filePath)) this.remove(i.id);
  }

  /** Saves a thumbnail locally for every item that lacks one. Returns how many were added. */
  async cacheThumbs(ffmpeg, ids) {
    let added = 0;
    const items = this.store.get().filter((i) => (!ids || ids.includes(i.id)) && !(i.thumbFile && fs.existsSync(i.thumbFile)));
    for (const item of items) {
      const dest = path.join(this.thumbDir, item.id);
      let file = await media.cacheRemoteThumb(item.thumbnail, dest);
      if (!file && ffmpeg && fs.existsSync(item.filePath)) {
        file = await media.extractThumb(ffmpeg, item.filePath, dest, await media.probe(ffmpeg, item.filePath));
      }
      if (file) {
        this.store.set(this.store.get().map((i) => (i.id === item.id ? { ...i, thumbFile: file } : i)));
        added++;
      }
    }
    return added;
  }

  /** Reads resolution/codecs of local files that haven't been checked yet. */
  async probeMissing(ffmpeg, ids) {
    let n = 0;
    const items = this.store.get().filter((i) => (!ids || ids.includes(i.id)) && !i.tech && fs.existsSync(i.filePath));
    for (const item of items) {
      const p = await media.probe(ffmpeg, item.filePath);
      this.setFields(item.id, { tech: { width: p.width, height: p.height, fps: p.fps, vcodec: p.vcodec, acodec: p.acodec, bitrate: p.bitrate } });
      n++;
    }
    return n;
  }

  /** Imports media files from a folder that aren't in the library yet. */
  async scanFolder(dir, ffmpeg, onProgress) {
    const files = media.listMediaFiles(dir).filter((f) => !this.has(f));
    let added = 0;
    for (const [n, file] of files.entries()) {
      if (onProgress) onProgress({ done: n, total: files.length });
      const ext = path.extname(file).slice(1).toLowerCase();
      const info = ffmpeg ? await media.probe(ffmpeg, file) : { duration: null, hasVideo: media.VIDEO_EXT.includes(ext) };
      const id = crypto.randomUUID();
      let size = null;
      let addedAt = Date.now();
      try {
        const st = fs.statSync(file);
        size = st.size;
        addedAt = st.mtimeMs;
      } catch {
        continue;
      }
      const thumbFile = ffmpeg ? await media.extractThumb(ffmpeg, file, path.join(this.thumbDir, id), info) : null;
      const title = path
        .basename(file, path.extname(file))
        .replace(/\s*\[[A-Za-z0-9_-]{6,}\]$/, '')
        .trim();
      this.add({
        id, url: '', title, thumbnail: '', thumbFile, uploader: '', duration: info.duration, extractor: '',
        type: info.hasVideo ? 'video' : 'audio', quality: '', ext, filePath: file, size, addedAt,
        favorite: false, watched: false, position: 0, imported: true,
      });
      added++;
    }
    return added;
  }

  flush() {
    this.store.flush();
  }
}

module.exports = { Library };
