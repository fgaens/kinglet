import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  cpSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  existsSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { beginAttempt, clearAttempts, lastAttempt, recordAttempt } from "../../host/failures.ts";
import {
  lockProfile,
  profileAt,
  ProfileBusy,
  verifyProfile,
  socketPath,
  selectedFile,
  selectedProfile,
  writePreference,
} from "../../host/profile.ts";
import { publishHost } from "../src/hostControl.ts";
import {
  attachHost,
  HostMismatch,
  parseLink,
  permittedRequest,
  stopHost,
} from "../../desktop/src/hostClient.ts";
import pkg from "../../desktop/package.json" with { type: "json" };

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "kinglet-host-"));
  vi.stubEnv("HOME", home);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

it("excludes another process through a symlink until the owner dies", async () => {
  const alias = join(home, "alias");
  symlinkSync(home, alias);
  const path = new URL("../../host/profile.ts", import.meta.url).href;
  const child = spawn(process.execPath, [
    "--input-type=module",
    "-e",
    "import {lockProfile} from " +
      JSON.stringify(path) +
      ";process.once('exit',lockProfile(process.argv[1]));console.log('locked');setInterval(()=>{},10000)",
    home,
  ]);
  try {
    await once(child.stdout, "data");
    expect(() => lockProfile(alias)).toThrow(ProfileBusy);
    expect(existsSync(join(home, "userdata", "kinglet.sqlite"))).toBe(false);
    const other = lockProfile(join(home, "other"));
    other();
  } finally {
    const exit = once(child, "exit");
    child.kill("SIGKILL");
    await exit;
  }
  const id = profileAt(home).id;
  const release = lockProfile(alias);
  release();
  expect(profileAt(alias).id).toBe(id);
});

it("rejects replaced, missing and explicitly different profiles before creation", () => {
  lockProfile(home)();
  const profile = profileAt(home);
  writePreference(selectedFile(), profile);
  expect(selectedProfile()).toEqual(profile);
  const other = join(home, "other");
  expect(() => lockProfile(other, { ...profile, home: other })).toThrow();
  expect(existsSync(other)).toBe(false);
  lockProfile(other)();
  expect(() => verifyProfile(profile, other)).toThrow("Expected");
  expect(() => lockProfile(other, { ...profile, home: other })).toThrow("Expected");
  expect(() => lockProfile(join(home, "userdata", "profile-id"))).not.toThrow(ProfileBusy);
});

it("keeps one identity across modes and copies, and refuses a damaged one untouched", () => {
  lockProfile(home)();
  const profile = profileAt(home);
  lockProfile(home, profile)();
  expect(profileAt(home)).toEqual(profile);
  const copy = join(home, "..", "kinglet-copy-" + profile.id);
  try {
    cpSync(home, copy, { recursive: true });
    lockProfile(copy)();
    expect(profileAt(copy).id).toBe(profile.id);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
  const file = join(home, "userdata", "profile-id");
  writeFileSync(file, "not-a-uuid");
  expect(() => lockProfile(home)).toThrow(file);
  expect(readFileSync(file, "utf8")).toBe("not-a-uuid");
});

it("limits repeated failures and clears the latch on retry", () => {
  expect([1, 2, 3, 4].map(() => beginAttempt("id"))).toEqual([1, 2, 3, null]);
  expect(lastAttempt("id")?.reason).toBe("Host stopped unexpectedly");
  expect(beginAttempt("id")).toBeNull();
  clearAttempts();
  expect(beginAttempt("id")).toBe(1);
});

it("refuses symlinked runtime directories and leaves unrelated files intact", async () => {
  const short = mkdtempSync("/tmp/kh-");
  try {
    lockProfile(short)();
    const profile = profileAt(short);
    const run = join(profile.home, "run");
    symlinkSync(home, run);
    expect(() => socketPath(profile)).toThrow("Unsafe");
    rmSync(run);
    mkdirSync(run, { mode: 0o700 });
    const path = socketPath(profile);
    writeFileSync(path, "keep");
    await expect(publishHost(profile, vi.fn())).rejects.toThrow("Unsafe");
    expect(readFileSync(path, "utf8")).toBe("keep");
  } finally {
    rmSync(short, { recursive: true, force: true });
  }
});

it("waits for readiness on a private channel and detects a lost host", async () => {
  const path = join(home, "long".repeat(28));
  const release = lockProfile(path);
  const profile = profileAt(path);
  const stop = vi.fn();
  const control = await publishHost(profile, stop);
  const link = "http://127.0.0.1:39101/sign-in#key=" + "a".repeat(43);
  try {
    expect(Buffer.byteLength(socketPath(profile))).toBeLessThan(104);
    await expect(attachHost(profile, "old", vi.fn())).rejects.toThrow(HostMismatch);
    const stages: string[] = [];
    const client = await attachHost(profile, pkg.version, (stage) => {
      stages.push(stage);
      if (stage === "Starting") control.progress("Opening database");
      if (stage === "Opening database") control.progress("Ready", link);
    });
    expect(stages).toEqual(["Starting", "Opening database", "Ready"]);
    expect(client.signInUrl).toBe(link);
    const lost = new Promise<void>((resolve) => client.onLost(resolve));
    control.close();
    await lost;
    expect(client.alive()).toBe(false);
    expect(stop).not.toHaveBeenCalled();
  } finally {
    control.close();
    release();
    rmSync(join(socketPath(profile), ".."), { recursive: true, force: true });
  }
});

it("never loads stale credentials from malformed links or a disconnected origin", () => {
  const key = "x".repeat(43);
  for (const origin of [
    "http://localhost:3000",
    "http://127.0.0.1:70@other.test",
    "https://127.0.0.1:70",
    "http://127.0.0.1:65536",
  ]) {
    expect(() => parseLink(origin + "/sign-in#key=" + key)).toThrow();
  }
  for (const url of [
    "http://127.0.0.1:3010/",
    "http://127.0.0.1:3010/api/session",
    "ws://127.0.0.1:3010/ws",
  ]) {
    expect(permittedRequest(url, "http://127.0.0.1:3010")).toBe(true);
    expect(permittedRequest(url, null)).toBe(false);
    expect(permittedRequest(url, "http://127.0.0.1:3011")).toBe(false);
  }
});

it("ignores failures recorded before this attach and stops a host without attaching", async () => {
  const short = mkdtempSync("/tmp/kh-");
  try {
    lockProfile(short)();
    const profile = profileAt(short);
    recordAttempt(profile.id, 1, "Profile in use");
    await expect(attachHost(profile, pkg.version, vi.fn(), 500)).rejects.toThrow(
      "Waiting for the host",
    );
    recordAttempt(profile.id, 3, "Startup failed");
    await expect(attachHost(profile, pkg.version, vi.fn(), 500)).rejects.toThrow(
      "Automatic retries stopped",
    );
    const control = await publishHost(profile, () => control.close());
    await stopHost(profile);
    await expect(stopHost(profile)).resolves.toBeUndefined();
  } finally {
    rmSync(short, { recursive: true, force: true });
  }
});
