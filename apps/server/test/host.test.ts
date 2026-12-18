import { spawn } from "node:child_process";
import { once } from "node:events";
import { createHash } from "node:crypto";
import {
  cpSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  existsSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { beginAttempt, clearAttempts, lastAttempt, recordAttempt } from "../../host/failures.ts";
import {
  lockProfile,
  platformUuid,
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
      ";process.once('exit',lockProfile(process.argv[1]).release);console.log('locked');setInterval(()=>{},10000)",
    home,
  ]);
  try {
    await once(child.stdout, "data");
    expect(() => lockProfile(alias)).toThrow(ProfileBusy);
    expect(existsSync(join(home, "userdata", "kinglet.sqlite"))).toBe(false);
    const other = lockProfile(join(home, "other")).release;
    other();
  } finally {
    const exit = once(child, "exit");
    child.kill("SIGKILL");
    await exit;
  }
  const id = profileAt(home).id;
  const { release } = lockProfile(alias);
  release();
  expect(profileAt(alias).id).toBe(id);
});

it("rejects replaced, missing and explicitly different profiles before creation", () => {
  lockProfile(home).release();
  const profile = profileAt(home);
  writePreference(selectedFile(), profile);
  expect(selectedProfile()).toEqual(profile);
  const other = join(home, "other");
  expect(() => lockProfile(other, { ...profile, home: other })).toThrow();
  expect(existsSync(other)).toBe(false);
  lockProfile(other).release();
  expect(() => verifyProfile(profile, other)).toThrow("Expected");
  expect(() => lockProfile(other, { ...profile, home: other })).toThrow("Expected");
  expect(() => lockProfile(join(home, "userdata", "profile-id"))).not.toThrow(ProfileBusy);
});

