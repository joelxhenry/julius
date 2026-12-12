import { app, BrowserWindow, shell } from 'electron';
import path from 'node:path';
import started from 'electron-squirrel-startup';
import { initDatabase, getConnectionError, getDatabaseOrNull, runBackgroundSeeds } from './main/database';
import { registerIpcHandlers } from './main/ipc/handlers';
import { initAutoUpdater } from './main/updater/AutoUpdater';
import { BackupScheduler } from './main/backup/BackupScheduler';
import { recordError } from './main/services/errorSanitizer';

// Catch anything that slips past local try/catch blocks (anywhere in the main
// process) so it's captured in the reviewable error log instead of only
// hitting the console (invisible once packaged) or crashing the app. Log and
// keep running — exiting here would kill the whole app over one bad request.
process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', error);
  void recordError(error, { source: 'main', context: 'uncaughtException', severity: 'critical' });
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason);
  void recordError(reason, { source: 'main', context: 'unhandledRejection', severity: 'critical' });
});

// Declare Vite global variables
declare const MAIN_WINDOW_VITE_DEV_SERVER_URL: string;
declare const MAIN_WINDOW_VITE_NAME: string;

// The display name ("Julius Auto Parts", from package.json productName) is what
// Electron would normally use for the userData directory. But config.json, the
// database, and the DB-password encryption key seed all live under and derive
// from `<appData>/turbo-julius` (the original product name). Pin userData to
// that legacy location so renaming the product for the desktop label does NOT
// move existing installs' data or invalidate the stored encryption key. See
// src/main/config/ConfigManager.ts (getStableSeed).
app.setPath('userData', path.join(app.getPath('appData'), 'turbo-julius'));

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
if (started) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
let backupScheduler: BackupScheduler | null = null;

const createWindow = async () => {
  const iconPath = app.isPackaged
    ? path.join(process.resourcesPath, 'icon.png')
    : path.join(__dirname, '../../resources/icon.png');

  // Create the browser window. A minimum size keeps the invoice form usable
  // rather than letting the window shrink to the point lines/columns clip (GAP-22).
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    icon: iconPath,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Register update IPC handlers (incl. GET_VERSION) before the page loads -
  // the renderer fetches the app version on mount, and doing this after
  // loadURL/loadFile resolves races that fetch against an unregistered
  // handler (GAP-23).
  initAutoUpdater(mainWindow);

  // and load the index.html of the app.
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    await mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
    // Open the DevTools in development only
    mainWindow.webContents.openDevTools();
  } else {
    await mainWindow.loadFile(
      path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
    );
  }

  // Open external http(s) links in the user's default browser instead of a
  // new in-app Electron window.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      void shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });
  initAutoUpdater(mainWindow);

  // Start the automatic backup scheduler (no-op unless Drive is connected and
  // auto-backup is enabled). Points at whichever window is current.
  if (!backupScheduler) {
    backupScheduler = new BackupScheduler(() => mainWindow);
    backupScheduler.start();
  }

  // Send connection status to renderer after window loads
  const error = getConnectionError();
  if (error) {
    mainWindow.webContents.send('database:connection-error', {
      message: 'Database connection failed',
      error: error.message,
    });
  }

  // Run heavy idempotent seeds in the background so they don't block startup.
  // The renderer subscribes to 'seeds:progress' to surface a notification.
  const bgDb = getDatabaseOrNull();
  if (bgDb) {
    const win = mainWindow;
    void runBackgroundSeeds(bgDb, (event) => {
      if (!win.isDestroyed()) {
        win.webContents.send('seeds:progress', event);
      }
    }).catch((err) => {
      console.error('Background seeds failed:', err);
    });
  }
};

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.on('ready', async () => {
  try {
    // Initialize database (won't throw, returns null on failure)
    const db = await initDatabase();

    // Always register IPC handlers (config handlers always available)
    registerIpcHandlers();

    if (db) {
      console.log('Database initialized successfully');
    } else {
      console.warn('Database unavailable, running in degraded mode');
    }
  } catch (error) {
    console.error('Failed to initialize app:', error);
  }

  await createWindow();
});

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  // On OS X it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and import them here.
