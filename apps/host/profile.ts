import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const label = "app.kinglet.desktop.host";
export const protocol = 1;
export const busyExit = 73;
export const loopback = "127.0.0.1";
export const drainMs = 20_000;
export const runModeEnv = "KINGLET_RUN_MODE";
export const preferencesDir = () => join(homedir(), "Library", "Application Support", label);
export const selectedFile = () => join(preferencesDir(), "profile.json");
export const failureFile = () => join(preferencesDir(), "failure.json");
export const portFile = () => join(preferencesDir(), "port");
export const localHome = () => resolve(process.env["KINGLET_HOME"] ?? join(homedir(), ".kinglet"));
export interface Profile {
  home: string;
  id: string;
}
export type HardwareId = () => string | null;

export function privateDir(path: string) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)
    throw new Error("Unsafe Kinglet directory: " + path);
  return path;
}

export function writePreference(file: string, value: unknown) {
  privateDir(preferencesDir());
  writePrivate(file, value);
}

export function writePrivate(file: string, value: unknown) {
  const temp = file + "." + randomUUID();
  try {
    writeFileSync(temp, JSON.stringify(value), { mode: 0o600, flag: "wx" });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

export function selectedProfile(): Profile | null {
  if (!existsSync(selectedFile())) return null;
  privateDir(preferencesDir());
  const saved = JSON.parse(readFileSync(selectedFile(), "utf8"));
  if (
    typeof saved?.home !== "string" ||
    !isAbsolute(saved.home) ||
    typeof saved.id !== "string" ||
    !validId.test(saved.id)
  )
    throw new Error("Invalid background profile. Turn off background operation.");
  return { home: saved.home, id: saved.id };
}

const validId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const identityFile = (home: string) => join(home, "userdata", "profile-id");
export function profileAt(path: string): Profile {
  const home = realpathSync(path);
  const id = readFileSync(identityFile(home), "utf8").trim();
  if (!validId.test(id))
    throw new Error("Invalid Kinglet profile identity in " + identityFile(home));
  return { id, home };
}
export function verifyProfile(profile: Profile, override?: string) {
  const actual = profileAt(override ?? profile.home);
  if (actual.home !== profile.home || actual.id !== profile.id)
    throw new Error(
      "Expected the Kinglet profile at " + profile.home + ". Check KINGLET_HOME before continuing.",
    );
}

export const platformUuid = (output: string) =>
  /"IOPlatformUUID" = "([^"]+)"/.exec(output)?.[1] ?? null;

export function readHardwareId(): string | null {
  try {
    if (process.platform === "darwin")
      return platformUuid(
        execFileSync("/usr/sbin/ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"], {
          encoding: "utf8",
          timeout: 5000,
        }),
      );
    if (process.platform === "linux") return readFileSync("/etc/machine-id", "utf8").trim() || null;
    return null;
  } catch {
    return null;
  }
}

const instanceFile = (home: string) => join(home, "userdata", "instance.json");
function savedInstance(home: string) {
  try {
    const saved = JSON.parse(readFileSync(instanceFile(home), "utf8"));
    return {
      id: typeof saved?.id === "string" && validId.test(saved.id) ? (saved.id as string) : null,
      machine: typeof saved?.machine === "string" ? (saved.machine as string) : null,
    };
  } catch {
    return { id: null, machine: null };
  }
}

function claimInstance(profile: Profile, hardwareId: HardwareId) {
  const hardware = hardwareId();
  if (!hardware) return null;
  const machine = createHash("sha256")
    .update(profile.id + ":" + hardware)
    .digest("hex");
  const saved = savedInstance(profile.home);
  if (saved.id !== null && saved.machine === machine) return saved.id;
  const id = saved.id !== null && saved.machine === null ? saved.id : randomUUID();
  writePrivate(instanceFile(profile.home), { id, machine });
  return id;
}

export function socketPath(profile: Profile) {
  const dir = join(profile.home, "run");
  const short = Buffer.byteLength(join(dir, "host.sock")) < 104;
  const parent = short ? dir : join("/tmp", "kinglet-" + process.getuid?.() + "-" + profile.id);
  return join(privateDir(parent), "host.sock");
}

export class ProfileBusy extends Error {
  constructor(home: string) {
    super(
      "Kinglet profile already in use: " +
        home +
        ". Stop the other Kinglet server before retrying.",
    );
  }
}

export function lockProfile(
  home: string,
  expected?: Profile,
  hardwareId: HardwareId = readHardwareId,
) {
  if (expected) verifyProfile(expected, home);
  const data = join(home, "userdata");
  if (!expected) {
    mkdirSync(data, { recursive: true, mode: 0o700 });
    chmodSync(home, 0o700);
    chmodSync(data, 0o700);
  }
  const lock = new DatabaseSync(join(data, "owner.sqlite"));
  try {
    lock.exec("PRAGMA busy_timeout=0; BEGIN IMMEDIATE");
    if (expected) verifyProfile(expected, home);
    else if (!existsSync(identityFile(home)))
      writeFileSync(identityFile(home), randomUUID(), { mode: 0o600, flag: "wx" });
    const instance = claimInstance(profileAt(home), hardwareId);
    return { instance, release: () => lock.close() };
  } catch (error) {
    lock.close();
    if (error instanceof Error && "errcode" in error && error.errcode === 5)
      throw new ProfileBusy(home);
    throw error;
  }
}
