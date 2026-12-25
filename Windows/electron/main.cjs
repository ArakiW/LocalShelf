const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const os = require('os');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { pathToFileURL } = require('url');
const { spawn, spawnSync } = require('child_process');

let mainWindow = null;
let pythonProcess = null;
let backendLogStream = null;
let stoppingPromise = null;
let isQuitting = false;
const backendOutputTail = [];
const MAX_TAIL_LINES = 40;

const BACKEND_PORT = 48201;
const BACKEND_READY_TIMEOUT_MS = 60000;
const BACKEND_SHUTDOWN_GRACE_MS = 1500;
const MAX_LOG_BYTES = 2 * 1024 * 1024;

// Enforce single instance so two Electron windows never fight over the same backend lifecycle (RES-02).
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

function getCatalogDir() {
  if (process.env.LOCALSHELF_CATALOG_DIR) return process.env.LOCALSHELF_CATALOG_DIR;
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, 'LocalShelfCatalog');
  }
  return path.join(os.homedir(), 'Library', 'Application Support', 'LocalShelfCatalog');
}

function openRollingBackendLog() {
  closeBackendLog();
  try {
    const logsDir = path.join(getCatalogDir(), 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    const logPath = path.join(logsDir, 'backend.log');
    if (fs.existsSync(logPath)) {
      try {
        const st = fs.statSync(logPath);
        if (st.size >= MAX_LOG_BYTES) {
          const prevLog = path.join(logsDir, 'backend.log.1');
          try {
            if (fs.existsSync(prevLog)) fs.unlinkSync(prevLog);
          } catch (_) {}
          fs.renameSync(logPath, prevLog);
        }
      } catch (_) {}
    }
    backendLogStream = fs.createWriteStream(logPath, { flags: 'a', encoding: 'utf8' });
    backendLogStream.on('error', () => {
      backendLogStream = null;
    });
    backendLogStream.write(`\n--- LocalShelf backend launch ${new Date().toISOString()} ---\n`);
  } catch (_) {
    backendLogStream = null;
  }
}

function closeBackendLog() {
  if (backendLogStream) {
    try {
      backendLogStream.end();
    } catch (_) {}
    backendLogStream = null;
  }
}

function recordBackendOutput(chunk, isErr) {
  const text = chunk.toString('utf8');
  try {
    if (isErr) process.stderr.write(text);
    else process.stdout.write(text);
  } catch (_) {}
  if (backendLogStream) {
    try {
      backendLogStream.write(text);
    } catch (_) {}
  }
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    backendOutputTail.push(trimmed);
    if (backendOutputTail.length > MAX_TAIL_LINES) {
      backendOutputTail.shift();
    }
  }
}

function formatBackendTail() {
  if (backendOutputTail.length === 0) return '';
  return `\n\nRecent backend output:\n${backendOutputTail.slice(-10).join('\n')}`;
}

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

function requestBackendShutdown(timeoutMs = BACKEND_SHUTDOWN_GRACE_MS) {
  return new Promise((resolve) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: BACKEND_PORT,
        path: '/api/system/shutdown',
        method: 'POST',
        headers: { 'Content-Length': '0' },
        timeout: timeoutMs
      },
      (res) => {
        res.resume();
        resolve(res.statusCode >= 200 && res.statusCode < 300);
      }
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.end();
  });
}

// Resolves once spawned, attaching the exit listener synchronously to eliminate the spawn->exit race (RACE-07).
function trySpawn(candidate, backendScript) {
  return new Promise((resolve, reject) => {
    const child = spawn(candidate.cmd, [...candidate.args, '-B', backendScript, String(BACKEND_PORT)], {
      cwd: path.dirname(backendScript),
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });
    let exitInfo = null;
    child.once('exit', (code, signal) => {
      exitInfo = { code, signal };
      if (pythonProcess === child) {
        pythonProcess = null;
      }
    });
    if (child.stdout) child.stdout.on('data', (chunk) => recordBackendOutput(chunk, false));
    if (child.stderr) child.stderr.on('data', (chunk) => recordBackendOutput(chunk, true));

    child.once('error', reject);
    child.once('spawn', () => {
      resolve({
        child,
        getExitInfo: () =>
          exitInfo || (child.exitCode !== null ? { code: child.exitCode, signal: child.signalCode } : null)
      });
    });
  });
}

function killProcessTreeSync(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32' && child.pid) {
    try {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        timeout: 3000
      });
    } catch (_) {}
  }
  if (child.exitCode === null) {
    try {
      child.kill('SIGTERM');
    } catch (_) {}
  }
}

