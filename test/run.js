'use strict';
// Runs every test/*.test.js with Node's built-in test runner. (Listing the files here avoids shell
// wildcards, which Windows' command prompt doesn't expand.)
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const files = fs.readdirSync(__dirname).filter((f) => f.endsWith('.test.js')).map((f) => path.join(__dirname, f));
const res = spawnSync(process.execPath, ['--test', '--require', path.join(__dirname, 'setup.js'), ...files], { stdio: 'inherit' });
process.exit(res.status === null ? 1 : res.status);
