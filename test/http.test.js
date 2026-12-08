'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { proxyRulesFrom } = require('../src/main/http');

test('proxy settings become Chromium proxy rules only when well-formed', () => {
  assert.equal(proxyRulesFrom('socks5://127.0.0.1:1080'), 'socks5://127.0.0.1:1080');
  assert.equal(proxyRulesFrom('http://proxy.local:8080'), 'http://proxy.local:8080');
  assert.equal(proxyRulesFrom('socks4a://h:1'), 'socks4a://h:1');
  assert.equal(proxyRulesFrom(''), null);
  assert.equal(proxyRulesFrom('ftp://h:1'), null);
  assert.equal(proxyRulesFrom('http://user:pw@h:1'), null);
});
