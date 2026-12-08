'use strict';
/**
 * Network access for the main process. It goes through Electron's `net` module so it follows the
 * proxy chosen in Settings, which Node's global fetch ignores.
 */
const { net, session } = require('electron');

/** Turns the Settings proxy (e.g. socks5://127.0.0.1:1080) into Chromium proxy rules, or null for none. */
function proxyRulesFrom(value) {
  const v = String(value || '').trim();
  return /^(https?|socks(4a?|5h?)):\/\/[^/\s@]+$/i.test(v) ? v : null; // credentials in the URL are not supported here
}

async function applyProxy(value) {
  const rules = proxyRulesFrom(value);
  await session.defaultSession.setProxy(rules ? { proxyRules: rules } : { mode: 'system' });
}

const fetch = (url, opts) => net.fetch(url, opts);

module.exports = { fetch, applyProxy, proxyRulesFrom };
