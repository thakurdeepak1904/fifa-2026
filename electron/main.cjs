const { app, BrowserWindow, Menu, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

const SAVE_FILE = () => path.join(app.getPath('userData'), 'fifa2026-save.json');

let mainWindow = null;

const APP_INDEX_URL = pathToFileURL(path.join(__dirname, '..', 'dist', 'index.html')).href;

function readSaveData() {
  let file;
  let raw;
  try {
    file = SAVE_FILE();
    if (!fs.existsSync(file)) return null;
    raw = fs.readFileSync(file, 'utf-8');
  } catch (err) {
    console.error('[electron] Failed to read save file:', err);
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    console.error('[electron] Save file is corrupted:', err);
    // Keep the damaged file aside so the next write doesn't destroy what may still be recoverable.
    if (raw.trim() !== '') {
      try {
        const backup = `${file}.corrupt-${Date.now()}`;
        fs.renameSync(file, backup);
        console.error(`[electron] Corrupted save moved to ${backup}`);
      } catch (moveErr) {
        console.error('[electron] Could not back up the corrupted save file:', moveErr);
      }
    }
    return null;
  }
}

// Only the app itself may be navigated to: the dev server's exact origin in development,
// or the bundled dist/index.html in production.
function isAllowedNavigation(url) {
  try {
    const target = new URL(url);
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    if (devUrl) return target.origin === new URL(devUrl).origin;
    if (target.protocol !== 'file:') return false;
    return `${target.protocol}//${target.host}${target.pathname}` === APP_INDEX_URL;
  } catch {
    return false;
  }
}

function writeSaveData(data) {
  try {
    const file = SAVE_FILE();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmp, file);
    return { ok: true };
  } catch (err) {
    console.error('[electron] Failed to write save file:', err);
    return { ok: false, error: String(err) };
  }
}

function sendMenuAction(action) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('menu-action', action);
  }
}

function buildAppMenu() {
  const template = [
    {
      label: 'Game',
      submenu: [
        { label: 'Main Menu', accelerator: 'CmdOrCtrl+M', click: () => sendMenuAction('home') },
        { label: 'Quick Kick Off', accelerator: 'CmdOrCtrl+K', click: () => sendMenuAction('kickoff') },
        { label: 'World Cup 2026', click: () => sendMenuAction('tournament') },
        { label: 'Career Mode', click: () => sendMenuAction('career') },
        { label: 'Penalty Shootout', click: () => sendMenuAction('penalties') },
        { label: 'Skill Games', click: () => sendMenuAction('skills') },
        { type: 'separator' },
        // registerAccelerator: false — the bare P / C keys are already handled by the in-game
        // InputManager; registering them here would toggle twice (and swallow typed letters).
        { label: 'Pause / Resume', accelerator: 'P', registerAccelerator: false, click: () => sendMenuAction('pause') },
        { type: 'separator' },
        { role: 'quit', label: 'Quit FIFA 2026' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'togglefullscreen', label: 'Toggle Fullscreen' },
        { label: 'Cycle Camera', accelerator: 'C', registerAccelerator: false, click: () => sendMenuAction('camera') },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'reload' },
        { role: 'toggleDevTools' },
      ],
    },
    {
      label: 'Audio',
      submenu: [
        { label: 'Toggle Mute', accelerator: 'CmdOrCtrl+Shift+M', click: () => sendMenuAction('mute') },
      ],
    },
    {
      label: 'Help',
      submenu: [
        { label: 'Controls Reference', click: () => sendMenuAction('controls') },
        { label: 'Settings & Saves', click: () => sendMenuAction('settings') },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 860,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#0b1116',
    title: 'FIFA 2026 — Desktop Edition',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // Newer Electron passes the URL on the event itself; the second argument is deprecated.
  mainWindow.webContents.on('will-navigate', (event, legacyUrl) => {
    const url = (event && typeof event.url === 'string' && event.url) || legacyUrl;
    if (!isAllowedNavigation(url)) {
      event.preventDefault();
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// IPC handlers
ipcMain.handle('save:load', () => readSaveData());
ipcMain.handle('save:write', (_event, data) => {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, error: 'Invalid save payload' };
  }
  return writeSaveData(data);
});
ipcMain.handle('save:clear', () => {
  try {
    const file = SAVE_FILE();
    if (fs.existsSync(file)) fs.unlinkSync(file);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
});
ipcMain.handle('save:path', () => SAVE_FILE());
ipcMain.handle('app:info', () => ({
  name: app.getName(),
  version: app.getVersion(),
  platform: process.platform,
  electron: process.versions.electron,
  isDesktop: true,
}));
ipcMain.handle('app:toggleFullscreen', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const next = !mainWindow.isFullScreen();
  mainWindow.setFullScreen(next);
  return next;
});
ipcMain.handle('app:quit', () => {
  app.quit();
});

app.whenReady().then(() => {
  buildAppMenu();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
