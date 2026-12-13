const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { spawn } = require('child_process');

let mainWindow = null;
let pythonProcess = null;
const BACKEND_PORT = 48201;
const BACKEND_READY_TIMEOUT_MS = 60000;

// Python candidates in priority order. LOCALSHELF_PYTHON lets users point at a venv
// (e.g. C:\venvs\bioclip\Scripts\python.exe) that has onnxruntime installed.
// The installer ships a private embeddable Python under resources/python with all backend dependencies.
function pythonCandidates() {
  const list = [];
  if (process.env.LOCALSHELF_PYTHON) list.push({ cmd: process.env.LOCALSHELF_PYTHON, args: [] });
  if (app.isPackaged) {
    const bundled = path.join(process.resourcesPath, 'python', 'python.exe');
    if (fs.existsSync(bundled)) list.push({ cmd: bundled, args: [] });
  }
  list.push({ cmd: 'python', args: [] });
  if (process.platform === 'win32') list.push({ cmd: 'py', args: ['-3'] });
  else list.push({ cmd: 'python3', args: [] });
  return list;
}

function backendIsUp() {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: BACKEND_PORT, path: '/api/status', timeout: 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

// Resolves with the child process once it has spawned, or rejects if the command doesn't exist.
function trySpawn(candidate, backendScript) {
  return new Promise((resolve, reject) => {
    const child = spawn(candidate.cmd, [...candidate.args, '-B', backendScript, String(BACKEND_PORT)], {
      cwd: path.dirname(backendScript),
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      stdio: 'inherit',
      windowsHide: true
    });
    child.once('error', reject);
    child.once('spawn', () => resolve(child));
  });
}

async function startBackend() {
  if (await backendIsUp()) {
    console.log(`[LocalShelf Windows] Reusing backend already running on port ${BACKEND_PORT}`);
    return;
  }

  // Packaged builds keep the backend outside app.asar (extraResources) so Python can read it.
  const backendScript = app.isPackaged
    ? path.join(process.resourcesPath, 'backend', 'server.py')
    : path.join(__dirname, '../backend/server.py');
  const tried = [];
  for (const candidate of pythonCandidates()) {
    const label = [candidate.cmd, ...candidate.args].join(' ');
    tried.push(label);
    try {
      pythonProcess = await trySpawn(candidate, backendScript);
      console.log(`[LocalShelf Windows] Spawned backend with "${label}" on port ${BACKEND_PORT}`);
      break;
    } catch (err) {
      console.warn(`[LocalShelf Windows] "${label}" unavailable: ${err.message}`);
    }
  }
  if (!pythonProcess) {
    throw new Error(`No Python interpreter found (tried: ${tried.join(', ')}). Install Python 3.10+ or set LOCALSHELF_PYTHON.`);
  }

  let exitInfo = null;
  pythonProcess.once('exit', (code, signal) => {
    exitInfo = { code, signal };
    pythonProcess = null;
  });

  const deadline = Date.now() + BACKEND_READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (exitInfo) throw new Error(`Backend exited during startup (code ${exitInfo.code}). Check the console output.`);
    if (await backendIsUp()) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Backend did not answer on port ${BACKEND_PORT} within ${BACKEND_READY_TIMEOUT_MS / 1000}s.`);
}

function stopBackend() {
  if (pythonProcess) {
    pythonProcess.kill();
    pythonProcess = null;
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1600,
    height: 1000,
    minWidth: 1080,
    minHeight: 700,
    show: false,
    title: 'LocalShelf (Full Size Edition)',
    backgroundColor: '#090d16',
    titleBarStyle: 'default',
    autoHideMenuBar: true,
    icon: path.join(__dirname, '../public/AppIcon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false
    }
  });

  mainWindow.once('ready-to-show', () => {
    // Open full size (maximized) on launch
    mainWindow.maximize();
    mainWindow.show();
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  // Open external links (Google/Baidu/Gaode Maps, docs) safely in Windows default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  // F11 Fullscreen toggle
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'F11' && input.type === 'keyDown') {
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
      event.preventDefault();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// IPC Handlers
ipcMain.handle('select-image', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Select Bird or Wildlife Photo',
    filters: [
      { name: 'Photos & RAW', extensions: ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'arw', 'dng', 'cr3', 'nef', 'orf', 'rw2', 'raf'] }
    ],
    properties: ['openFile']
  });
  if (!res.canceled && res.filePaths.length > 0) {
    return res.filePaths[0];
  }
  return null;
});

ipcMain.handle('select-video', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Select Media File to Transcode',
    filters: [
      { name: 'Video & Audio', extensions: ['mkv', 'mp4', 'm4v', 'mov', 'avi', 'ts', 'm2ts', 'webm', 'wmv', 'flac', 'wav'] }
    ],
    properties: ['openFile']
  });
  if (!res.canceled && res.filePaths.length > 0) {
    return res.filePaths[0];
  }
  return null;
});

ipcMain.handle('select-drive', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Select Drive or Storage Folder',
    properties: ['openDirectory']
  });
  if (!res.canceled && res.filePaths.length > 0) {
    return res.filePaths[0];
  }
  return null;
});

app.whenReady().then(() => {
  // The renderer polls /api/status, so the window can open while the backend boots.
  createWindow();
  startBackend().catch((err) => {
    console.error('[LocalShelf Windows] Backend startup failed:', err);
    dialog.showErrorBox('LocalShelf backend failed to start', err.message);
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  stopBackend();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('will-quit', stopBackend);
