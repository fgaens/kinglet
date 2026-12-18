import { app, dialog } from "electron";
import electronUpdater from "electron-updater";

const checkInterval = 6 * 60 * 60 * 1000;

export const setupUpdates = (
  managed: () => boolean,
  changed: () => void,
  onFailure: () => void,
) => {
  const { autoUpdater } = electronUpdater;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.logger = null;
  let ready = false;
  let staged = false;
  let installing = false;
  autoUpdater.on("error", (error) => {
    console.error("[updates] " + error.message);
    if (installing) {
      installing = false;
      ready = false;
      onFailure();
    }
  });
  autoUpdater.on("update-downloaded", () => {
    ready = true;
    staged = autoUpdater.autoInstallOnAppQuit;
    changed();
  });
  const check = () => {
    if (!app.isPackaged) return Promise.resolve(null);
    autoUpdater.autoInstallOnAppQuit = !managed();
    return autoUpdater.checkForUpdates().catch(() => null);
  };

  const checkInteractively = async () => {
    if (!app.isPackaged) {
      await dialog.showMessageBox({ message: "Updates are only available in the packaged app." });
      return;
    }
    const result = await check();
    const message =
      result === null
        ? "Could not check for updates."
        : result.isUpdateAvailable
          ? "Kinglet " +
            result.updateInfo.version +
            (managed()
              ? " is downloading. Choose Restart to Update once it is ready."
              : " is downloading and installs when you quit.")
          : "Kinglet " + app.getVersion() + " is the latest version.";
    await dialog.showMessageBox({ message });
  };

  void check();
  setInterval(() => {
    if (!ready && !installing) void check();
  }, checkInterval).unref();
  return {
    checkInteractively,
    ready: () => ready,
    staged: () => staged,
    installing: () => installing,
    install: (restart: boolean) => {
      installing = true;
      autoUpdater.autoRunAppAfterInstall = restart;
      autoUpdater.quitAndInstall();
    },
  };
};
