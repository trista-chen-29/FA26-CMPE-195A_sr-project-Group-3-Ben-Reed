import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  net,
  powerMonitor,
  powerSaveBlocker,
  protocol,
  session,
} from 'electron';
import path from 'node:path';
import started from 'electron-squirrel-startup';
import {
  appEntryUrl,
  appScheme,
  appSchemePrivileges,
  createAppHandler,
} from './main/app-protocol';
import {
  createDiagnosticLog,
  errorDetails,
  watchProcesses,
} from './main/diagnostics';
import { installPermissionHandlers } from './main/permissions';
import { watchPowerEvents } from './main/power-events';

import { registerIpc } from './main/ipc';
import {
  acquireSingleInstanceLock,
  showExistingWindow,
} from './main/lifecycle';
import { menuTemplate } from './main/menu';
import { isTrustedRendererUrl } from './main/security';
import { storagePaths } from './main/storage/paths';
import { CatchStore } from './main/storage/store';

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
if (started) {
  app.quit();
}

const isPrimaryInstance = acquireSingleInstanceLock(app);

const rendererFile = path.join(
  __dirname,
  `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`,
);
const rendererEntryUrl = MAIN_WINDOW_VITE_DEV_SERVER_URL ?? appEntryUrl;

// Must run before the app is ready.
protocol.registerSchemesAsPrivileged([appSchemePrivileges]);

// Chromium enables WebGPU on Linux only for a few Intel and NVIDIA setups.
// Without these, Whisper gets no adapter (or the CPU-bound SwiftShader
// fallback, which the worker rejects) and runs on the far slower WASM path.
// macOS and Windows enable WebGPU by default.
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('enable-unsafe-webgpu');
  app.commandLine.appendSwitch('enable-features', 'Vulkan');
}

const createWindow = () => {
  // Create the browser window.
  const mainWindow = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 720,
    minHeight: 600,
    backgroundColor: '#f8f7f2',
    title: 'Catch — your little study space',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedRendererUrl(url, rendererEntryUrl)) event.preventDefault();
  });

  // and load the index.html of the app.
  mainWindow.loadURL(rendererEntryUrl);
};

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
if (!started && isPrimaryInstance) {
  // Only the primary instance writes, so two processes never rotate the file.
  const log = createDiagnosticLog(
    storagePaths(app.getPath('userData')).diagnostics,
  );
  watchProcesses(app, log);
  // Electron prints these to stdout only, which a packaged app does not have.
  process.on('unhandledRejection', (reason) =>
    log({ event: 'main.unhandled-rejection', details: errorDetails(reason) }),
  );
  process.on('uncaughtExceptionMonitor', (error) =>
    log({ event: 'main.uncaught-exception', details: errorDetails(error) }),
  );

  const startup = app.whenReady().then(async () => {
    const stopWatchingPower = watchPowerEvents(
      powerMonitor,
      () => BrowserWindow.getAllWindows().map((window) => window.webContents),
      rendererEntryUrl,
    );
    app.once('will-quit', stopWatchingPower);
    // An idle laptop would otherwise sleep partway through a 75-minute
    // lecture. 'prevent-app-suspension' still lets the screen turn off.
    // ponytail: a recording abandoned by a crashed window keeps the computer
    // awake until Catch quits; #10's startup recovery owns those recordings.
    let sleepBlocker: number | undefined;
    const store = await CatchStore.open(app.getPath('userData'), {
      onRecordingChange: (recording) => {
        if (sleepBlocker !== undefined) powerSaveBlocker.stop(sleepBlocker);
        sleepBlocker = recording
          ? powerSaveBlocker.start('prevent-app-suspension')
          : undefined;
      },
    });
    if (!MAIN_WINDOW_VITE_DEV_SERVER_URL)
      protocol.handle(
        appScheme,
        createAppHandler(path.dirname(rendererFile), (fileUrl) =>
          net.fetch(fileUrl),
        ),
      );
    registerIpc(store, rendererEntryUrl, log);
    installPermissionHandlers(
      session.defaultSession,
      MAIN_WINDOW_VITE_DEV_SERVER_URL,
    );
    // Linux shows an empty About panel without these, and the package name
    // is lowercase.
    app.setAboutPanelOptions({
      applicationName: 'Catch',
      applicationVersion: app.getVersion(),
    });
    Menu.setApplicationMenu(
      Menu.buildFromTemplate(menuTemplate(process.platform, !app.isPackaged)),
    );
    createWindow();
    app.on('second-instance', () =>
      showExistingWindow(BrowserWindow.getAllWindows()[0]),
    );

    // On OS X it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  });
  startup.catch((error: unknown) => {
    log({ event: 'app.startup-failed', details: errorDetails(error) });
    // Without this the process keeps running with no window and holds the
    // single-instance lock, so Catch cannot be opened again until it is
    // killed (for example, a database from a newer Catch).
    dialog.showErrorBox(
      'Catch could not start',
      'Something went wrong while Catch was starting. Your saved lectures were not deleted. Try opening Catch again.',
    );
    app.exit(1);
  });
}

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and import them here.
