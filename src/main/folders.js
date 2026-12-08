'use strict';
const path = require('path');

const samePathish = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/**
 * Decides whether the window may ask to open a folder. Only folders Stashr itself knows about qualify:
 * the download and data folders, the fallback save folders, and folders that already hold a library or
 * download file. Anything else is refused, so a page can't make the app create or open arbitrary places.
 *
 * @param {string} dir
 * @param {{ folders: string[], files: string[] }} known
 */
function isKnownFolder(dir, { folders = [], files = [] } = {}) {
  let target;
  try {
    target = path.resolve(String(dir));
  } catch {
    return false;
  }
  if (folders.some((f) => f && samePathish(f, target))) return true;
  return files.some((f) => f && samePathish(path.dirname(f), target));
}

module.exports = { isKnownFolder, samePathish };
