import { existsSync, rmSync } from "node:fs";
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
import { flushDrafts, lifecycle } from "./lifecycle.ts";
import {
  supportsHost,
  registration,
  register,
  unregister,
  kickstart,
  waitForStop,
} from "./service.ts";
import { app, BrowserWindow, dialog, Menu, screen, session, shell, type Session } from "electron";
import * as NodePath from "node:path";
import { askAddress, chooseFirstLaunch } from "./connectDialog.ts";
import { buildMenu } from "./menu.ts";
import { decideNavigation, isAppUrl } from "./navigation.ts";
import {
  deviceAnswer,
  devicePath,
  hostLabel,
  readRemoteHost,
  remoteNavigation,
  remotePartition,
  remoteRequest,
  signOutScript,
  writeRemoteHost,
  type RemoteAnswer,
} from "./remoteHost.ts";
import { recoveryActions, remoteMenuItems } from "./remoteMenu.ts";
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

const remoteSession = () => session.fromPartition(remotePartition);
const remoteHostFile = () => userDataFile("remote-host.json");
const savedHost = () => readRemoteHost(remoteHostFile()).host;

const createWindow = (url: string, remote = false) => {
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
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      ...(remote ? { partition: remotePartition } : {}),
    },
  });
  if (saved?.maximized === true) window.maximize();

  const origin = new URL(url).origin;
  const decide = remote ? remoteNavigation : decideNavigation;
  window.webContents.setWindowOpenHandler(({ url: target }) => {
    if (decide(target, origin) !== "block") openExternal(target);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, target) => {
    const decision = decide(target, origin);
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
  const window = mainWindow ?? createWindow(link, manager.remote() !== null);
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
};

const openSettings = () => {
  focusWindow();
  if (mainWindow !== null) showSettings(mainWindow.webContents);
};

const restrictPermissions = (url: string, target: Session = session.defaultSession) => {
  const origin = new URL(url).origin;
  target.setPermissionRequestHandler((webContents, permission, callback) =>
    callback(isAppUrl(webContents.getURL(), origin) && allowedPermissions.has(permission)),
  );
  target.setPermissionCheckHandler(
    (_webContents, permission, requestingOrigin) =>
      requestingOrigin === origin && allowedPermissions.has(permission),
  );
};

const closeWindow = () => {
  mainWindow?.destroy();
  mainWindow = null;
};

const withTimeout = <A>(promise: Promise<A>, ms: number) =>
  Promise.race([
    promise,
    new Promise<never>((_resolve, reject) =>
      setTimeout(() => reject(new Error("Timed out.")), ms).unref(),
    ),
  ]);

const readDevice = async (url: string): Promise<RemoteAnswer> => {
  try {
    const response = await remoteSession().fetch(url + devicePath, {
      cache: "no-store",
      credentials: "include",
      signal: AbortSignal.timeout(10_000),
    });
    return deviceAnswer(response.status, await response.json().catch(() => null));
  } catch {
    return { state: "unreachable", reason: "Check that the host is awake and on your tailnet." };
  }
};

const signOutFrom = async (url: string) => {
  const origin = new URL(url).origin;
  const current = mainWindow?.webContents;
  if (current && manager.remote() && isAppUrl(current.getURL(), origin))
    return (await withTimeout(current.executeJavaScript(signOutScript), 10_000)) === true;
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      partition: remotePartition,
    },
  });
  try {
    await withTimeout(window.loadURL(origin + devicePath), 10_000);
    return (
      (await withTimeout(window.webContents.executeJavaScript(signOutScript), 10_000)) === true
    );
  } catch {
    return false;
  } finally {
    window.destroy();
  }
};

