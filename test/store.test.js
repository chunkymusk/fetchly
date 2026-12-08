'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { JsonStore } = require('../src/main/store');
const { tmp } = require('./helpers');

const items = Array.from({ length: 3 }, (_, i) => ({ id: `id${i}`, title: `Video ${i}`, position: 120 * i }));

test('a damaged library file is restored from the backup and kept for inspection', () => {
  const file = path.join(tmp('store'), 'library.json');
  const a = new JsonStore(file, []);
  a.set(items); a.flush();
  a.lastBackup = 0;
  a.set([...items, { id: 'id3', title: 'Video 3' }]); a.flush(); // second write makes the backup
  fs.writeFileSync(file, '[{"id":"id0","title":"Vid'); // simulate a bad shutdown
  const b = new JsonStore(file, []);
  assert.equal(b.get().length, 3, 'the last good copy comes back');
  assert.ok(fs.readdirSync(path.dirname(file)).some((f) => f.includes('.corrupt-')), 'the damaged file is kept');
});

test('with no usable file the defaults are used and nothing throws', () => {
  const file = path.join(tmp('store'), 'settings.json');
  fs.writeFileSync(file, 'not json');
  const s = new JsonStore(file, { theme: 'system' });
  assert.equal(s.get().theme, 'system');
});

test('new default settings appear after an update (shallow merge)', () => {
  const file = path.join(tmp('store'), 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ theme: 'dark' }));
  const s = new JsonStore(file, { theme: 'system', checkAppUpdates: true });
  assert.deepEqual(s.get(), { theme: 'dark', checkAppUpdates: true });
});

test('a slow save never postpones a sooner one', async () => {
  const file = path.join(tmp('store'), 'x.json');
  const s = new JsonStore(file, []);
  s.set([1]); // queues a normal save in 250 ms
  s.touch(5000); // must not replace it
  await new Promise((r) => setTimeout(r, 450));
  assert.ok(fs.existsSync(file), 'the normal save still happened on time');
  s.flush();
});
