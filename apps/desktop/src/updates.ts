import { app, dialog } from "electron";
import electronUpdater from "electron-updater";

const checkInterval = 6 * 60 * 60 * 1000;

export const setupUpdates = () => {
  const { autoUpdater } = electronUpdater;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = null;
  autoUpdater.on("error", (error) => console.error(`[updates] ${error.message}`));

  const check = () => {
    if (!app.isPackaged) return Promise.resolve(null);
    return autoUpdater.checkForUpdates().catch(() => null);
  };

  const checkInteractively = async () => {
    if (!app.isPackaged) {
      await dialog.showMessageBox({ message: "Updates are only available in the packaged app." });
      return;
    }
    const result = await check();
    const latest = result?.updateInfo.version;
    const message =
      result === null
        ? "Could not check for updates."
        : result.isUpdateAvailable
          ? `Kinglet ${latest} is downloading and installs when you quit.`
          : `Kinglet ${app.getVersion()} is the latest version.`;
    await dialog.showMessageBox({ message });
  };

  void check();
  setInterval(() => void check(), checkInterval).unref();
  return { checkInteractively };
};
