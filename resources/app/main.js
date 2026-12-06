const { app, BrowserWindow } = require('electron');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const fs = require('fs');

let mainWindow = null;
let serverProcess = null;

// The root project folder is 2 levels up from resources/app
const rootDir = path.resolve(__dirname, '..', '..');
const serverScript = path.join(rootDir, 'mr-mrs-ua', 'backend', 'server.js');
const iconPath = path.join(rootDir, 'mr-mrs-ua', 'frontend', 'assets', 'favicon.ico');

function checkServerReady(callback) {
  const req = http.get('http://localhost:3000/api/categories', (res) => {
    res.resume();
    callback(true);
  });
  req.on('error', () => {
    callback(false);
  });
}

function resolveNodeExecutable() {
  if (fs.existsSync('C:\\Program Files\\nodejs\\node.exe')) {
    return { exe: 'C:\\Program Files\\nodejs\\node.exe', useElectronAsNode: false };
  }
  if (fs.existsSync('C:\\Program Files (x86)\\nodejs\\node.exe')) {
    return { exe: 'C:\\Program Files (x86)\\nodejs\\node.exe', useElectronAsNode: false };
  }
  // Check PATH for node.exe on Windows
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    const candidate = path.join(dir, 'node.exe');
    if (fs.existsSync(candidate)) {
      return { exe: candidate, useElectronAsNode: false };
    }
  }
  // Fall back to Electron's built-in Node runtime
  return { exe: process.execPath, useElectronAsNode: true };
}

function startServerAndLaunch() {
  checkServerReady((alreadyRunning) => {
    if (alreadyRunning) {
      createWindow();
      return;
    }

    const runtime = resolveNodeExecutable();
    const spawnEnv = { ...process.env };
    if (runtime.useElectronAsNode) {
      spawnEnv.ELECTRON_RUN_AS_NODE = '1';
    }

    serverProcess = spawn(runtime.exe, [serverScript], {
      cwd: rootDir,
      env: spawnEnv,
      windowsHide: true,
      stdio: 'ignore'
    });

    let attempts = 0;
    const interval = setInterval(() => {
      attempts++;
      checkServerReady((isReady) => {
        if (isReady || attempts > 50) {
          clearInterval(interval);
          createWindow();
        }
      });
    }, 200);
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 868,
    minWidth: 960,
    minHeight: 640,
    title: 'Mr. & Ms. UA 2027 - Real-Time Scoring and Tabulation System | University of the Assumption',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    show: true,
    backgroundColor: '#0B2A5B',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  mainWindow.loadURL('http://localhost:3000/');

  mainWindow.webContents.on('did-fail-load', () => {
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.loadURL('http://localhost:3000/');
      }
    }, 600);
  });

  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  startServerAndLaunch();
});

app.on('window-all-closed', () => {
  if (serverProcess) {
    try {
      serverProcess.kill();
    } catch (_) {}
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
