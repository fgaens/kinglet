import type { Profile } from "../../host/profile.ts";
import { HostMismatch, type HostConnection } from "./hostClient.ts";
import {
  hostLabel,
  lastContactText,
  newHost,
  reconcile,
  type Environment,
  type FirstLaunch,
  type RemoteAnswer,
  type RemoteHostFile,
  type SavedHost,
} from "./remoteHost.ts";
import type { RunningServer } from "./server.ts";

type Registration = "not-registered" | "enabled" | "requires-approval" | "not-found";
export interface HostPlatform {
  selection: () => Profile | null;
  save: (profile: Profile | null) => void;
  validate: (profile: Profile) => void;
  enroll: () => Profile;
  register: () => Registration;
  registration: () => Registration;
  unregister: () => Promise<void>;
  start: () => void;
  waitForStop: () => Promise<void>;
  reset: () => void;
  attach: (profile: Profile) => Promise<HostConnection>;
  restart: (profile: Profile) => Promise<boolean>;
  child: (home?: string) => Promise<RunningServer>;
  show: (url: string) => void;
  status: (message: string) => void;
  lost: (reason: string) => void;
  hasProfile: () => boolean;
  choose: () => Promise<FirstLaunch>;
  exit: () => void;
  remoteHost: () => RemoteHostFile;
  saveRemoteHost: (file: RemoteHostFile) => void;
  device: (url: string) => Promise<RemoteAnswer>;
  showRemote: (url: string) => void;
  close: () => void;
  replace: (current: SavedHost, next: Environment & { url: string }) => Promise<boolean>;
  signOut: (url: string) => Promise<boolean>;
  clear: (url?: string) => Promise<void>;
  flushDrafts: () => Promise<void>;
}

export const FLUSH_DRAFTS_SCRIPT = "window.kinglet?.flushDrafts?.()";
export const FLUSH_DRAFTS_MS = 2_000;

export interface PageContents {
  executeJavaScript: (code: string) => Promise<unknown>;
}

export const flushDrafts = (pages: ReadonlyArray<PageContents>, cap = FLUSH_DRAFTS_MS) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flushed = Promise.all(
    pages.map((page) => {
      try {
        return page.executeJavaScript(FLUSH_DRAFTS_SCRIPT).catch(() => undefined);
      } catch {
        return undefined;
      }
    }),
  ).then(() => undefined);
  const capped = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, cap);
  });
  return Promise.race([flushed, capped]).finally(() => clearTimeout(timer));
};

export class HostUnreachable extends Error {
  readonly url: string;
  readonly lastContactAt: string | null;
  constructor(url: string, lastContactAt: string | null, label: string, reason: string) {
    super(label + " did not answer. " + reason + "\n\n" + lastContactText(lastContactAt));
    this.url = url;
    this.lastContactAt = lastContactAt;
  }
}

const backgroundOn = "Turn off Run in Background before connecting to another host.";

