'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkForUpdate, isNewer, parseVersion, safeReleaseUrl } = require('../src/main/updates');

const reply = (body, ok = true, status = 200) => async () => ({ ok, status, json: async () => body });

test('versions compare numerically', () => {
  assert.ok(isNewer('1.10.0', '1.9.9'));
  assert.ok(isNewer('v2.0.0', '1.99.99'));
  assert.equal(isNewer('1.4.0', '1.4.0'), false);
  assert.equal(isNewer('1.3.9', '1.4.0'), false);
  assert.equal(isNewer('garbage', '1.4.0'), false);
  assert.equal(parseVersion('1.4'), null);
});

test('a newer release is reported with a link to the project’s own page', async () => {
  const r = await checkForUpdate('1.4.0', { fetchImpl: reply({ tag_name: 'v1.5.0', html_url: 'https://github.com/chunkymusk/fetchly/releases/tag/v1.5.0' }) });
  assert.equal(r.available, true);
  assert.equal(r.latest, '1.5.0');
  assert.match(r.url, /^https:\/\/github\.com\/chunkymusk\/fetchly\//);
});

test('a link pointing anywhere else is replaced by the project’s release page', () => {
  assert.equal(safeReleaseUrl('https://evil.example/x', 'v9.9.9'), 'https://github.com/chunkymusk/fetchly/releases/tag/v9.9.9');
});

test('same version, drafts and pre-releases report nothing', async () => {
  assert.equal((await checkForUpdate('1.4.0', { fetchImpl: reply({ tag_name: 'v1.4.0' }) })).available, false);
  assert.equal((await checkForUpdate('1.4.0', { fetchImpl: reply({ tag_name: 'v2.0.0', prerelease: true }) })).available, false);
  assert.equal((await checkForUpdate('1.4.0', { fetchImpl: reply({ tag_name: 'v2.0.0', draft: true }) })).available, false);
});

test('a server error is reported as an error', async () => {
  await assert.rejects(checkForUpdate('1.4.0', { fetchImpl: reply({}, false, 403) }), /403/);
});