const clearRemote = async (url?: string) => {
  const target = remoteSession();
  if (url) return target.clearStorageData({ origin: new URL(url).origin });
  await target.clearStorageData();
  await target.clearCache();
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
  hasProfile: () => existsSync(NodePath.join(currentHome, "userdata")),
  choose: chooseFirstLaunch,
  exit: () => app.quit(),
  remoteHost: () => readRemoteHost(remoteHostFile()),
  saveRemoteHost: (file) => writeRemoteHost(remoteHostFile(), file),
  device: readDevice,
  flushDrafts: () =>
    flushDrafts(
      BrowserWindow.getAllWindows()
        .filter((window) => !window.isDestroyed())
        .map((window) => window.webContents),
    ),
  showRemote: (url) => {
    mainWindow?.destroy();
    restrictPermissions(url, remoteSession());
    createWindow(url, true);
  },
  close: closeWindow,
  replace: async (current, next) => {
    const { response } = await dialog.showMessageBox({
      message: "Replace " + hostLabel(current) + "?",
      detail:
        "Kinglet remembers one host. " +
        next.name +
        " at " +
        new URL(next.url).host +
        " is a different Kinglet host. Replacing signs this Mac out of " +
        hostLabel(current) +
        " and deletes its cookies and data on this Mac.",
      buttons: ["Replace", "Cancel"],
      cancelId: 1,
      defaultId: 1,
    });
    return response === 0;
  },
  signOut: signOutFrom,
  clear: clearRemote,
});

function refreshMenu() {
  const selected = manager.selection();
  const remote = manager.mode() === "remote";
  const saved = savedHost();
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
          enabled: enabled && !remote && (supported || !!selected),
          click: () => void perform(switchMode),
        },
        { label: status, enabled: false },
        {
          label: remote
            ? (manager.remote()?.origin ?? saved?.url ?? "")
            : (selected?.home ?? currentHome),
          enabled: false,
        },
        ...(!supported
          ? [{ label: "Requires a signed app in Applications on macOS 13+", enabled: false }]
          : []),
        ...(selected || remote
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
        { type: "separator" },
        ...remoteMenuItems({
          remote,
          host: saved,
          background: !!selected,
          enabled,
          onThisMac: () => void perform(manager.useLocal),
          onSavedHost: () => {
            const url = savedHost()?.url;
            if (url) void perform(() => manager.open(url));
          },
          onConnect: () => void perform(connectToHost),
          onForget: () => void perform(forgetHost),
        }),
      ],
    }),
  );
}

async function connectToHost() {
  const url = await askAddress(mainWindow, savedHost()?.url ?? "");
  if (url) await manager.open(url);
}

async function forgetHost() {
  const host = savedHost();
  if (!host) return;
  const { response } = await dialog.showMessageBox({
    message: "Forget " + hostLabel(host) + "?",
    detail:
      "Kinglet signs this Mac out of " +
      hostLabel(host) +
      " and deletes its cookies and data on this Mac. Linking again needs a new code from the host.",
    buttons: ["Forget", "Cancel"],
    cancelId: 1,
    defaultId: 1,
  });
  if (response !== 0) return;
  if (!(await manager.forget()))
    await dialog.showMessageBox({
      message: hostLabel(host) + " could not be reached",
      detail:
        "Kinglet deleted the host's cookies and data on this Mac. This Mac still shows in the host's Devices list until you revoke it there.",
    });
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
  if (manager.mode() !== "remote") setStatus("Unavailable");
  const actions = recoveryActions({
    remote: manager.mode() === "remote",
    background: !!manager.selection(),
  });
  const response = await dialog.showMessageBox({
    type: "error",
    message: "Kinglet could not connect",
    detail: message.slice(0, 4_000),
    buttons: actions,
    cancelId: actions.length - 1,
  });
  const action = actions[response.response];
  if (action === "Retry") void perform(() => manager.connect(true));
  else if (action === "Use This Mac") void perform(manager.useLocal);
  else if (action === "Turn Off…") void perform(switchMode);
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
  remoteSession().webRequest.onBeforeRequest((details, callback) => {
    const decision = remoteRequest(details.url, manager.remote());
    callback({ cancel: decision !== "allow" });
    if (decision === "unconfirmed") void perform(manager.verify);
  });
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
