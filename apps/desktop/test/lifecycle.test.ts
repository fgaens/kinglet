import { describe, expect, it, vi } from "vitest";
import type { Profile } from "../../host/profile.ts";
import { HostMismatch, type HostConnection } from "../src/hostClient.ts";
import {
  FLUSH_DRAFTS_MS,
  flushDrafts,
  HostUnreachable,
  lifecycle,
  type HostPlatform,
  type PageContents,
} from "../src/lifecycle.ts";
import {
  noRemoteHost,
  type FirstLaunch,
  type RemoteAnswer,
  type RemoteHostFile,
  type SavedHost,
} from "../src/remoteHost.ts";
import type { RunningServer } from "../src/server.ts";

const profile: Profile = {
  home: "/Users/jane/.kinglet",
  id: "6f1c2a3e-1b2c-4d5e-8f90-123456789abc",
};

const fakeChild = (port: number) => {
  let exit: ((code: number) => void) | undefined;
  const server: RunningServer & { crash: (code: number) => void } = {
    url: "http://127.0.0.1:" + port,
    signInUrl: "http://127.0.0.1:" + port + "/sign-in#key=child",
    recentOutput: () => "",
    onUnexpectedExit: (listener) => (exit = listener),
    stop: vi.fn(async () => {}),
    crash: (code) => exit?.(code),
  };
  return server;
};

const fakeHost = (port: number) => {
  let alive = true;
  let lost: (() => void) | undefined;
  const connection: HostConnection & { drop: () => void } = {
    url: "http://127.0.0.1:" + port,
    signInUrl: "http://127.0.0.1:" + port + "/sign-in#key=host",
    alive: () => alive,
    onLost: (handler) => (lost = handler),
    detach: vi.fn(() => {
      alive = false;
    }),
    stop: vi.fn(async () => {
      alive = false;
    }),
    drop: () => {
      alive = false;
      lost?.();
    },
  };
  return connection;
};

const address = "https://kinglet.tail1234.ts.net";
const moved = "https://kinglet.tail1234.ts.net:8443";
const other = "https://office.tail1234.ts.net";
const homeMac: SavedHost = {
  url: address,
  environmentId: "env-home",
  name: "Home Mac",
  lastContactAt: "2026-12-18T09:30:00.000Z",
};
const linked = (id: string, name: string): RemoteAnswer => ({
  state: "linked",
  environment: { id, name },
});

const setup = (
  initial: Profile | null = null,
  options: { profile?: boolean; remote?: RemoteHostFile; answer?: RemoteAnswer } = {},
) => {
  let saved = initial;
  let remoteFile = options.remote ?? noRemoteHost;
  let state: ReturnType<HostPlatform["registration"]> = initial ? "enabled" : "not-registered";
  const children: Array<ReturnType<typeof fakeChild>> = [];
  const hosts: Array<ReturnType<typeof fakeHost>> = [];
  const platform = {
    selection: () => saved,
    save: vi.fn((next: Profile | null) => {
      saved = next;
    }),
    validate: vi.fn(),
    enroll: () => profile,
    register: vi.fn((): ReturnType<HostPlatform["register"]> => {
      state = "enabled";
      return state;
    }),
    registration: () => state,
    unregister: vi.fn(async () => {
      state = "not-registered";
    }),
    start: vi.fn(),
    waitForStop: vi.fn(async () => {}),
    reset: vi.fn(),
    attach: vi.fn(async () => {
      const host = fakeHost(4900 + hosts.length);
      hosts.push(host);
      return host;
    }),
    child: vi.fn(async () => {
      const child = fakeChild(4800 + children.length);
      children.push(child);
      return child;
    }),
    restart: vi.fn(async () => true),
    show: vi.fn(),
    status: vi.fn(),
    lost: vi.fn(),
    hasProfile: vi.fn(() => options.profile ?? true),
    choose: vi.fn(async (): Promise<FirstLaunch> => "local"),
    exit: vi.fn(),
    remoteHost: () => remoteFile,
    saveRemoteHost: vi.fn((next: RemoteHostFile) => {
      remoteFile = next;
    }),
    device: vi.fn(
      async (_url: string): Promise<RemoteAnswer> => options.answer ?? { state: "unlinked" },
    ),
    showRemote: vi.fn(),
    close: vi.fn(),
    replace: vi.fn(async () => true),
    signOut: vi.fn(async () => true),
    clear: vi.fn(async () => {}),
    flushDrafts: vi.fn(async () => {}),
  } satisfies HostPlatform;
  const setState = (next: typeof state) => (state = next);
  const remoteHost = () => remoteFile;
  return { platform, manager: lifecycle(platform), children, hosts, setState, remoteHost };
};

