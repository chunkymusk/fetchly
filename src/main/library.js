'use strict';
const fs = require('fs');
const path = require('path');
const { JsonStore } = require('./store');

/** Persistent list of finished downloads. */
class Library {
  constructor(file) {
    this.store = new JsonStore(file, []);
  }

  list() {
    return this.store.get().map((item) => {
      let exists = false;
      let size = item.size;
      try {
        const st = fs.statSync(item.filePath);
        exists = st.isFile();
        size = st.size;
      } catch {
        /* missing */
      }
      return { ...item, size, missing: !exists };
    });
  }

  get(id) {
    return this.store.get().find((i) => i.id === id);
  }

  addFromJob(job) {
    const ext = path.extname(job.filePath).slice(1).toLowerCase();
    const entry = {
      id: job.id,
      url: job.url,
      title: job.title,
      thumbnail: job.thumbnail,
      uploader: job.uploader,
      duration: job.duration,
      extractor: job.extractor,
      type: job.mode === 'audio' ? 'audio' : 'video',
      quality: job.mode === 'audio' ? job.audioFormat : job.quality,
      ext,
      filePath: job.filePath,
      size: job.total,
      addedAt: Date.now(),
    };
    // Re-downloading the same file replaces the old entry
    const rest = this.store.get().filter((i) => i.filePath !== entry.filePath && i.id !== entry.id);
    this.store.set([entry, ...rest]);
    return entry;
  }

  remove(id) {
    this.store.set(this.store.get().filter((i) => i.id !== id));
  }

  removeMissing() {
    const keep = this.store.get().filter((i) => fs.existsSync(i.filePath));
    this.store.set(keep);
  }

  flush() {
    this.store.flush();
  }
}

module.exports = { Library };
