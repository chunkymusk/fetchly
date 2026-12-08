'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { isKnownFolder } = require('../src/main/folders');

const known = {
  folders: [path.resolve('/home/me/Downloads/Stashr'), path.resolve('/home/me/.config/Stashr')],
  files: [path.resolve('/media/videos/clip.mp4')],
};

test('Stashr folders and folders holding known files can be opened', () => {
  assert.ok(isKnownFolder('/home/me/Downloads/Stashr', known));
  assert.ok(isKnownFolder('/home/me/.config/Stashr', known));
  assert.ok(isKnownFolder('/media/videos', known));
});

test('anything else is refused, including parents and look-alikes', () => {
  assert.equal(isKnownFolder('/', known), false);
  assert.equal(isKnownFolder('/etc', known), false);
  assert.equal(isKnownFolder('/home/me', known), false);
  assert.equal(isKnownFolder('/home/me/Downloads/Stashr/../../.ssh', known), false);
  assert.equal(isKnownFolder('/home/me/Downloads/StashrEvil', known), false);
  assert.equal(isKnownFolder(undefined, known), false);
});
