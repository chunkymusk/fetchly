'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

const EVENTS = new Set(['downloads:update', 'downloads:removed', 'library:changed', 'library:scan', 'engine:progress', 'app:play', 'app:update']);

contextBridge.exposeInMainWorld('api', {
  isMock: false,
  appInfo: invoke('app:info'),
  relaunch: invoke('app:relaunch'),
  diagnose: invoke('app:diagnose'),
  uninstall: invoke('app:uninstall'),
  checkAppUpdate: invoke('app:checkUpdate'),

  getSettings: invoke('settings:get'),
  setSettings: invoke('settings:set'),
  resetSettings: invoke('settings:reset'),

  chooseFolder: invoke('dialog:chooseFolder'),
  chooseFile: invoke('dialog:chooseFile'),
  setTitleBarOverlay: invoke('window:overlay'),
  readClipboard: invoke('clipboard:read'),
  openExternal: invoke('shell:openExternal'),
  openFolder: invoke('shell:openFolder'),
  openDataFolder: invoke('shell:openDataFolder'),

  engineStatus: invoke('engine:status'),
  installEngine: invoke('engine:install'),

  fetchInfo: invoke('info:fetch'),

  listDownloads: invoke('downloads:list'),
  addDownloads: invoke('downloads:add'),
  cancelDownload: invoke('downloads:cancel'),
  retryDownload: invoke('downloads:retry'),
  removeDownload: invoke('downloads:remove'),
  clearFinished: invoke('downloads:clearFinished'),
  openDownload: invoke('downloads:open'),
  revealDownload: invoke('downloads:reveal'),

  listLibrary: invoke('library:list'),
  openItem: invoke('library:open'),
  revealItem: invoke('library:reveal'),
  removeItem: invoke('library:remove'),
  trashItem: invoke('library:trash'),
  removeMissing: invoke('library:removeMissing'),
  updateItem: invoke('library:update'),
  scanFolder: invoke('library:scan'),
  itemDetails: invoke('library:details'),
  prepareMedia: invoke('player:prepare'),
  stopStream: invoke('player:stop'),
  previewFrame: invoke('player:frame'),

  on(channel, callback) {
    if (!EVENTS.has(channel)) throw new Error(`Unknown event: ${channel}`);
    const listener = (_e, payload) => callback(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
});
