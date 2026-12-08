'use strict';
/**
 * "Is there a newer Stashr?" check. It only looks and tells; it never downloads or installs anything,
 * so it works for the unsigned Mac build too. The request goes to GitHub's public releases API.
 */
const http = require('./http');

const RELEASES_API = 'https://api.github.com/repos/chunkymusk/fetchly/releases/latest';
const RELEASES_PAGE_PREFIX = 'https://github.com/chunkymusk/fetchly/';

/** "v1.4.0" → [1, 4, 0]; anything that isn't a plain numeric version → null. */
function parseVersion(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(String(v || '').trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** True when `latest` is a higher version than `current`. */
function isNewer(latest, current) {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

/** Only links to this project's own releases are ever offered to the user. */
function safeReleaseUrl(url, tag) {
  const u = String(url || '');
  return u.startsWith(RELEASES_PAGE_PREFIX) ? u : `${RELEASES_PAGE_PREFIX}releases/tag/${encodeURIComponent(tag)}`;
}

async function checkForUpdate(currentVersion, { fetchImpl = http.fetch, api = RELEASES_API } = {}) {
  const res = await fetchImpl(api, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Stashr-update-check' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`The update server answered ${res.status}.`);
  const body = await res.json();
  const tag = String(body.tag_name || '');
  if (body.draft || body.prerelease || !parseVersion(tag)) return { available: false, current: currentVersion };
  const available = isNewer(tag, currentVersion);
  return {
    available,
    current: currentVersion,
    latest: tag.replace(/^v/, ''),
    url: available ? safeReleaseUrl(body.html_url, tag) : '',
  };
}

module.exports = { checkForUpdate, isNewer, parseVersion, safeReleaseUrl };
