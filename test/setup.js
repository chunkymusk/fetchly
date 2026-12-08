'use strict';
// Lets the main-process modules run under plain Node by standing in for the `electron` module.
// Each test run gets its own temporary data folder.
const Module = require('module');
const os = require('os');
const path = require('path');
const fs = require('fs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stashr-test-'));
const electron = {
  app: { getPath: (name) => path.join(root, name), isPackaged: false, getVersion: () => '1.4.0' },
  net: { fetch: (...args) => fetch(...args) },
  session: { defaultSession: { setProxy: async () => {} } },
};

const load = Module._load;
Module._load = function patched(request, parent, isMain) {
  return request === 'electron' ? electron : load.call(this, request, parent, isMain);
};
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
