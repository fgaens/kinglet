import { BrowserWindow, dialog } from "electron";
import { parseHostAddress, type FirstLaunch } from "./remoteHost.ts";

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (character) => "&#" + character.charCodeAt(0) + ";");

const page = (initial: string) => `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>Connect to Existing Host</title>
<style>
:root { color-scheme: light dark; font: 13px -apple-system, system-ui, sans-serif; }
body { margin: 0; padding: 20px; }
form { display: flex; flex-direction: column; gap: 10px; }
label { font-weight: 600; }
input { font: inherit; padding: 6px 8px; border-radius: 6px; border: 1px solid #8888; }
p { margin: 0; color: GrayText; }
#error { color: #d33; min-height: 1.2em; }
.buttons { display: flex; justify-content: flex-end; gap: 8px; }
button { font: inherit; padding: 4px 14px; }
</style>
</head>
<body>
<form>
<label for="address">Address of the Kinglet host</label>
<input id="address" name="address" type="text" autofocus spellcheck="false" autocomplete="off" placeholder="https://home-mac.tailnet-example.ts.net" value="${escapeHtml(initial)}">
<p>Use the https address shown under Remote access in Settings → Environments on the host.</p>
<p id="error" role="alert"></p>
<div class="buttons"><button type="button" id="cancel">Cancel</button><button type="submit">Connect</button></div>
</form>
</body>
</html>`;

const waitScript = `new Promise((resolve) => {
  const form = document.querySelector("form");
  form.addEventListener("submit", (event) => { event.preventDefault(); resolve(form.elements.address.value); }, { once: true });
  document.getElementById("cancel").addEventListener("click", () => resolve(null), { once: true });
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") resolve(null); }, { once: true });
})`;

export const askAddress = async (parent: BrowserWindow | null, initial: string) => {
  const window = new BrowserWindow({
    width: 480,
    height: 220,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title: "Connect to Existing Host",
    show: false,
    ...(parent ? { parent, modal: true } : {}),
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  const closed = new Promise<null>((resolve) => window.once("closed", () => resolve(null)));
  try {
    await window.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(page(initial)));
    window.show();
    for (;;) {
      const value: unknown = await Promise.race([
        window.webContents.executeJavaScript(waitScript, true),
        closed,
      ]);
      if (typeof value !== "string") return null;
      const address = parseHostAddress(value);
      if (address.ok) return address.url;
      await window.webContents.executeJavaScript(
        `document.getElementById("error").textContent = ${JSON.stringify(address.error)};`,
      );
    }
  } catch {
    return null;
  } finally {
    if (!window.isDestroyed()) window.destroy();
  }
};

export const chooseFirstLaunch = async (): Promise<FirstLaunch> => {
  for (;;) {
    const { response } = await dialog.showMessageBox({
      message: "Welcome to Kinglet",
      detail:
        "Set up Kinglet on this Mac to add your mail accounts here, or connect to the Kinglet host you already run on another computer. Connecting to a host keeps no mail profile on this Mac.",
      buttons: ["Set Up on This Mac", "Connect to Existing Host…", "Quit"],
      defaultId: 0,
      cancelId: 2,
    });
    if (response === 0) return "local";
    if (response === 2) return "quit";
    const url = await askAddress(null, "");
    if (url !== null) return { url };
  }
};
