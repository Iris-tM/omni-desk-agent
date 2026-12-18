import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('desktopApi', {
  platform: process.platform,
  setTitleBarTheme: (isDark: boolean) => {
    ipcRenderer.send('set-titlebar-theme', isDark);
  },
  selectProjectFolder: (): Promise<string | null> =>
    ipcRenderer.invoke('select-project-folder'),
  openLogsFolder: (): Promise<string> =>
    ipcRenderer.invoke('open-logs-folder'),
  openLocalFile: (filePath: string, projectPath?: string): Promise<{ ok: boolean; path?: string }> =>
    ipcRenderer.invoke('open-local-file', filePath, projectPath),
});