async function stopBackend() {
  if (stoppingPromise) return stoppingPromise;
  const child = pythonProcess;
  pythonProcess = null;
  if (!child || child.exitCode !== null) {
    closeBackendLog();
    return;
  }

  stoppingPromise = (async () => {
    const exited = new Promise((resolve) => {
      if (child.exitCode !== null) return resolve();
      child.once('exit', () => resolve());
    });

    // Attempt graceful shutdown so Python cancels workers, stops FFmpeg, and checkpoints SQLite WAL.
    await requestBackendShutdown(BACKEND_SHUTDOWN_GRACE_MS);

    await Promise.race([
      exited,
      new Promise((resolve) => setTimeout(resolve, BACKEND_SHUTDOWN_GRACE_MS))
    ]);

    if (child.exitCode === null) {
      killProcessTreeSync(child);
    }
    closeBackendLog();
  })().finally(() => {
    stoppingPromise = null;
  });

  return stoppingPromise;
}

async function startBackend() {
  if (await backendIsUp()) {
    console.log(`[LocalShelf Windows] Reusing backend already running on port ${BACKEND_PORT}`);
    return;
  }

  backendOutputTail.length = 0;
  openRollingBackendLog();

  // Packaged builds keep the backend outside app.asar (extraResources) so Python can read it.
  const backendScript = app.isPackaged
    ? path.join(process.resourcesPath, 'backend', 'server.py')
    : path.join(__dirname, '../backend/server.py');
  const tried = [];
  let spawned = null;
  for (const candidate of pythonCandidates()) {
    const label = [candidate.cmd, ...candidate.args].join(' ');
    tried.push(label);
    try {
      spawned = await trySpawn(candidate, backendScript);
      pythonProcess = spawned.child;
      console.log(`[LocalShelf Windows] Spawned backend with "${label}" on port ${BACKEND_PORT}`);
      break;
    } catch (err) {
      console.warn(`[LocalShelf Windows] "${label}" unavailable: ${err.message}`);
    }
  }
  if (!spawned || !pythonProcess) {
    closeBackendLog();
    throw new Error(`No Python interpreter found (tried: ${tried.join(', ')}). Install Python 3.10+ or set LOCALSHELF_PYTHON.`);
  }

  const deadline = Date.now() + BACKEND_READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const exited = spawned.getExitInfo();
    if (exited) {
      closeBackendLog();
      throw new Error(`Backend exited during startup (code ${exited.code}).${formatBackendTail()}`);
    }
    if (await backendIsUp()) return;
    await new Promise((r) => setTimeout(r, 500));
  }

  // Terminate unresponsive child process on startup timeout (RACE-07).
  await stopBackend();
  throw new Error(
    `Backend did not answer on port ${BACKEND_PORT} within ${BACKEND_READY_TIMEOUT_MS / 1000}s.${formatBackendTail()}`
  );
}

function isAllowedAppNavigation(targetUrl, devUrl, indexHtmlPath) {
  try {
    const parsed = new URL(targetUrl);
    if (devUrl) {
      const devOrigin = new URL(devUrl).origin;
      return parsed.origin === devOrigin;
    }
    const allowedFileUrl = pathToFileURL(path.resolve(indexHtmlPath)).href.toLowerCase();
    const targetWithoutHashOrQuery = `${parsed.protocol}//${parsed.host}${parsed.pathname}`.toLowerCase();
    return targetWithoutHashOrQuery === allowedFileUrl;
  } catch (_) {
    return false;
  }
}

function createWindow() {
  const indexHtmlPath = path.join(__dirname, '../dist/index.html');
  const devUrl = process.env.VITE_DEV_SERVER_URL;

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
      sandbox: true
    }
  });

  mainWindow.once('ready-to-show', () => {
    // Open full size (maximized) on launch
    mainWindow.maximize();
    mainWindow.show();
  });

  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(indexHtmlPath);
  }

  // Block unexpected top-level navigations (e.g. drag-and-dropping a file onto the window, SEC-08).
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedAppNavigation(url, devUrl, indexHtmlPath)) {
      event.preventDefault();
    }
  });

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

function showOpenDialogSafe(options) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    return dialog.showOpenDialog(mainWindow, options);
  }
  return dialog.showOpenDialog(options);
}

// IPC Handlers
ipcMain.handle('select-image', async () => {
  const res = await showOpenDialogSafe({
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
  const res = await showOpenDialogSafe({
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
  const res = await showOpenDialogSafe({
    title: 'Select Drive or Storage Folder',
    properties: ['openDirectory']
  });
  if (!res.canceled && res.filePaths.length > 0) {
    return res.filePaths[0];
  }
  return null;
});

if (gotSingleInstanceLock) {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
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

  app.on('before-quit', (event) => {
    if (!pythonProcess || isQuitting) return;
    event.preventDefault();
    isQuitting = true;
    stopBackend().finally(() => {
      app.quit();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('will-quit', () => {
    if (pythonProcess) {
      const child = pythonProcess;
      pythonProcess = null;
      killProcessTreeSync(child);
    }
    closeBackendLog();
  });
}
