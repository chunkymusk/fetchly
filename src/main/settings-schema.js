'use strict';
const fs = require('fs');
const path = require('path');

/**
 * Validation for settings that arrive from the window (settings:set).
 *
 * The window is the least-trusted part of the app: it renders text from web pages. A bug there
 * must not be able to point Stashr at an arbitrary program or an odd value, so every key is
 * checked against its expected type and range here, in the main process.
 */

const oneOf = (...allowed) => (v) => (allowed.includes(v) ? { value: v } : { error: `must be one of: ${allowed.join(', ')}` });
const bool = (v) => (typeof v === 'boolean' ? { value: v } : { error: 'must be on or off' });
const text = (max, pattern) => (v) => {
  if (typeof v !== 'string') return { error: 'must be text' };
  const t = v.trim();
  if (t.length > max) return { error: `is too long (limit ${max} characters)` };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(t)) return { error: 'contains control characters' };
  if (pattern && t && !pattern.test(t)) return { error: 'has an unexpected format' };
  return { value: t };
};

function filenameTemplate(v) {
  const r = text(200)(v);
  if (r.error) return r;
  const t = r.value;
  // At least one field besides the extension, or every download would get the same file name.
  if (!/%\(.+?\)s/.test(t.replace(/%\(ext\)s/g, ''))) return { error: 'needs at least one field, like %(title)s' };
  if (!/\.%\(ext\)s$/.test(t)) return { error: 'must end with .%(ext)s' };
  // The pattern may create sub-folders (e.g. %(uploader)s/%(title)s) but never leave the download folder.
  if (/^([/\\]|[A-Za-z]:)/.test(t) || t.split(/[/\\]/).includes('..')) return { error: 'must stay inside the download folder' };
  return { value: t };
}

function absoluteFolder(v) {
  const r = text(1024)(v);
  if (r.error) return r;
  if (!r.value || !path.isAbsolute(r.value)) return { error: 'must be a full folder path' };
  return { value: path.normalize(r.value) };
}

/** A program path is accepted only if it was chosen in the native file dialog (or is already saved). */
function programPath(v, ctx, key) {
  const r = text(1024)(v);
  if (r.error) return r;
  if (r.value === '') return { value: '' };
  if (r.value === String(ctx.current[key] || '')) return { value: r.value };
  if (!ctx.pickedFiles || !ctx.pickedFiles.has(r.value)) return { error: 'must be chosen with the Choose button' };
  try {
    if (!fs.statSync(r.value).isFile()) return { error: 'is not a file' };
  } catch {
    return { error: 'was not found' };
  }
  return { value: r.value };
}

const RULES = {
  theme: oneOf('system', 'light', 'dark'),
  accent: text(7, /^#[0-9a-fA-F]{6}$/),
  density: oneOf('comfortable', 'compact'),
  libraryView: oneOf('grid', 'list'),
  cardSize: oneOf('small', 'medium', 'large'),
  hardwareDecode: bool,
  resumePlayback: bool,
  autoplayNext: bool,

  downloadDir: absoluteFolder,
  mode: oneOf('video', 'audio'),
  videoQuality: oneOf('best', '2160', '1440', '1080', '720', '480', '360'),
  videoContainer: oneOf('mp4', 'mkv', 'webm'),
  videoCodec: oneOf('efficient', 'compatible'),
  audioFormat: oneOf('mp3', 'm4a', 'opus', 'flac', 'wav'),
  audioQuality: (v) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= 0 && n <= 10 ? { value: String(n) } : { error: 'must be a whole number from 0 to 10' };
  },
  filenameTemplate,
  concurrency: (v) => {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? { value: Math.min(6, Math.max(1, n)) } : { error: 'must be a number from 1 to 6' };
  },

  embedThumbnail: bool,
  embedMetadata: bool,
  embedChapters: bool,
  subtitles: bool,
  subLangs: text(100, /^[A-Za-z0-9_.*,-]+$/),
  sponsorblock: bool,

  rateLimit: text(12, /^\d+(\.\d+)?[KMG]?$/i),
  proxy: text(300, /^(https?|socks4a?|socks5h?):\/\/\S+$/i),
  cookiesBrowser: oneOf('none', 'chrome', 'edge', 'firefox', 'brave', 'opera', 'vivaldi', 'safari'),

  clipboardWatch: bool,
  notifications: bool,
  checkAppUpdates: bool,

  autoUpdateEngine: bool,
  ytdlpPath: (v, ctx) => programPath(v, ctx, 'ytdlpPath'),
  ffmpegPath: (v, ctx) => programPath(v, ctx, 'ffmpegPath'),
  // lastEngineCheck, windowBounds and brandVersion are managed by the app itself, not by the window.
};

/**
 * @param {object} patch   values from the window
 * @param {object} ctx     { current: saved settings, pickedFiles: Set of paths chosen in the file dialog }
 * @returns {{ clean: object, problems: string[] }}
 */
function sanitizeSettings(patch, ctx = {}) {
  const clean = {};
  const problems = [];
  const input = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};
  const full = { current: {}, ...ctx };
  for (const [key, value] of Object.entries(input)) {
    const rule = Object.prototype.hasOwnProperty.call(RULES, key) ? RULES[key] : null;
    if (!rule) continue; // unknown or app-managed keys are ignored
    const res = rule(value, full, key);
    if (res.error) problems.push(`“${key}” ${res.error}`);
    else clean[key] = res.value;
  }
  return { clean, problems };
}

module.exports = { sanitizeSettings, RULES };
