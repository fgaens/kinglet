import { rmSync } from "node:fs";
import { clearAttempts } from "../../host/failures.ts";
import {
  localHome,
  profileAt,
  selectedFile,
  selectedProfile,
  verifyProfile,
  writePreference,
  portFile as hostPortFile,
} from "../../host/profile.ts";
import { attachHost, permittedRequest, stopHost } from "./hostClient.ts";
import { lifecycle } from "./lifecycle.ts";
import {
  supportsHost,
  registration,
  register,
  unregister,
  kickstart,
  waitForStop,
} from "./service.ts";
import { app, BrowserWindow, dialog, Menu, screen, session, shell } from "electron";
import * as NodePath from "node:path";
import { buildMenu } from "./menu.ts";
import { decideNavigation, isAppUrl } from "./navigation.ts";
import { choosePort, parsePort, readRememberedPort, rememberPort } from "./port.ts";
import { startServer } from "./server.ts";
import { showSettings } from "./settings.ts";
import { resolveLoginShellPath } from "./shellPath.ts";
import { setupUpdates } from "./updates.ts";
import { repositoryUrl } from "./links.ts";
import {
  defaultSize,
  minimumSize,
  readWindowState,
  restoreBounds,
  writeWindowState,
} from "./windowState.ts";

const host = "127.0.0.1";
const allowedPermissions = new Set([
  "notifications",
  "clipboard-read",
  "clipboard-sanitized-write",
  "fullscreen",
  "media",
]);

let currentHome = localHome();
let status = "Starting";
let supported = false;
let busy = false;
let updates: ReturnType<typeof setupUpdates> | undefined;
let mainWindow: BrowserWindow | null = null;
let quitting = false;

const userDataFile = (name: string) => NodePath.join(app.getPath("userData"), name);

const resourcesDir = () =>
  app.isPackaged ? process.resourcesPath : NodePath.join(app.getAppPath(), "..");

const openExternal = (url: string) => {
  void shell.openExternal(url);
};

const createWindow = (url: string) => {
  const stateFile = userDataFile("window-state.json");
  const saved = readWindowState(stateFile);
  const bounds = restoreBounds(
    saved,
    screen.getAllDisplays().map((display) => display.workArea),
  ) ?? { ...defaultSize };
  const window = new BrowserWindow({
    ...bounds,
    minWidth: minimumSize.width,
    minHeight: minimumSize.height,
    title: "Kinglet",
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  if (saved?.maximized === true) window.maximize();

  const origin = new URL(url).origin;
  window.webContents.setWindowOpenHandler(({ url: target }) => {
    if (decideNavigation(target, origin) !== "block") openExternal(target);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, target) => {
    const decision = decideNavigation(target, origin);
    if (decision === "allow") return;
    event.preventDefault();
    if (decision === "external") openExternal(target);
  });

  const save = () => {
    if (window.isDestroyed()) return;
    writeWindowState(stateFile, { ...window.getNormalBounds(), maximized: window.isMaximized() });
  };
  let saveTimer: NodeJS.Timeout | undefined;
  const scheduleSave = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 500);
  };
  window.on("resize", scheduleSave);
  window.on("move", scheduleSave);
  window.on("close", save);
  window.on("closed", () => {
    clearTimeout(saveTimer);
    if (mainWindow === window) mainWindow = null;
  });
  window.once("ready-to-show", () => window.show());
  void window.loadURL(url);
  mainWindow = window;
  return window;
};

const focusWindow = () => {
  const link = manager.link();
  if (!link) return;
  const window = mainWindow ?? createWindow(link);
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
};

const openSettings = () => {
  focusWindow();
  if (mainWindow !== null) showSettings(mainWindow.webContents);
};

const restrictPermissions = (url: string) => {
  const origin = new URL(url).origin;
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) =>
    callback(isAppUrl(webContents.getURL(), origin) && allowedPermissions.has(permission)),
  );
  session.defaultSession.setPermissionCheckHandler(
    (_webContents, permission, requestingOrigin) =>
      requestingOrigin === origin && allowedPermissions.has(permission),
  );
};

const startChild = async (home = currentHome) => {
  currentHome = home;
  const portFile = userDataFile("server-port");
  const preferred = parsePort(process.env["KINGLET_PORT"]) ?? readRememberedPort(portFile);
  const [path, port] = await Promise.all([resolveLoginShellPath(), choosePort(host, preferred)]);
  rememberPort(portFile, port);

  const resources = resourcesDir();
  return startServer({
    home,
    entry: NodePath.join(app.getAppPath(), "server", "server.mjs"),
    host,
    port,
    webDist: NodePath.join(resources, "web"),
    path,
  });
};

function setStatus(message: string) {
  status = message;
  refreshMenu();
}

