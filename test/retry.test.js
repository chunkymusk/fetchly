'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const os = require('os');
const fs = require('fs');
const engine = require('../src/main/engine');
const { DownloadManager } = require('../src/main/downloads');
const { tmp, settingsFor, launches } = require('./helpers');

const URL = 'https://www.youtube.com/watch?v=abc123';
let n = 0;

async function runDownload(err) {
  const count = path.join(os.tmpdir(), `stashr-count-${process.pid}-${n++}`);
  fs.rmSync(count, { force: true });
  process.env.COUNT_FILE = count;
  process.env.FAKE_ERR = err;
  let refreshes = 0;
  const mgr = new DownloadManager(() => settingsFor(tmp('dl')), { fallbackDirs: [], updateEngine: async () => { refreshes++; return true; } });
  const job = await new Promise((resolve) => {
    mgr.on('update', (j) => j.status === 'error' && resolve(j));
    mgr.add([{ url: URL, title: 't' }], { mode: 'video', quality: '1080', container: 'mp4' });
  });
  return { job, launches: launches(count), refreshes };
}

test('a 429 stops after one attempt and never hammers the site', async () => {
  const r = await runDownload('HTTP Error 429: Too Many Requests');
  assert.equal(r.launches, 1);
  assert.equal(r.refreshes, 0);
  assert.match(r.job.error, /limiting requests/i);
});

test('a bot check gives up after the cookie step (at most 2 attempts)', async () => {
  const r = await runDownload('Sign in to confirm you’re not a bot.');
  assert.ok(r.launches <= 2, `launched ${r.launches} times`);
  assert.equal(r.refreshes, 0);
  assert.match(r.job.error, /VPN/);
});

test('a removed video is not retried', async () => {
  const r = await runDownload('Video unavailable. This video has been removed by the uploader');
  assert.equal(r.launches, 1);
});

test('an unknown error still walks the recovery ladder, with one engine refresh', async () => {
  const r = await runDownload('Something odd happened');
  assert.ok(r.launches > 1 && r.launches <= 7, `launched ${r.launches} times`);
  assert.equal(r.refreshes, 1);
});

test('looking up a link stops early on a 429', async () => {
  const count = path.join(os.tmpdir(), `stashr-count-${process.pid}-info`);
  fs.rmSync(count, { force: true });
  process.env.COUNT_FILE = count;
  process.env.FAKE_ERR = 'HTTP Error 429: Too Many Requests';
  await assert.rejects(engine.getInfo(settingsFor(tmp('info')), URL), /limiting requests/i);
  assert.equal(launches(count), 1);
});
