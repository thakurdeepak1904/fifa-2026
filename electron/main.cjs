const { app, BrowserWindow, Menu, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const SAVE_FILE = () => path.join(app.getPath('userData'), 'fifa2026-save.json');

let mainWindow = null;

function readSaveData() {
  try {
    const file = SAVE_FILE();
    if (!fs.existsSync(file)) return null;
    const raw = fs.readFileSync(file, 'utf-8');
    return JSON.parse(raw);
  } catch (err) {
    console.error('[electron] Failed to read save file:', err);
    return null;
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
        { label: 'Pause / Resume', accelerator: 'P', click: () => sendMenuAction('pause') },
        { type: 'separator' },
        { role: 'quit', label: 'Quit FIFA 2026' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'togglefullscreen', label: 'Toggle Fullscreen' },
        { label: 'Cycle Camera', accelerator: 'C', click: () => sendMenuAction('camera') },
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

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://') && !url.startsWith('http://127.0.0.1') && !url.startsWith('http://localhost')) {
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