describe("lifecycle", () => {
  it("runs an app-owned server by default and stops it on quit", async () => {
    const { platform, manager, children } = setup();
    await manager.connect();
    expect(platform.start).not.toHaveBeenCalled();
    expect(platform.show).toHaveBeenCalledWith(children[0]!.signInUrl);
    expect(manager.origin()).toBe(children[0]!.url);
    await manager.quit();
    expect(children[0]!.stop).toHaveBeenCalled();
    expect(manager.origin()).toBeNull();
  });

  it("hands the profile from the child to the background host on enable", async () => {
    const { platform, manager, children, hosts } = setup();
    await manager.connect();
    await manager.enable();
    expect(platform.save).toHaveBeenCalledWith(profile);
    expect(children[0]!.stop).toHaveBeenCalled();
    expect(platform.start).toHaveBeenCalledTimes(1);
    expect(manager.origin()).toBe(hosts[0]!.url);
    expect(manager.link()).toBe(hosts[0]!.signInUrl);
  });

  it("undoes the selection when macOS refuses registration", async () => {
    const { platform, manager } = setup();
    await manager.connect();
    platform.register.mockImplementationOnce(() => {
      throw new Error("macOS did not register the background host.");
    });
    await expect(manager.enable()).rejects.toThrow("did not register");
    expect(manager.selection()).toBeNull();
    expect(platform.start).not.toHaveBeenCalled();
  });

  it("keeps the child while approval is pending", async () => {
    const { platform, manager, children, setState } = setup();
    await manager.connect();
    platform.register.mockImplementationOnce(() => {
      setState("requires-approval");
      return "requires-approval";
    });
    await manager.enable();
    expect(children[0]!.stop).not.toHaveBeenCalled();
    expect(platform.start).not.toHaveBeenCalled();
    expect(manager.origin()).toBe(children[0]!.url);
    expect(platform.status).toHaveBeenLastCalledWith("Approval needed in Login Items & Extensions");
  });

  it("detaches on quit without stopping the host", async () => {
    const { manager, hosts } = setup(profile);
    await manager.connect();
    await manager.quit();
    expect(hosts[0]!.detach).toHaveBeenCalled();
    expect(hosts[0]!.stop).not.toHaveBeenCalled();
  });

  it("revokes the origin as soon as the host channel is lost", async () => {
    const { platform, manager, hosts } = setup(profile);
    await manager.connect();
    hosts[0]!.drop();
    expect(manager.origin()).toBeNull();
    expect(platform.lost).toHaveBeenCalled();
    await manager.connect(true);
    expect(platform.reset).toHaveBeenCalled();
    expect(manager.origin()).toBe(hosts[1]!.url);
  });

  it("resumes an app-owned server on the same home after disable", async () => {
    const { platform, manager, children } = setup(profile);
    await manager.connect();
    await manager.disable();
    expect(platform.unregister).toHaveBeenCalled();
    expect(platform.save).toHaveBeenLastCalledWith(null);
    expect(platform.child).toHaveBeenCalledWith(profile.home);
    expect(manager.origin()).toBe(children[0]!.url);
  });

  it("refuses an external service that is no longer registered", async () => {
    const { manager, setState } = setup(profile);
    setState("not-registered");
    await expect(manager.connect()).rejects.toThrow("unavailable");
  });

  it("stops the host and confirms exit before an update", async () => {
    const { platform, manager, hosts } = setup(profile);
    await manager.connect();
    await manager.prepareUpdate();
    expect(hosts[0]!.stop).toHaveBeenCalled();
    expect(platform.waitForStop).toHaveBeenCalled();
    expect(manager.origin()).toBeNull();
    hosts[0]!.drop();
    expect(platform.lost).not.toHaveBeenCalled();
  });

  it("refuses to update while the host is disconnected", async () => {
    const { manager, hosts } = setup(profile);
    await manager.connect();
    hosts[0]!.drop();
    await expect(manager.prepareUpdate()).rejects.toThrow("Reconnect");
  });

  it("reports an unexpected child exit", async () => {
    const { platform, manager, children } = setup();
    await manager.connect();
    children[0]!.crash(1);
    expect(manager.origin()).toBeNull();
    expect(platform.lost).toHaveBeenCalledWith("The local server stopped (code 1).");
  });

  it("restarts a host from another build only after confirmation", async () => {
    const { platform, manager, hosts } = setup(profile);
    platform.attach.mockRejectedValueOnce(new HostMismatch());
    await manager.connect();
    expect(platform.restart).toHaveBeenCalledWith(profile);
    expect(platform.waitForStop).toHaveBeenCalled();
    expect(platform.start).toHaveBeenCalledTimes(2);
    expect(manager.origin()).toBe(hosts[0]!.url);
  });

  it("keeps the mismatched host when the restart is declined", async () => {
    const { platform, manager } = setup(profile);
    platform.attach.mockRejectedValueOnce(new HostMismatch());
    platform.restart.mockResolvedValueOnce(false);
    await expect(manager.connect()).rejects.toThrow(HostMismatch);
    expect(platform.waitForStop).not.toHaveBeenCalled();
    expect(manager.origin()).toBeNull();
  });
});

