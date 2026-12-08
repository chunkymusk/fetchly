'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Library } = require('../src/main/library');
const { tmp } = require('./helpers');

function setup() {
  const dir = tmp('lib');
  const file = path.join(dir, 'clip.mp4');
  fs.writeFileSync(file, 'x'.repeat(10));
  const lib = new Library(path.join(dir, 'library.json'), path.join(dir, 'thumbs'));
  lib.add({ id: 'a', title: 'Clip', filePath: file, size: 1, favorite: false, watched: false, position: 0, addedAt: 1 });
  return { dir, file, lib };
}

test('only whitelisted fields can be edited', () => {
  const { lib } = setup();
  lib.update('a', { favorite: true, title: '  New title  ', filePath: '/etc/passwd', bogus: 1 });
  const item = lib.get('a');
  assert.equal(item.favorite, true);
  assert.equal(item.title, 'New title');
  assert.notEqual(item.filePath, '/etc/passwd');
  assert.equal('bogus' in item, false);
});

test('playback position is saved in place and not written to disk on every call', async () => {
  const { dir, lib } = setup();
  lib.flush();
  const stat0 = fs.statSync(path.join(dir, 'library.json')).mtimeMs;
  for (let t = 1; t <= 20; t++) lib.update('a', { position: t });
  assert.equal(lib.get('a').position, 20, 'the latest position is kept in memory');
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(fs.statSync(path.join(dir, 'library.json')).mtimeMs, stat0, 'no file rewrite within the throttle window');
  lib.flush();
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'library.json'), 'utf8'))[0].position, 20, 'flush (quit) still saves it');
});

test('listing reports missing files and remembers file checks briefly', () => {
  const { file, lib } = setup();
  assert.equal(lib.list()[0].missing, false);
  fs.rmSync(file);
  assert.equal(lib.list()[0].missing, false, 'a check made moments ago is reused');
  lib.fsCache.clear();
  assert.equal(lib.list()[0].missing, true);
});