const manager = lifecycle({
  selection: () => (app.isPackaged ? selectedProfile() : null),
  save: (profile) =>
    profile ? writePreference(selectedFile(), profile) : rmSync(selectedFile(), { force: true }),
  validate: (profile) => {
    if (!supported)
      throw new Error("Use a signed Kinglet installation in Applications to manage this host.");
    verifyProfile(profile, process.env["KINGLET_HOME"]);
    currentHome = profile.home;
  },
  enroll: () => {
    const profile = profileAt(currentHome);
    const preferred = readRememberedPort(userDataFile("server-port"));
    if (preferred) writePreference(hostPortFile(), preferred);
    return profile;
  },
  registration,
  register,
  unregister,
  start: kickstart,
  waitForStop,
  reset: clearAttempts,
  attach: (profile) => attachHost(profile, app.getVersion(), setStatus),
  restart: async (profile) => {
    const { response } = await dialog.showMessageBox({
      message: "Restart the background host?",
      detail:
        "It runs a different Kinglet build than this app. Mail processing pauses until it is back.",
      buttons: ["Restart", "Cancel"],
      cancelId: 1,
    });
    if (response !== 0) return false;
    await stopHost(profile);
    return true;
  },
  child: startChild,
  show: (link) => {
    mainWindow?.destroy();
    restrictPermissions(link);
    createWindow(link);
  },
  status: setStatus,
  lost: (reason) => {
    if (!quitting) void recover(reason);
  },
});

function refreshMenu() {
  const selected = manager.selection();
  const enabled = !busy && !quitting && !updates?.installing();
  Menu.setApplicationMenu(
    buildMenu({
      onCheckForUpdates: () => void updates?.checkInteractively(),
      onOpenSettings: openSettings,
      hostItems: [
        {
          label: "Run in Background",
          type: "checkbox",
          checked: !!selected,
          enabled: enabled && (supported || !!selected),
          click: () => void perform(switchMode),
        },
        { label: status, enabled: false },
        { label: selected?.home ?? currentHome, enabled: false },
        ...(!supported
          ? [{ label: "Requires a signed app in Applications on macOS 13+", enabled: false }]
          : []),
        ...(selected
          ? [
              {
                label: "Retry Connection",
                enabled,
                click: () => void perform(() => manager.connect(true)),
              },
            ]
          : []),
        ...(selected && updates?.ready()
          ? [{ label: "Restart to Update…", enabled, click: () => void perform(restartForUpdate) }]
          : []),
      ],
    }),
  );
}

async function switchMode() {
  const selected = manager.selection();
  const action = selected ? "Turn Off" : "Enable";
  const result = await dialog.showMessageBox({
    message: selected ? "Turn off background operation?" : "Run Kinglet in the background?",
    detail:
      (selected
        ? "Quitting Kinglet will stop mail processing."
        : "Sync and agents can use your subscription after Quit and at login while this Mac is awake. There are no desktop alerts without a connected client and missed alerts are not replayed.") +
      "\n\nKinglet may restart the mail window. Save unfinished work first.",
    buttons: [action, "Cancel"],
    cancelId: 1,
    defaultId: 1,
  });
  if (result.response === 0) await (selected ? manager.disable() : manager.enable());
}

const managedSelection = () => {
  try {
    return app.isPackaged && selectedProfile() !== null;
  } catch {
    return true;
  }
};

async function recover(message: string) {
  setStatus("Unavailable");
  const selected = manager.selection();
  const response = await dialog.showMessageBox({
    type: "error",
    message: "Kinglet could not connect",
    detail: message.slice(0, 4_000),
    buttons: selected ? ["Retry", "Turn Off…", "Quit"] : ["Retry", "Quit"],
    cancelId: selected ? 2 : 1,
  });
  if (response.response === 0) void perform(() => manager.connect(true));
  else if (selected && response.response === 1) void perform(switchMode);
  else app.quit();
}

async function perform(operation: () => Promise<void>) {
  if (busy || quitting || updates?.installing()) return;
  busy = true;
  refreshMenu();
  try {
    await operation();
  } catch (error) {
    busy = false;
    const output =
      typeof error === "object" && error !== null && "output" in error
        ? "\n\n" + String(error.output)
        : "";
    await recover((error instanceof Error ? error.message : "Unable to start Kinglet.") + output);
    return;
  }
  busy = false;
  refreshMenu();
}

async function restartForUpdate() {
  const { response } = await dialog.showMessageBox({
    message: "Restart Kinglet and the background host to update?",
    buttons: ["Restart to Update", "Cancel"],
    cancelId: 1,
  });
  if (response !== 0) return;
  await manager.prepareUpdate();
  updates?.install(true);
}

function boot() {
  app.setAboutPanelOptions({
    applicationName: "Kinglet",
    applicationVersion: app.getVersion(),
    copyright: "MIT License",
    website: repositoryUrl,
  });
  supported = supportsHost();
  session.defaultSession.webRequest.onBeforeRequest((details, callback) =>
    callback({ cancel: !permittedRequest(details.url, manager.origin()) }),
  );
  updates = setupUpdates(managedSelection, refreshMenu, () => {
    quitting = false;
    dialog.showErrorBox("Update failed", "Kinglet will try to restore the previous server.");
    void perform(() => manager.connect());
  });
  void perform(() => manager.connect());
  app.on("activate", () => {
    if (
      manager.selection() &&
      supported &&
      registration() === "enabled" &&
      status.startsWith("Approval")
    )
      void perform(() => manager.connect());
    else focusWindow();
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.setName("Kinglet");
  app.on("second-instance", focusWindow);
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app.on("before-quit", (event) => {
    if (quitting || updates?.installing()) return;
    event.preventDefault();
    quitting = true;
    void manager
      .quit()
      .then(() => {
        if (!manager.selection() && updates?.ready() && !updates.staged()) updates.install(false);
        else app.quit();
      })
      .catch((error) => {
        quitting = false;
        void recover(error.message);
      });
  });
  void app.whenReady().then(boot);
}
