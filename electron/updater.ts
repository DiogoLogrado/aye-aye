// Automatic updates from the project's GitHub Releases (configured under "publish" in package.json).
//
// The installed app checks on start and every few hours, downloads a newer version in the
// background (verified against the SHA-512 in the release's latest.yml), then asks to restart.
// "Restart now" closes the app the way quitting does and then runs the installer, which shows a
// small progress window and opens the app again. "Later" installs it the next time the app starts,
// before the server starts. Download progress shows on the taskbar icon.
import fs from 'node:fs';
import path from 'node:path';
import { app, dialog, type BrowserWindow, type MessageBoxOptions } from 'electron';
// electron-updater is CommonJS with getter exports, so take the default export.
import electronUpdater, { type Logger, type UpdateInfo } from 'electron-updater';
import { releaseNotesText } from './changelog';
import { forgetDeferredUpdate, rememberDeferredUpdate } from './deferredUpdate';

const { autoUpdater } = electronUpdater;

const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;
/** At start, how long to wait for GitHub before opening the app as usual and installing next time. */
const STARTUP_INSTALL_TIMEOUT_MS = 15_000;
const LOG_MAX_BYTES = 256 * 1024;

export interface Updater {
  /** Help ▸ Check for updates: like the automatic check, but always reports the outcome. */
  checkNow(): void;
}

/** Hides the window, saves the open tabs and closes database connections, like quitting does. */
export type PrepareToQuit = () => Promise<void>;

const userData = () => app.getPath('userData');

/** `<userData>/logs/updater.log`: what was checked, downloaded and installed, for diagnosing updates. */
function fileLogger(): Logger {
  const file = path.join(userData(), 'logs', 'updater.log');
  const write = (level: string, message: unknown) => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (fs.existsSync(file) && fs.statSync(file).size > LOG_MAX_BYTES) fs.renameSync(file, `${file}.old`);
      fs.appendFileSync(file, `${new Date().toISOString()} ${level} ${String(message)}\n`);
    } catch {
      // Logging must never break updating.
    }
  };
  return {
    info: (message) => write('info', message),
    warn: (message) => write('warn', message),
    error: (message) => write('error', message),
  };
}

let configured = false;
let log: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };

function configure(): void {
  if (configured) return;
  configured = true;
  log = fileLogger();
  autoUpdater.logger = log;
  autoUpdater.autoDownload = true;
  // Its installer, started while the app exits, did not reliably run. A postponed update is
  // installed at the next start instead (installDeferredUpdate).
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowPrerelease = false;
  autoUpdater.allowDowngrade = false;
}

let checking = false;

function check(): void {
  if (checking) return;
  checking = true;
  autoUpdater
    .checkForUpdates()
    .catch(() => {
      // Reported through the 'error' event.
    })
    .finally(() => {
      checking = false;
    });
}

function remember(version: string): void {
  try {
    rememberDeferredUpdate(userData(), version);
    log.info(`Update ${version} will be installed at the next start`);
  } catch (error) {
    log.error(`Could not remember update ${version}: ${String(error)}`);
  }
}

function forget(): void {
  try {
    forgetDeferredUpdate(userData());
  } catch (error) {
    log.error(`Could not forget the postponed update: ${String(error)}`);
  }
}

/**
 * Closes the app the way quitting does, so the installer finds nothing left to stop, then runs it.
 * The installer opens the app again when it's done.
 */
async function installAndRestart(version: string, prepareToQuit: PrepareToQuit): Promise<void> {
  // If the installer can't be started, the next start tries again.
  remember(version);
  await prepareToQuit();
  log.info(`Installing update ${version} and restarting`);
  autoUpdater.quitAndInstall(false, true);
  // quitAndInstall doesn't quit when it can't start the installer. The app is closed down by now,
  // so quit anyway rather than leave it running without a window.
  app.quit();
}

/**
 * At start, installs an update postponed with "Later". Resolves true when the installer is
 * starting (the app is quitting), false when the app should start as usual: GitHub can't be
 * reached in time, or the postponed version isn't the latest release anymore.
 */