const expectNoLocalServer = (platform: ReturnType<typeof setup>["platform"]) => {
  expect(platform.child).not.toHaveBeenCalled();
  expect(platform.start).not.toHaveBeenCalled();
  expect(platform.attach).not.toHaveBeenCalled();
  expect(platform.waitForStop).not.toHaveBeenCalled();
  expect(platform.unregister).not.toHaveBeenCalled();
};

describe("remote mode", () => {
  it("reopens the saved host without starting, attaching to or stopping a server", async () => {
    const { platform, manager } = setup(null, {
      remote: { selected: "remote", host: homeMac },
      answer: linked("env-home", "Home Mac"),
    });
    await manager.connect();
    expect(platform.showRemote).toHaveBeenCalledWith(address);
    expect(manager.remote()).toEqual({ origin: address, confirmed: true });
    expect(manager.link()).toBe(address);
    expect(manager.origin()).toBeNull();
    expect(platform.status).toHaveBeenLastCalledWith("Connected to Home Mac");
    await manager.connect(true);
    await manager.prepareUpdate();
    await manager.quit();
    await expect(manager.enable()).rejects.toThrow("Start the local server first");
    expectNoLocalServer(platform);
    expect(platform.choose).not.toHaveBeenCalled();
  });

  it("stops the app-owned server and keeps the profile when switching to the saved host", async () => {
    const { platform, manager, children, remoteHost } = setup(null, {
      remote: { selected: "local", host: homeMac },
      answer: linked("env-home", "Home Mac"),
    });
    await manager.connect();
    await manager.open(address);
    expect(children[0]!.stop).toHaveBeenCalledTimes(1);
    expect(platform.child).toHaveBeenCalledTimes(1);
    expect(platform.showRemote).toHaveBeenCalledWith(address);
    expect(manager.origin()).toBeNull();
    expect(remoteHost().selected).toBe("remote");
    expect(platform.clear).not.toHaveBeenCalled();
  });

  it("blocks the socket until the host's environment is checked after linking", async () => {
    const { platform, manager, remoteHost } = setup(null, {
      remote: { selected: "remote", host: homeMac },
    });
    await manager.connect();
    expect(platform.showRemote).toHaveBeenCalledWith(address);
    expect(manager.remote()).toEqual({ origin: address, confirmed: false });
    expect(platform.status).toHaveBeenLastCalledWith("Link this Mac on Home Mac");
    expect(remoteHost().host?.lastContactAt).not.toBe(homeMac.lastContactAt);
    platform.device.mockResolvedValueOnce(linked("env-home", "Home Mac"));
    await manager.verify();
    expect(manager.remote()).toEqual({ origin: address, confirmed: true });
    expect(platform.status).toHaveBeenLastCalledWith("Connected to Home Mac");
  });

  it("updates the address when the saved environment answers at a new one", async () => {
    const { platform, manager, remoteHost } = setup(null, {
      remote: { selected: "remote", host: homeMac },
    });
    await manager.open(moved);
    expect(remoteHost().host).toEqual(homeMac);
    platform.device.mockResolvedValueOnce(linked("env-home", "Home Mac"));
    await manager.verify();
    expect(platform.replace).not.toHaveBeenCalled();
    expect(remoteHost()).toEqual({
      selected: "remote",
      host: { ...homeMac, url: moved, lastContactAt: expect.any(String) },
    });
    expect(manager.remote()).toEqual({ origin: moved, confirmed: true });
  });

  it("stops at the saved address when another environment answers there", async () => {
    const { platform, manager, remoteHost } = setup(null, {
      remote: { selected: "remote", host: homeMac },
      answer: linked("env-office", "Office Mac"),
    });
    await expect(manager.connect()).rejects.toThrow("A different Kinglet host answers at");
    expect(platform.showRemote).not.toHaveBeenCalled();
    expect(manager.link()).toBeNull();
    expect(manager.remote()).toEqual({ origin: address, confirmed: false });
    expect(remoteHost().host).toEqual(homeMac);
    await expect(manager.connect(true)).rejects.toThrow("different Kinglet host");
    expectNoLocalServer(platform);
  });

  it("closes the window when another environment answers after linking", async () => {
    const { platform, manager } = setup(null, { remote: { selected: "remote", host: homeMac } });
    await manager.connect();
    platform.close.mockClear();
    platform.device.mockResolvedValueOnce(linked("env-office", "Office Mac"));
    await expect(manager.verify()).rejects.toThrow("different Kinglet host");
    expect(platform.close).toHaveBeenCalled();
    expect(manager.link()).toBeNull();
    expect(manager.remote()?.confirmed).toBe(false);
  });

  it("forgets a reachable host by signing out through its page before clearing", async () => {
    const { platform, manager, children, remoteHost } = setup(null, {
      remote: { selected: "remote", host: homeMac },
      answer: linked("env-home", "Home Mac"),
    });
    await manager.connect();
    await expect(manager.forget()).resolves.toBe(true);
    expect(platform.signOut).toHaveBeenCalledWith(address);
    expect(platform.clear).toHaveBeenCalledWith();
    expect(platform.signOut.mock.invocationCallOrder[0]!).toBeLessThan(
      platform.clear.mock.invocationCallOrder[0]!,
    );
    expect(remoteHost()).toEqual(noRemoteHost);
    expect(manager.remote()).toBeNull();
    expect(platform.show).toHaveBeenCalledWith(children[0]!.signInUrl);
  });

  it("clears the host's data when it cannot be reached to sign out", async () => {
    const { platform, manager, remoteHost } = setup(null, {
      remote: { selected: "local", host: homeMac },
    });
    await manager.connect();
    platform.signOut.mockRejectedValueOnce(new Error("Timed out."));
    await expect(manager.forget()).resolves.toBe(false);
    expect(platform.clear).toHaveBeenCalledWith();
    expect(remoteHost()).toEqual(noRemoteHost);
    expect(platform.child).toHaveBeenCalledTimes(1);
  });

  it("asks again after forgetting the host on a Mac without a profile", async () => {
    const { platform, manager } = setup(null, {
      profile: false,
      remote: { selected: "remote", host: homeMac },
    });
    await manager.connect();
    platform.choose.mockResolvedValueOnce("quit");
    await manager.forget();
    expect(platform.choose).toHaveBeenCalledTimes(1);
    expect(platform.exit).toHaveBeenCalled();
    expectNoLocalServer(platform);
  });
});

