import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let mainWindow: BrowserWindow | null = null;
let backendProc: ChildProcess | null = null;

function getLogsDir(): string {
  const base =
    process.platform === 'win32'
      ? process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
      : path.join(os.homedir(), '.local', 'share');
  const dir = path.join(base, 'DesktopAgent', 'logs');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function appendElectronLog(line: string): void {
  try {
    const logPath = path.join(getLogsDir(), 'electron.log');
    if (fs.existsSync(logPath) && fs.statSync(logPath).size > 5 * 1024 * 1024) {
      const backup = path.join(getLogsDir(), 'electron.log.1');
      if (fs.existsSync(backup)) fs.unlinkSync(backup);
      fs.renameSync(logPath, backup);
    }
    const ts = new Date().toISOString();
    fs.appendFileSync(logPath, `${ts} ${line}\n`, 'utf-8');
  } catch {
    // ignore log write errors
  }
}

function resolvePythonExecutable(): string {
  // 优先使用 PYTHON_EXECUTABLE 指定的解释器；否则使用当前终端（已激活的虚拟环境）里 PATH 上的 python
  const custom = process.env.PYTHON_EXECUTABLE;
  if (custom && fs.existsSync(custom)) {
    return custom;
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

function startBackendSidecar(): void {
  const backendDir = path.resolve(__dirname, '../../backend');
  if (!fs.existsSync(backendDir)) return;

  const pythonExe = resolvePythonExecutable();
  appendElectronLog(`[sidecar] starting with ${pythonExe} in ${backendDir}`);
  backendProc = spawn(
    pythonExe,
    ['-m', 'uvicorn', 'src.main:app', '--host', '127.0.0.1', '--port', '8765'],
    {
      cwd: backendDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    }
  );

  backendProc.stdout?.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf-8').trim();
    if (text) appendElectronLog(`[sidecar:stdout] ${text}`);
  });
  backendProc.stderr?.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf-8').trim();
    if (text) appendElectronLog(`[sidecar:stderr] ${text}`);
  });
  backendProc.on('exit', (code) => {
    appendElectronLog(`[sidecar] exited with code ${code ?? 'null'}`);
    backendProc = null;
  });
}

function stopBackendSidecar(): void {
  if (backendProc && !backendProc.killed) {
    backendProc.kill();
    backendProc = null;
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 960,
    minHeight: 680,
    title: 'Desktop Agent',
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#00000001',
      symbolColor: '#f5f5f7',
      height: 44,
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  ipcMain.on('set-titlebar-theme', (_event, isDark: boolean) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setTitleBarOverlay({
        color: isDark ? '#00000001' : '#ffffff01',
        symbolColor: isDark ? '#f5f5f7' : '#1d1d1f',
        height: 44,
      });
    }
  });

  ipcMain.handle('select-project-folder', async () => {
    if (!mainWindow || mainWindow.isDestroyed()) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select or Create Project Folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('open-logs-folder', async () => {
    const dir = getLogsDir();
    await shell.openPath(dir);
    return dir;
  });

  ipcMain.handle('open-local-file', async (_event, filePath: string, projectPath?: string) => {
    const candidates: string[] = [];
    if (filePath) {
      if (path.isAbsolute(filePath)) {
        candidates.push(filePath);
      } else if (projectPath) {
        candidates.push(path.join(projectPath, filePath));
      }
    }
    for (const target of candidates) {
      if (fs.existsSync(target)) {
        const err = await shell.openPath(target);
        return { ok: !err, path: target };
      }
    }
    return { ok: false };
  });

  startBackendSidecar();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('will-quit', () => {
  stopBackendSidecar();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
