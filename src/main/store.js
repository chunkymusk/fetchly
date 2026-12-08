'use strict';
const fs = require('fs');
const path = require('path');

/**
 * Tiny JSON-file store with debounced, atomic writes.
 * Object defaults are shallow-merged so new settings appear automatically after updates.
 */
class JsonStore {
  constructor(file, defaults) {
    this.file = file;
    this.defaults = defaults;
    this.timer = null;
    this.data = this.load();
  }

  load() {
    for (const candidate of [this.file, `${this.file}.bak`]) {
      let text;
      try {
        text = fs.readFileSync(candidate, 'utf8');
      } catch {
        continue; // missing: try the backup, then the defaults
      }
      try {
        const raw = JSON.parse(text);
        if (candidate !== this.file) console.error('[store] restored from backup:', this.file);
        if (Array.isArray(this.defaults)) return Array.isArray(raw) ? raw : [];
        return { ...this.defaults, ...(raw && typeof raw === 'object' ? raw : {}) };
      } catch {
        // Damaged file: keep it for inspection instead of silently overwriting it later.
        try {
          fs.renameSync(candidate, `${candidate}.corrupt-${Date.now()}`);
        } catch {
          /* best effort */
        }
      }
    }
    return structuredClone(this.defaults);
  }

  get() {
    return this.data;
  }

  set(next) {
    this.data = next;
    this.scheduleSave();
    return this.data;
  }

  patch(partial) {
    return this.set({ ...this.data, ...partial });
  }

  /**
   * Queues a write. Ordinary changes are debounced (250 ms). A slow save (e.g. a playback position,
   * which changes every few seconds) never delays or replaces a sooner one already queued.
   */
  scheduleSave(delay = 250) {
    const due = Date.now() + delay;
    if (delay > 250 && this.timer && this.due && this.due <= due) return;
    clearTimeout(this.timer);
    this.due = due;
    this.timer = setTimeout(() => this.flush(), delay);
  }

  /** Marks the data as changed in place (the caller already edited it) and saves after `delay` ms. */
  touch(delay = 5000) {
    this.scheduleSave(delay);
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    this.due = 0;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      // Keep the previous good copy (at most once a minute) so a damaged file can be recovered.
      if (Date.now() - (this.lastBackup || 0) > 60000 && fs.existsSync(this.file)) {
        try {
          fs.copyFileSync(this.file, `${this.file}.bak`);
          this.lastBackup = Date.now();
        } catch {
          /* best effort */
        }
      }
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      fs.renameSync(tmp, this.file);
    } catch (err) {
      console.error('[store] failed to save', this.file, err);
    }
  }
}

module.exports = { JsonStore };