describe("connecting to a host", () => {
  it("asks on a Mac without a profile and starts no server for a host", async () => {
    const { platform, manager, remoteHost } = setup(null, { profile: false });
    platform.choose.mockResolvedValueOnce({ url: address });
    await manager.connect();
    expect(platform.choose).toHaveBeenCalledTimes(1);
    expect(remoteHost()).toEqual({
      selected: "remote",
      host: { url: address, environmentId: null, name: null, lastContactAt: expect.any(String) },
    });
    expect(platform.showRemote).toHaveBeenCalledWith(address);
    expectNoLocalServer(platform);
  });

  it("sets up this Mac or quits from the first-launch choice", async () => {
    const first = setup(null, { profile: false });
    await first.manager.connect();
    expect(first.platform.child).toHaveBeenCalledTimes(1);
    const second = setup(null, { profile: false });
    second.platform.choose.mockResolvedValueOnce("quit");
    await second.manager.connect();
    expect(second.platform.exit).toHaveBeenCalled();
    expectNoLocalServer(second.platform);
  });

  it("starts as before without asking on a Mac with a profile", async () => {
    const { platform, manager, children } = setup();
    await manager.connect();
    expect(platform.choose).not.toHaveBeenCalled();
    expect(platform.device).not.toHaveBeenCalled();
    expect(manager.origin()).toBe(children[0]!.url);
  });

  it("refuses a host while Run in Background is on", async () => {
    const { platform, manager, hosts } = setup(profile, {
      remote: { selected: "local", host: homeMac },
    });
    await manager.connect();
    await expect(manager.open(other)).rejects.toThrow("Turn off Run in Background");
    expect(platform.device).not.toHaveBeenCalled();
    expect(hosts[0]!.detach).not.toHaveBeenCalled();
    expect(manager.origin()).toBe(hosts[0]!.url);
  });

  it("replaces the saved host after confirmation and forgets the old one", async () => {
    const { platform, manager, remoteHost } = setup(null, {
      remote: { selected: "remote", host: homeMac },
    });
    await manager.open(other);
    platform.device.mockResolvedValueOnce(linked("env-office", "Office Mac"));
    await manager.verify();
    expect(platform.replace).toHaveBeenCalledWith(homeMac, {
      id: "env-office",
      name: "Office Mac",
      url: other,
    });
    expect(remoteHost()).toEqual({
      selected: "remote",
      host: {
        url: other,
        environmentId: "env-office",
        name: "Office Mac",
        lastContactAt: expect.any(String),
      },
    });
    expect(platform.signOut).toHaveBeenCalledWith(address);
    expect(platform.clear).toHaveBeenCalledWith(address);
    expect(manager.remote()).toEqual({ origin: other, confirmed: true });
  });

  it("keeps the saved host when the replacement is declined", async () => {
    const { platform, manager, remoteHost } = setup(null, {
      remote: { selected: "remote", host: homeMac },
    });
    await manager.open(other);
    platform.replace.mockResolvedValueOnce(false);
    platform.device
      .mockResolvedValueOnce(linked("env-office", "Office Mac"))
      .mockResolvedValueOnce(linked("env-home", "Home Mac"));
    await manager.verify();
    expect(platform.signOut).toHaveBeenCalledWith(other);
    expect(platform.clear).toHaveBeenCalledWith(other);
    expect(platform.showRemote).toHaveBeenLastCalledWith(address);
    expect(remoteHost().host).toMatchObject({ url: address, environmentId: "env-home" });
    expect(manager.remote()).toEqual({ origin: address, confirmed: true });
  });

  it("offers Retry and Use This Mac without starting a server when the host is unreachable", async () => {
    const { platform, manager, remoteHost } = setup(null, {
      profile: false,
      remote: { selected: "remote", host: homeMac },
      answer: { state: "unreachable", reason: "Check that the host is awake." },
    });
    const failure = await manager.connect().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(HostUnreachable);
    expect((failure as HostUnreachable).lastContactAt).toBe(homeMac.lastContactAt);
    expect((failure as HostUnreachable).message).toContain("Home Mac did not answer.");
    expect((failure as HostUnreachable).message).toContain("Last reached");
    expect(platform.status).toHaveBeenLastCalledWith("Unavailable");
    expect(platform.showRemote).not.toHaveBeenCalled();
    await expect(manager.connect(true)).rejects.toBeInstanceOf(HostUnreachable);
    expect(platform.device).toHaveBeenCalledTimes(2);
    expectNoLocalServer(platform);
    expect(platform.choose).not.toHaveBeenCalled();
    await manager.useLocal();
    expect(platform.child).toHaveBeenCalledTimes(1);
    expect(remoteHost()).toEqual({ selected: "local", host: homeMac });
    expect(manager.remote()).toBeNull();
  });
});