export async function installDeferredUpdate(version: string, prepareToQuit: PrepareToQuit): Promise<boolean> {
  configure();
  log.info(`Start: looking for postponed update ${version}`);
  const ready = await new Promise<boolean>((resolve) => {
    const finish = (install: boolean) => {
      clearTimeout(timer);
      autoUpdater.off('update-available', onAvailable);
      autoUpdater.off('update-not-available', onNotAvailable);
      autoUpdater.off('update-downloaded', onDownloaded);
      autoUpdater.off('error', onError);
      resolve(install);
    };
    // A newer release replaces it: it downloads in the background and asks as usual.
    const onAvailable = (info: UpdateInfo) => {
      if (info.version === version) return;
      forget();
      finish(false);
    };
    const onNotAvailable = () => {
      forget();
      finish(false);
    };
    // The download was verified and kept; it's checked again and reused, so this is quick.
    const onDownloaded = (info: UpdateInfo) => finish(info.version === version);
    const onError = () => finish(false);
    const timer = setTimeout(() => {
      log.warn(`Start: no answer within ${STARTUP_INSTALL_TIMEOUT_MS / 1000} s, opening as usual`);
      finish(false);
    }, STARTUP_INSTALL_TIMEOUT_MS);
    autoUpdater.on('update-available', onAvailable);
    autoUpdater.on('update-not-available', onNotAvailable);
    autoUpdater.on('update-downloaded', onDownloaded);
    autoUpdater.on('error', onError);
    check();
  });
  if (ready) await installAndRestart(version, prepareToQuit);
  return ready;
}

export function startAutoUpdates(
  getWindow: () => BrowserWindow | undefined,
  prepareToQuit: PrepareToQuit,
  /** Already postponed with "Later": installed at the next start without asking again. */
  postponedVersion?: string,
): Updater {
  const show = (options: MessageBoxOptions) => {
    const win = getWindow();
    return win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options);
  };

  // A message box attached to a minimized window opens on the primary monitor, wherever the app
  // is. So while minimized, flash the taskbar button and show it once the window is back.
  let waitingForWindow = false;
  const showWhenOnScreen = (open: () => void) => {
    const win = getWindow();
    if (!win || win.isDestroyed() || !win.isMinimized()) return open();
    if (waitingForWindow) return;
    waitingForWindow = true;
    win.flashFrame(true);
    win.once('restore', () => {
      waitingForWindow = false;
      win.flashFrame(false);
      open();
    });
  };

  const setTaskbarProgress = (fraction: number) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.setProgressBar(fraction);
  };

  const whatsNew = (info: UpdateInfo) => {
    const notes = releaseNotesText(info.releaseNotes);
    return notes ? `\n\nWhat's new:\n${notes}` : '';
  };

  if (!app.isPackaged) {
    // Running from source: there is no installer to update.
    return {
      checkNow: () =>
        void show({
          type: 'info',
          title: 'Updates',
          message: 'Updates are only available in the installed app.',
          detail: 'When running from source, pull the latest code instead.',
        }),
    };
  }

  configure();

  let manualCheck = false;
  let downloaded: UpdateInfo | undefined;

  autoUpdater.on('update-available', (info) => {
    if (!manualCheck) return;
    manualCheck = false;
    void show({
      type: 'info',
      title: 'Update available',
      message: `Aye-aye ${info.version} is downloading.`,
      detail: `You'll be asked to restart when it's ready. Progress shows on the taskbar icon.${whatsNew(info)}`,
    });
  });

  autoUpdater.on('download-progress', (progress) => setTaskbarProgress(progress.percent / 100));

  autoUpdater.on('update-not-available', () => {
    if (!manualCheck) return;
    manualCheck = false;
    void show({
      type: 'info',
      title: 'No updates',
      message: `Aye-aye ${app.getVersion()} is the latest version.`,
    });
  });

  autoUpdater.on('error', (error) => {
    setTaskbarProgress(-1);
    log.error(`Update check or download failed: ${error.message}`);
    // Automatic checks fail quietly (offline, proxy, GitHub down); a manual check says why.
    if (!manualCheck) return;
    manualCheck = false;
    void show({
      type: 'warning',
      title: 'Update check failed',
      message: 'Could not check for updates.',
      detail: error.message,
    });
  });

  let installing = false;
  const promptRestart = (info: UpdateInfo) =>
    showWhenOnScreen(
      () =>
        void show({
          type: 'info',
          title: 'Update ready',
          message: `Aye-aye ${info.version} is ready to install.`,
          detail: `Restart now to update, or it will be installed the next time you open the app.${whatsNew(info)}`,
          buttons: ['Restart now', 'Later'],
          defaultId: 0,
          cancelId: 1,
        }).then(({ response }) => {
          if (response !== 0) return remember(info.version);
          if (installing) return;
          installing = true;
          void installAndRestart(info.version, prepareToQuit);
        }),
    );

  autoUpdater.on('update-downloaded', (info) => {
    setTaskbarProgress(-1);
    manualCheck = false;
    if (downloaded?.version === info.version) return;
    downloaded = info;
    if (info.version === postponedVersion) return;
    promptRestart(info);
  });

  check();
  setInterval(() => {
    if (!downloaded) check();
  }, CHECK_INTERVAL_MS);

  return {
    checkNow: () => {
      if (downloaded) return promptRestart(downloaded);
      manualCheck = true;
      check();
    },
  };
}