export function lifecycle(platform: HostPlatform) {
  let child: RunningServer | null = null;
  let host: HostConnection | null = null;
  let selected: Profile | null = null;
  let allowed: string | null = null;
  let mode: "local" | "remote" = "local";
  let target: string | null = null;
  let confirmed = false;
  let shown = false;

  function leaveRemote() {
    if (mode !== "remote") return;
    mode = "local";
    target = null;
    confirmed = false;
    shown = false;
    platform.close();
  }

  async function local(home?: string) {
    if (child) return;
    leaveRemote();
    platform.status("Starting");
    const running = await platform.child(home);
    child = running;
    allowed = running.url;
    running.onUnexpectedExit((code) => {
      if (child !== running) return;
      child = null;
      allowed = null;
      platform.lost(
        ("The local server stopped (code " + code + ").\n\n" + running.recentOutput()).trim(),
      );
    });
    platform.show(running.signInUrl);
    platform.status("App-owned");
  }

  async function stopChild() {
    if (!child) return;
    allowed = null;
    await child.stop();
    child = null;
  }

  function detach() {
    if (!host) return;
    allowed = null;
    host.detach();
    host = null;
  }

  async function connect(retry = false) {
    selected = platform.selection();
    if (!selected) {
      const saved = platform.remoteHost();
      if (saved.selected === "remote" && saved.host)
        return remote(mode === "remote" && target ? target : saved.host.url);
      if (!platform.hasProfile()) return choose();
      return local();
    }
    leaveRemote();
    const profile = selected;
    platform.validate(profile);
    const state = platform.registration();
    if (state !== "enabled") {
      if (state === "requires-approval") {
        await local(profile.home);
        platform.status("Approval needed in Login Items & Extensions");
        return;
      }
      throw new Error("Background service unavailable. Turn it off before enabling it again.");
    }
    if (host?.alive()) return;
    if (retry) platform.reset();
    platform.status("Starting");
    await stopChild();
    platform.start();
    let attached: HostConnection;
    try {
      attached = await platform.attach(profile);
    } catch (error) {
      if (!(error instanceof HostMismatch) || !(await platform.restart(profile))) throw error;
      await platform.waitForStop();
      platform.reset();
      platform.start();
      attached = await platform.attach(profile);
    }
    if (!attached.alive()) throw new Error("Host disconnected.");
    host = attached;
    allowed = host.url;
    attached.onLost(() => {
      if (host !== attached) return;
      host = null;
      allowed = null;
      platform.lost("The background host disconnected. Reconnect to load its current state.");
    });
    platform.show(attached.signInUrl);
    platform.status("Running in background");
  }

  async function choose() {
    const choice = await platform.choose();
    if (choice === "quit") return platform.exit();
    if (choice === "local") return local();
    await open(choice.url);
  }

  const labelFor = (url: string) => {
    const saved = platform.remoteHost().host;
    return saved?.url === url ? hostLabel(saved) : new URL(url).host;
  };

  function touch(url: string) {
    const saved = platform.remoteHost();
    if (saved.host?.url === url)
      platform.saveRemoteHost({
        ...saved,
        host: { ...saved.host, lastContactAt: new Date().toISOString() },
      });
  }

  async function open(url: string) {
    if (selected) throw new Error(backgroundOn);
    const saved = platform.remoteHost();
    const keep =
      saved.host !== null && (saved.host.environmentId !== null || saved.host.url === url);
    platform.saveRemoteHost({ selected: "remote", host: keep ? saved.host : newHost(url) });
    await remote(url);
  }

  async function remote(url: string) {
    if (selected) throw new Error(backgroundOn);
    await stopChild();
    platform.close();
    mode = "remote";
    target = url;
    confirmed = false;
    shown = false;
    platform.status("Connecting");
    const answer = await platform.device(url);
    if (target !== url) return;
    if (answer.state === "unreachable") {
      platform.status("Unavailable");
      const saved = platform.remoteHost().host;
      throw new HostUnreachable(
        url,
        saved?.url === url ? saved.lastContactAt : null,
        labelFor(url),
        answer.reason,
      );
    }
    if (answer.state === "unlinked") touch(url);
    else if (!(await confirm(url, answer.environment))) return;
    platform.showRemote(url);
    shown = true;
    platform.status((confirmed ? "Connected to " : "Link this Mac on ") + labelFor(url));
  }

  async function confirm(url: string, environment: Environment) {
    const saved = platform.remoteHost();
    const decision = reconcile(saved.host, url, environment, new Date().toISOString());
    if (decision.kind === "mismatch") {
      confirmed = false;
      shown = false;
      platform.close();
      platform.status("Different host at " + new URL(url).host);
      throw new Error(
        "A different Kinglet host answers at " +
          url +
          ". Kinglet stopped using this address. To use that host, forget " +
          labelFor(url) +
          " in the Kinglet menu first.",
      );
    }
    const previous = saved.host;
    if (decision.kind === "replace" && previous) {
      if (!(await platform.replace(previous, { ...environment, url }))) {
        await platform.signOut(url).catch(() => false);
        await platform.clear(url);
        await remote(previous.url);
        return false;
      }
      platform.saveRemoteHost({ selected: "remote", host: decision.host });
      confirmed = true;
      await platform.signOut(previous.url).catch(() => false);
      await platform.clear(previous.url);
      return true;
    }
    platform.saveRemoteHost({ selected: "remote", host: decision.host });
    confirmed = true;
    return true;
  }

  async function verify() {
    if (mode !== "remote" || target === null || confirmed || !shown) return;
    const url = target;
    const answer = await platform.device(url);
    if (target !== url || confirmed || answer.state !== "linked") return;
    if (await confirm(url, answer.environment)) platform.status("Connected to " + labelFor(url));
  }

  async function useLocal() {
    if (mode !== "remote") return;
    platform.saveRemoteHost({ ...platform.remoteHost(), selected: "local" });
    await local();
  }

  async function forget() {
    const saved = platform.remoteHost();
    if (!saved.host) return true;
    const signedOut = await platform.signOut(saved.host.url).catch(() => false);
    const viewing = mode === "remote";
    if (viewing) {
      target = null;
      confirmed = false;
      shown = false;
      platform.close();
    }
    await platform.clear();
    platform.saveRemoteHost({ selected: "local", host: null });
    if (viewing) {
      mode = "local";
      await connect();
    }
    return signedOut;
  }

  async function enable() {
    if (!child || selected) throw new Error("Start the local server first.");
    const profile = platform.enroll();
    platform.reset();
    platform.save(profile);
    selected = profile;
    try {
      platform.register();
    } catch (error) {
      if (platform.registration() === "not-registered") {
        platform.save(null);
        selected = null;
      }
      throw error;
    }
    await connect();
  }

  async function disable() {
    if (!selected) return;
    const { home } = selected;
    detach();
    await platform.unregister();
    platform.save(null);
    selected = null;
    platform.reset();
    await local(home);
    platform.status("App-owned");
  }

  async function prepareUpdate() {
    if (selected) {
      if (!host?.alive()) throw new Error("Reconnect to the background host before updating.");
      const active = host;
      host = null;
      allowed = null;
      try {
        await active.stop();
        await platform.waitForStop();
      } finally {
        active.detach();
      }
    } else await stopChild();
  }
  async function quit() {
    await platform.flushDrafts();
    detach();
    await stopChild();
  }
  return {
    connect,
    enable,
    disable,
    quit,
    prepareUpdate,
    open,
    useLocal,
    forget,
    verify,
    selection: () => selected,
    mode: () => mode,
    remote: () => (mode === "remote" && target ? { origin: target, confirmed } : null),
    origin: () => (host && !host.alive() ? null : allowed),
    link: () =>
      mode === "remote" ? (shown ? target : null) : allowed ? (host ?? child)?.signInUrl : null,
  };
}
