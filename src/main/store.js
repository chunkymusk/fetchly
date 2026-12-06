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
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (Array.isArray(this.defaults)) return Array.isArray(raw) ? raw : [];
      return { ...this.defaults, ...(raw && typeof raw === 'object' ? raw : {}) };
    } catch {
      return structuredClone(this.defaults);
    }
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

  scheduleSave() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 250);
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      fs.renameSync(tmp, this.file);
    } catch (err) {
      console.error('[store] failed to save', this.file, err);
    }
  }
}

module.exports = { JsonStore };