it("keeps one identity across modes and copies, and refuses a damaged one untouched", () => {
  lockProfile(home).release();
  const profile = profileAt(home);
  lockProfile(home, profile).release();
  expect(profileAt(home)).toEqual(profile);
  const copy = join(home, "..", "kinglet-copy-" + profile.id);
  try {
    cpSync(home, copy, { recursive: true });
    lockProfile(copy).release();
    expect(profileAt(copy).id).toBe(profile.id);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
  const file = join(home, "userdata", "profile-id");
  writeFileSync(file, "not-a-uuid");
  expect(() => lockProfile(home)).toThrow(file);
  expect(readFileSync(file, "utf8")).toBe("not-a-uuid");
});

const machineA = () => "A1B2C3D4-0000-4000-8000-00000000000A";
const machineB = () => "A1B2C3D4-0000-4000-8000-00000000000B";
const instanceFile = (path: string) => join(path, "userdata", "instance.json");
const savedInstance = (path: string) => JSON.parse(readFileSync(instanceFile(path), "utf8"));
const digestOf = (profileId: string, hardware: string) =>
  createHash("sha256")
    .update(profileId + ":" + hardware)
    .digest("hex");

it("sets the current machine as the baseline of a profile from before instances", () => {
  const before = lockProfile(home, undefined, () => null);
  before.release();
  expect(before.instance).toBeNull();
  expect(existsSync(instanceFile(home))).toBe(false);
  const profile = profileAt(home);
  const { instance, release } = lockProfile(home, undefined, machineA);
  release();
  expect(instance).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  expect(savedInstance(home)).toEqual({ id: instance, machine: digestOf(profile.id, machineA()) });
  expect(statSync(instanceFile(home)).mode & 0o777).toBe(0o600);
});

it("keeps the instance across restarts in the app, standalone and background modes", () => {
  const app = lockProfile(home, undefined, machineA);
  app.release();
  const profile = profileAt(home);
  const before = readFileSync(instanceFile(home), "utf8");
  const standalone = lockProfile(home, undefined, machineA);
  standalone.release();
  const background = lockProfile(home, profile, machineA);
  background.release();
  expect(app.instance).not.toBeNull();
  expect([standalone.instance, background.instance]).toEqual([app.instance, app.instance]);
  expect(readFileSync(instanceFile(home), "utf8")).toBe(before);
});

it("gives a copy on another machine a new instance and leaves the original's", () => {
  const original = lockProfile(home, undefined, machineA);
  original.release();
  const profile = profileAt(home);
  const copy = join(home, "..", "kinglet-copy-" + profile.id);
  try {
    cpSync(home, copy, { recursive: true });
    const copied = lockProfile(copy, undefined, machineB);
    copied.release();
    expect(copied.instance).not.toBeNull();
    expect(copied.instance).not.toBe(original.instance);
    expect(profileAt(copy).id).toBe(profile.id);
    expect(savedInstance(copy).machine).toBe(digestOf(profile.id, machineB()));
    const again = lockProfile(copy, undefined, machineB);
    again.release();
    expect(again.instance).toBe(copied.instance);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
  const restarted = lockProfile(home, profile, machineA);
  restarted.release();
  expect(restarted.instance).toBe(original.instance);
});

it("has no instance without a hardware id and leaves the stored one alone", () => {
  lockProfile(home, undefined, machineA).release();
  const before = readFileSync(instanceFile(home), "utf8");
  for (const hardware of [() => null, () => ""]) {
    const { instance, release } = lockProfile(home, undefined, hardware);
    release();
    expect(instance).toBeNull();
  }
  expect(readFileSync(instanceFile(home), "utf8")).toBe(before);
});

it("treats a corrupt instance file as missing and keeps a lone valid id", () => {
  lockProfile(home, undefined, machineA).release();
  const profile = profileAt(home);
  const seen = new Set<string | null>();
  for (const contents of [
    "{not json",
    "null",
    JSON.stringify({ id: "not-a-uuid", machine: digestOf(profile.id, machineA()) }),
    JSON.stringify({ id: 5, machine: 5 }),
  ]) {
    writeFileSync(instanceFile(home), contents);
    const { instance, release } = lockProfile(home, undefined, machineA);
    release();
    expect(instance).not.toBeNull();
    expect(savedInstance(home)).toEqual({
      id: instance,
      machine: digestOf(profile.id, machineA()),
    });
    seen.add(instance);
  }
  expect(seen.size).toBe(4);
  const id = "0f6c2d8e-3b7a-4c1e-9d5f-8a2b4c6e0d13";
  writeFileSync(instanceFile(home), JSON.stringify({ id }));
  const { instance, release } = lockProfile(home, undefined, machineA);
  release();
  expect(instance).toBe(id);
  expect(savedInstance(home)).toEqual({ id, machine: digestOf(profile.id, machineA()) });
});

it("never writes the raw hardware id", () => {
  const raw = "RAW-HARDWARE-ID-7F3A9C";
  lockProfile(home, undefined, () => raw).release();
  const profile = profileAt(home);
  lockProfile(home, profile, () => raw).release();
  lockProfile(home, undefined, () => raw + "-other").release();
  const files = readdirSync(home, { recursive: true, encoding: "utf8" })
    .map((name) => join(home, name))
    .filter((path) => statSync(path).isFile());
  expect(files).toContain(instanceFile(home));
  for (const path of files) expect(readFileSync(path).includes(raw)).toBe(false);
});

it("reads the platform UUID from ioreg output", () => {
  const output =
    '+-o J316sAP  <class IOPlatformExpertDevice>\n    {\n      "IOPlatformSerialNumber" = "C02XXXXXXX"\n      "IOPlatformUUID" = "564D4B8E-1C2F-4A3B-9E7D-0F1A2B3C4D5E"\n    }\n';
  expect(platformUuid(output)).toBe("564D4B8E-1C2F-4A3B-9E7D-0F1A2B3C4D5E");
  expect(platformUuid("no device")).toBeNull();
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
    lockProfile(short).release();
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
  const { release } = lockProfile(path);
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
    lockProfile(short).release();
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
