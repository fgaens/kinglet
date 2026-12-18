import { execFileSync } from "node:child_process";
import { release } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { app } from "electron";
import { label, drainMs } from "../../host/profile.ts";

const options = { type: "agentService", serviceName: label + ".plist" } as const;
const job = "gui/" + process.getuid?.() + "/" + label;

export function supportsHost() {
  if (
    process.platform !== "darwin" ||
    parseInt(release()) < 22 ||
    !app.isPackaged ||
    !app.isInApplicationsFolder()
  )
    return false;
  try {
    execFileSync(
      "/usr/bin/codesign",
      [
        "--verify",
        "-R",
        "anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists",
        process.execPath,
      ],
      { stdio: "ignore" },
    );
    return true;
  } catch {
    return false;
  }
}

export const registration = () => app.getLoginItemSettings(options).status;
export function register() {
  app.setLoginItemSettings({ ...options, openAtLogin: true });
  const state = registration();
  if (state !== "enabled" && state !== "requires-approval")
    throw new Error("macOS did not register the background host.");
  return state;
}
export function kickstart() {
  if (registration() !== "enabled")
    throw new Error("Allow Kinglet in System Settings → General → Login Items & Extensions.");
  execFileSync("/bin/launchctl", ["kickstart", job], { stdio: "ignore", timeout: 5000 });
}

function running() {
  try {
    return /\n\s*pid = \d+/.test(
      execFileSync("/bin/launchctl", ["print", job], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 2000,
      }),
    );
  } catch (error) {
    if (error instanceof Error && "status" in error && error.status === 113) return false;
    throw new Error("Unable to verify the background service state.", { cause: error });
  }
}
export async function waitForStop() {
  const deadline = Date.now() + drainMs;
  while (running()) {
    if (Date.now() > deadline)
      throw new Error("Kinglet could not confirm the background host stopped.");
    await delay(200);
  }
}
export async function unregister() {
  if (registration() !== "not-registered")
    app.setLoginItemSettings({ ...options, openAtLogin: false });
  await waitForStop();
  if (registration() === "enabled" || registration() === "requires-approval")
    throw new Error("The background service is still registered.");
}