describe("quitting with open drafts", () => {
  const page = (window: object): PageContents => ({
    executeJavaScript: async (code) => new Function("window", `return ${code}`)(window),
  });

  it("saves the drafts in each window before stopping the server", async () => {
    const { platform, manager, children } = setup();
    await manager.connect();
    const order: Array<string> = [];
    platform.flushDrafts.mockImplementation(async () => void order.push("flush"));
    vi.mocked(children[0]!.stop).mockImplementation(async () => void order.push("stop"));
    await manager.quit();
    expect(order).toEqual(["flush", "stop"]);
  });

  it("waits for every window to save", async () => {
    const saved: Array<string> = [];
    const window = (name: string) => ({
      kinglet: {
        flushDrafts: () =>
          new Promise<void>((resolve) =>
            setTimeout(() => {
              saved.push(name);
              resolve();
            }, 10),
          ),
      },
    });
    await flushDrafts([page(window("main")), page(window("second"))]);
    expect(saved.toSorted()).toEqual(["main", "second"]);
  });

  it("stops waiting after 2 seconds", async () => {
    vi.useFakeTimers();
    try {
      let done = false;
      const stuck = page({ kinglet: { flushDrafts: () => new Promise<void>(() => undefined) } });
      const flushing = flushDrafts([stuck]).then(() => {
        done = true;
      });
      await vi.advanceTimersByTimeAsync(FLUSH_DRAFTS_MS - 1);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await flushing;
      expect(done).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not wait for a window without the function", async () => {
    vi.useFakeTimers();
    try {
      let done = false;
      const flushing = flushDrafts([
        page({}),
        page({ kinglet: {} }),
        { executeJavaScript: () => Promise.reject(new Error("Render frame was disposed")) },
      ]).then(() => {
        done = true;
      });
      await vi.advanceTimersByTimeAsync(0);
      await flushing;
      expect(done).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
