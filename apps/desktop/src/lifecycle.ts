import type { Profile } from "../../host/profile.ts";
import { HostMismatch, type HostConnection } from "./hostClient.ts";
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
}

export function lifecycle(platform: HostPlatform) {
  let child: RunningServer | null = null;
  let host: HostConnection | null = null;
  let selected: Profile | null = null;
  let allowed: string | null = null;

  async function local(home?: string) {
    if (child) return;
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
    if (!selected) return local();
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
    detach();
    await stopChild();
  }
  return {
    connect,
    enable,
    disable,
    quit,
    prepareUpdate,
    selection: () => selected,
    origin: () => (host && !host.alive() ? null : allowed),
    link: () => (allowed ? (host ?? child)?.signInUrl : null),
  };
}
