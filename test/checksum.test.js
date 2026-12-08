'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const crypto = require('crypto');
const engine = require('../src/main/engine');

const asset = { linux: 'yt-dlp_linux', darwin: 'yt-dlp_macos', win32: 'yt-dlp.exe' }[process.platform];
const good = Buffer.from('#!/bin/sh\necho 2026.12.06\n'.repeat(2000));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

let mode = 'good';
const server = http.createServer((req, res) => {
  if (req.url.endsWith('/SHA2-256SUMS')) {
    if (mode === 'no-sums') { res.writeHead(404); return res.end(); }
    if (mode === 'no-entry') return res.end(`${sha(good)}  some-other-file\n`);
    return res.end(`${sha(good)}  ${asset}\n${'0'.repeat(64)} *yt-dlp.tar.gz\n`);
  }
  if (req.url.endsWith(`/${asset}`)) return res.end(mode === 'tampered' ? Buffer.concat([good, Buffer.from('evil')]) : good);
  res.writeHead(404);
  res.end();
});

let base;
test.before(async () => {
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

const dest = () => engine.managedPath();
const attempt = async (m) => {
  mode = m;
  try { await engine.install(null, { baseUrl: base }); return { ok: true }; } catch (e) { return { ok: false, msg: e.message }; }
};
test.beforeEach(() => fs.rmSync(require('path').dirname(dest()), { recursive: true, force: true }));

test('parseSha256Sums reads text and binary lines, lowercases, and returns null for unknown files', () => {
  const sums = `${'a'.repeat(64)}  yt-dlp\n${'B'.repeat(64)} *yt-dlp.exe\nnot a line\n`;
  assert.equal(engine.parseSha256Sums(sums, 'yt-dlp'), 'a'.repeat(64));
  assert.equal(engine.parseSha256Sums(sums, 'yt-dlp.exe'), 'b'.repeat(64));
  assert.equal(engine.parseSha256Sums(sums, 'nope'), null);
});

test('a download that matches its checksum is installed', async () => {
  const r = await attempt('good');
  assert.ok(r.ok);
  assert.equal(sha(fs.readFileSync(dest())), sha(good));
});

test('a tampered binary is rejected and nothing is left behind', async () => {
  const r = await attempt('tampered');
  assert.equal(r.ok, false);
  assert.match(r.msg, /integrity/);
  assert.equal(fs.existsSync(dest()), false);
  assert.equal(fs.existsSync(`${dest()}.download`), false);
});

test('a missing checksum entry is rejected', async () => {
  const r = await attempt('no-entry');
  assert.equal(r.ok, false);
  assert.match(r.msg, /did not list a checksum/);
  assert.equal(fs.existsSync(dest()), false);
});

test('an unreachable checksum file is rejected (fails closed)', async () => {
  const r = await attempt('no-sums');
  assert.equal(r.ok, false);
  assert.match(r.msg, /checksum/);
  assert.equal(fs.existsSync(dest()), false);
});
