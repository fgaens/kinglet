import { app, BrowserWindow, dialog, Menu, screen, session, shell } from "electron";
import * as NodePath from "node:path";
import { buildMenu } from "./menu.ts";
import { decideNavigation, isAppUrl } from "./navigation.ts";
import { choosePort, parsePort, readRememberedPort, rememberPort } from "./port.ts";
import { startServer, type RunningServer } from "./server.ts";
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

let server: RunningServer | null = null;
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
  if (server === null) return;
  const window = mainWindow ?? createWindow(server.signInUrl);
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

const boot = async () => {
  app.setAboutPanelOptions({
    applicationName: "Kinglet",
    applicationVersion: app.getVersion(),
    copyright: "MIT License",
    website: repositoryUrl,
  });
  const updates = setupUpdates();
  Menu.setApplicationMenu(
    buildMenu({
      onCheckForUpdates: () => void updates.checkInteractively(),
      onOpenSettings: openSettings,
    }),
  );

  const portFile = userDataFile("server-port");
  const preferred = parsePort(process.env["KINGLET_PORT"]) ?? readRememberedPort(portFile);
  const [path, port] = await Promise.all([resolveLoginShellPath(), choosePort(host, preferred)]);
  rememberPort(portFile, port);

  const resources = resourcesDir();
  server = await startServer({
    entry: NodePath.join(app.getAppPath(), "server", "server.mjs"),
    host,
    port,
    webDist: NodePath.join(resources, "web"),
    path,
  });
  server.onUnexpectedExit((code) => {
    if (quitting) return;
    dialog.showErrorBox(
      "Kinglet server stopped",
      `The server exited with code ${code}.\n\n${server?.recentOutput() ?? ""}`.slice(0, 4_000),
    );
    app.exit(1);
  });
  restrictPermissions(server.url);
  createWindow(server.signInUrl);
};

const shutdown = async () => {
  const running = server;
  server = null;
  if (running !== null) await running.stop();
};

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setName("Kinglet");
  app.on("second-instance", focusWindow);
  app.on("activate", focusWindow);
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app.on("before-quit", (event) => {
    if (server === null) return;
    quitting = true;
    event.preventDefault();
    void shutdown().finally(() => app.quit());
  });
  app
    .whenReady()
    .then(boot)
    .catch((error: unknown) => {
      const output =
        typeof error === "object" && error !== null && "output" in error
          ? String(error.output)
          : "";
      const message = error instanceof Error ? error.message : String(error);
      dialog.showErrorBox("Kinglet could not start", `${message}\n\n${output}`.slice(0, 4_000));
      app.exit(1);
    });
}
