'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { sanitizeSettings } = require('../src/main/settings-schema');
const { defaultSettings } = require('../src/main/defaults');
const { tmp } = require('./helpers');

const run = (patch, extra = {}) => sanitizeSettings(patch, { current: defaultSettings(), pickedFiles: new Set(), ...extra });

test('every key the settings screen offers is understood by the validator', () => {
  const managed = new Set(['lastEngineCheck', 'windowBounds', 'lastAppUpdateCheck', 'brandVersion']);
  for (const [key, value] of Object.entries(defaultSettings())) {
    if (managed.has(key)) continue;
    const { clean, problems } = run({ [key]: value });
    assert.deepEqual(problems, [], `default for ${key} should be valid`);
    assert.ok(key in clean, `${key} should be accepted`);
  }
});

test('unknown and app-managed keys are ignored', () => {
  const { clean, problems } = run({ evil: 1, windowBounds: { x: 1 }, lastEngineCheck: 5, brandVersion: 9 });
  assert.deepEqual(clean, {});
  assert.deepEqual(problems, []);
});

test('wrong types and out-of-range values are refused', () => {
  assert.match(run({ theme: 'neon' }).problems[0], /theme/);
  assert.match(run({ notifications: 'yes' }).problems[0], /notifications/);
  assert.match(run({ accent: 'red' }).problems[0], /accent/);
  assert.match(run({ audioQuality: '99' }).problems[0], /audioQuality/);
  assert.match(run({ cookiesBrowser: 'internet-explorer' }).problems[0], /cookiesBrowser/);
  assert.match(run({ proxy: 'ftp://example.com' }).problems[0], /proxy/);
  assert.match(run({ rateLimit: 'fast' }).problems[0], /rateLimit/);
  assert.match(run({ theme: { toString: () => 'dark' } }).problems[0], /theme/);
});

test('concurrency is clamped to 1–6', () => {
  assert.equal(run({ concurrency: 99 }).clean.concurrency, 6);
  assert.equal(run({ concurrency: -4 }).clean.concurrency, 1);
  assert.equal(run({ concurrency: '3' }).clean.concurrency, 3);
});

test('file name patterns cannot escape the download folder', () => {
  assert.equal(run({ filenameTemplate: '%(uploader)s/%(title)s.%(ext)s' }).problems.length, 0);
  assert.equal(run({ filenameTemplate: '../%(title)s.%(ext)s' }).problems.length, 1);
  assert.equal(run({ filenameTemplate: '/etc/%(title)s.%(ext)s' }).problems.length, 1);
  assert.equal(run({ filenameTemplate: 'C:\\x\\%(title)s.%(ext)s' }).problems.length, 1);
  assert.equal(run({ filenameTemplate: 'plain.%(ext)s' }).problems.length, 1); // no field
});

test('the download folder must be a full path', () => {
  assert.equal(run({ downloadDir: 'relative/folder' }).problems.length, 1);
  assert.equal(run({ downloadDir: path.join(tmp('dl'), 'Stashr') }).problems.length, 0);
});

test('the yt-dlp path can only be set from the file dialog', () => {
  const real = path.join(tmp('bin'), 'yt-dlp');
  fs.writeFileSync(real, '#!/bin/sh\n');
  assert.match(run({ ytdlpPath: real }).problems[0], /Choose button/); // typed or injected
  assert.deepEqual(run({ ytdlpPath: real }, { pickedFiles: new Set([real]) }).clean, { ytdlpPath: real }); // picked
  assert.deepEqual(run({ ytdlpPath: '' }).clean, { ytdlpPath: '' }); // back to built-in is always allowed
  assert.deepEqual(run({ ytdlpPath: real }, { current: { ytdlpPath: real } }).clean, { ytdlpPath: real }); // already saved
  assert.match(run({ ytdlpPath: '/nope/missing' }, { pickedFiles: new Set(['/nope/missing']) }).problems[0], /not found/);
});

test('control characters are refused', () => {
  assert.equal(run({ subLangs: 'en\nfr' }).problems.length, 1);
});
