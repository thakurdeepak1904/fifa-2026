const { contextBridge, ipcRenderer } = require('electron');

const ALLOWED_MENU_ACTIONS = new Set([
  'home',
  'kickoff',
  'tournament',
  'career',
  'penalties',
  'skills',
  'pause',
  'camera',
  'mute',
  'controls',
  'settings',
]);

contextBridge.exposeInMainWorld('fifaDesktop', {
  isDesktop: true,
  loadSave: () => ipcRenderer.invoke('save:load'),
  writeSave: (data) => ipcRenderer.invoke('save:write', data),
  clearSave: () => ipcRenderer.invoke('save:clear'),
  getSavePath: () => ipcRenderer.invoke('save:path'),
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  toggleFullscreen: () => ipcRenderer.invoke('app:toggleFullscreen'),
  quit: () => ipcRenderer.invoke('app:quit'),
  onMenuAction: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, action) => {
      if (typeof action === 'string' && ALLOWED_MENU_ACTIONS.has(action)) {
        callback(action);
      }
    };
    ipcRenderer.on('menu-action', listener);
    return () => ipcRenderer.removeListener('menu-action', listener);
  },
});
