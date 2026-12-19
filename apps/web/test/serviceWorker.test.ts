import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LAUNCH_MESSAGE,
  precacheWorker,
  removalWorker,
  workerOptions,
  workerScript,
  type WorkerClient,
  type WorkerEvents,
  type WorkerScope,
} from "../src/worker/serviceWorker.ts";

const origin = "https://home-mac.tailnet-example.ts.net";
const csp =
  "default-src 'self'; script-src 'self'; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'";

const description = {
  build: "b7e3c1d9a2f4",
  precache: [
    "/appearance.js",
    "/assets/index-C7Jk74Wy.js",
    "/assets/index-CGJED5ns.css",
    "/icons/icon-192.png",
    "/index.html",
    "/manifest.webmanifest",
  ],
};

const cacheName = `kinglet-${description.build}`;

class FakeCache {
  readonly entries = new Map<string, Response>();
  put(path: string, response: Response) {
    this.entries.set(path, response);
    return Promise.resolve();
  }
  match(path: string) {
    return Promise.resolve(this.entries.get(path)?.clone());
  }
}

class FakeCaches {
  readonly stores = new Map<string, FakeCache>();
  open(name: string) {
    const store = this.stores.get(name) ?? new FakeCache();
    this.stores.set(name, store);
    return Promise.resolve(store);
  }
  keys() {
    return Promise.resolve([...this.stores.keys()]);
  }
  delete(name: string) {
    return Promise.resolve(this.stores.delete(name));
  }
  match(path: string, options: { readonly cacheName: string }) {
    return this.stores.get(options.cacheName)?.match(path) ?? Promise.resolve(undefined);
  }
}

const page = (body: string, status = 200) =>
  new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": csp },
  });

const buildFile = (path: string) =>
  path === "/index.html" ? page("<title>Kinglet</title>") : new Response(`file ${path}`);

type Network = (request: Request) => Promise<Response>;

const makeScope = (network: Network) => {
  const caches = new FakeCaches();
  const listeners = new Map<string, (event: never) => void>();
  const client = {
    id: "client-1",
    url: `${origin}/`,
    postMessage: vi.fn<(message: unknown, transfer: ReadonlyArray<Transferable>) => void>(),
    navigate: vi.fn<(url: string) => Promise<unknown>>(() => Promise.resolve(null)),
  };
  const scope = {
    location: { origin },
    caches: caches as unknown as CacheStorage,
    registration: { unregister: vi.fn(() => Promise.resolve(true)) },
    clients: {
      claim: vi.fn(() => Promise.resolve()),
      matchAll: vi.fn(() => Promise.resolve([client])),
    },
    fetch: vi.fn(network),
    skipWaiting: vi.fn(() => Promise.resolve()),
    addEventListener: <K extends keyof WorkerEvents>(
      type: K,
      listener: (event: WorkerEvents[K]) => void,
    ) => {
      listeners.set(type, listener as (event: never) => void);
    },
  } satisfies WorkerScope;
  const lifecycle = async (type: "install" | "activate") => {
    const pending: Array<Promise<unknown>> = [];
    listeners.get(type)?.({
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
    } as never);
    await Promise.all(pending);
  };
  const request = (
    path: string,
    init: {
      readonly mode?: RequestMode;
      readonly method?: string;
      readonly clientId?: string;
    } = {},
  ) => {
    let answer: Promise<Response> | null = null;
    const event = {
      request: { url: `${origin}${path}`, method: init.method ?? "GET", mode: init.mode ?? "cors" },
      resultingClientId: init.clientId ?? "",
      respondWith: (response: Promise<Response>) => {
        answer = response;
      },
      waitUntil: () => undefined,
    };
    listeners.get("fetch")?.(event as never);
    return answer as Promise<Response> | null;
  };
  const navigate = (path = "/", clientId = "client-1") =>
    request(path, { mode: "navigate", clientId });
  const message = (data: unknown, source: WorkerClient | null = client) =>
    listeners.get("message")?.({ data, source } as never);
  return { scope, caches, client, lifecycle, request, navigate, message, listeners };
};

const servingBuild: Network = (request) =>
  Promise.resolve(buildFile(new URL(request.url).pathname));

const installed = async (after: Network) => {
  let network = servingBuild;
  const worker = makeScope((request) => network(request));
  precacheWorker(worker.scope, workerOptions(description));
  await worker.lifecycle("install");
  await worker.lifecycle("activate");
  network = after;
  worker.scope.fetch.mockClear();
  return worker;
};

const storedPaths = (caches: FakeCaches) =>
  [...caches.stores.entries()].flatMap(([name, store]) =>
    [...store.entries.keys()].map((path) => `${name} ${path}`),
  );

describe("installing the worker", () => {
  it("precaches the build bypassing the HTTP cache, then takes over at once", async () => {
    const worker = makeScope(servingBuild);
    precacheWorker(worker.scope, workerOptions(description));
    await worker.lifecycle("install");
    const requested = worker.scope.fetch.mock.calls.map(([request]) => request);
    expect(requested.map((request) => request.url)).toEqual(
      description.precache.map((path) => `${origin}${path}`),
    );
    expect(requested.every((request) => request.cache === "reload")).toBe(true);
    expect(storedPaths(worker.caches)).toEqual(
      description.precache.map((path) => `${cacheName} ${path}`),
    );
    expect(worker.scope.skipWaiting).toHaveBeenCalledTimes(1);
  });

  it("fails the install when a build file is missing", async () => {
    const worker = makeScope((request) =>
      Promise.resolve(
        new URL(request.url).pathname === "/icons/icon-192.png"
          ? new Response("Not found", { status: 404 })
          : buildFile(new URL(request.url).pathname),
      ),
    );
    precacheWorker(worker.scope, workerOptions(description));
    await expect(worker.lifecycle("install")).rejects.toThrow("/icons/icon-192.png answered 404");
    expect(worker.scope.skipWaiting).not.toHaveBeenCalled();
  });

  it("deletes the caches of other builds on activate and claims the open pages", async () => {
    const worker = makeScope(servingBuild);
    await worker.caches.open("kinglet-a1b2c3d4e5f6");
    await worker.caches.open("someone-else");
    precacheWorker(worker.scope, workerOptions(description));
    await worker.lifecycle("install");
    await worker.lifecycle("activate");
    expect(await worker.caches.keys()).toEqual(["someone-else", cacheName]);
    expect(worker.scope.clients.claim).toHaveBeenCalledTimes(1);
  });
});

describe("page loads", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("passes a page from the network through", async () => {
    const worker = await installed(() => Promise.resolve(page("<title>Fresh</title>")));
    const response = await worker.navigate();
    expect(await response?.text()).toBe("<title>Fresh</title>");
    worker.message({ type: LAUNCH_MESSAGE });
    expect(worker.client.postMessage).toHaveBeenCalledWith(
      { type: LAUNCH_MESSAGE, reason: null },
      [],
    );
  });

  it("passes a redirect through", async () => {
    const redirect = { ok: false, status: 0, type: "opaqueredirect" } as Response;
    const worker = await installed(() => Promise.resolve(redirect));
    expect(await worker.navigate()).toBe(redirect);
  });

  it.each([
    ["Tailscale Serve's 502", 502],
    ["the listener's 503 while remote access is off", 503],
    ["a 403 from the host check", 403],
  ])("serves the cached page on %s and remembers why", async (_name, status) => {
    const worker = await installed(() => Promise.resolve(new Response("Bad gateway", { status })));
    const response = await worker.navigate("/", "client-7");
    expect(await response?.text()).toBe("<title>Kinglet</title>");
    worker.message({ type: LAUNCH_MESSAGE }, { ...worker.client, id: "client-7" });
    expect(worker.client.postMessage).toHaveBeenCalledWith(
      {
        type: LAUNCH_MESSAGE,
        reason: { _tag: "status", status },
      },
      [],
    );
  });

  it("serves the cached page on a network error", async () => {
    const worker = await installed(() => Promise.reject(new TypeError("Load failed")));
    const response = await worker.navigate("/inbox");
    expect(response?.status).toBe(200);
    expect(await response?.text()).toBe("<title>Kinglet</title>");
    worker.message({ type: LAUNCH_MESSAGE });
    expect(worker.client.postMessage).toHaveBeenLastCalledWith(
      {
        type: LAUNCH_MESSAGE,
        reason: { _tag: "network" },
      },
      [],
    );
    worker.message({ type: LAUNCH_MESSAGE });
    expect(worker.client.postMessage).toHaveBeenLastCalledWith(
      {
        type: LAUNCH_MESSAGE,
        reason: null,
      },
      [],
    );
  });

  it("serves the cached page when the network has not answered after 4 seconds", async () => {
    const worker = await installed(() => new Promise<Response>(() => undefined));
    const response = worker.navigate();
    let served: Response | null = null;
    void response?.then((value) => {
      served = value;
    });
    await vi.advanceTimersByTimeAsync(3_900);
    expect(served).toBeNull();
    await vi.advanceTimersByTimeAsync(100);
    expect(await (served as Response | null)?.text()).toBe("<title>Kinglet</title>");
    worker.message({ type: LAUNCH_MESSAGE });
    expect(worker.client.postMessage).toHaveBeenCalledWith(
      {
        type: LAUNCH_MESSAGE,
        reason: { _tag: "timeout" },
      },
      [],
    );
  });

  it("keeps the remote listener's content security policy on the cached page", async () => {
    const worker = await installed(() => Promise.reject(new TypeError("Load failed")));
    const response = await worker.navigate();
    expect(response?.headers.get("content-security-policy")).toBe(csp);
  });

  it("passes the error page on when no page is cached", async () => {
    const worker = await installed(() =>
      Promise.resolve(new Response("Bad gateway", { status: 502 })),
    );
    worker.caches.stores.get(cacheName)?.entries.delete("/index.html");
    const response = await worker.navigate();
    expect(response?.status).toBe(502);
  });
});

describe("other requests", () => {
  it("serves a precached build file from the cache", async () => {
    const worker = await installed(() => Promise.reject(new TypeError("Load failed")));
    const response = await worker.request("/assets/index-C7Jk74Wy.js");
    expect(await response?.text()).toBe("file /assets/index-C7Jk74Wy.js");
    expect(worker.scope.fetch).not.toHaveBeenCalled();
  });

  it("fetches a precached file missing from the cache from the network", async () => {
    const worker = await installed(() => Promise.resolve(new Response("from the network")));
    worker.caches.stores.get(cacheName)?.entries.delete("/assets/index-C7Jk74Wy.js");
    const response = await worker.request("/assets/index-C7Jk74Wy.js");
    expect(await response?.text()).toBe("from the network");
    expect(worker.scope.fetch).toHaveBeenCalledTimes(1);
  });

  it("leaves the API, the socket, other files and other origins to the network", async () => {
    const worker = await installed(() => Promise.resolve(new Response("{}")));
    expect(worker.request("/api/device")).toBeNull();
    expect(worker.request("/api/device", { mode: "navigate" })).toBeNull();
    expect(worker.request("/ws")).toBeNull();
    expect(worker.request("/assets/OldChunk-Dx1y2z3w.js")).toBeNull();
    expect(worker.request("/assets/index-C7Jk74Wy.js?v=2")).toBeNull();
    expect(worker.request("/api/pair", { method: "POST" })).toBeNull();
    expect(worker.request("/index.html", { method: "POST" })).toBeNull();
    expect(worker.scope.fetch).not.toHaveBeenCalled();
  });

  it("stores nothing but the build", async () => {
    const worker = await installed(() =>
      Promise.resolve(new Response('{"subject":"Quarterly report for Jane Doe"}')),
    );
    for (const id of ["m-1", "m-2", "m-3"]) worker.request(`/api/messages/${id}`);
    await worker.navigate();
    await worker.request("/assets/index-C7Jk74Wy.js");
    expect(storedPaths(worker.caches)).toEqual(
      description.precache.map((path) => `${cacheName} ${path}`),
    );
  });

  it("ignores messages it does not know", async () => {
    const worker = await installed(servingBuild);
    worker.message({ type: "something else" });
    worker.message("kinglet.launch");
    worker.message({ type: LAUNCH_MESSAGE }, null);
    expect(worker.client.postMessage).not.toHaveBeenCalled();
  });
});

describe("kill switch", () => {
  it("deletes the Kinglet caches, unregisters and reloads its pages", async () => {
    const worker = makeScope(servingBuild);
    await worker.caches.open(cacheName);
    await worker.caches.open("kinglet-a1b2c3d4e5f6");
    await worker.caches.open("someone-else");
    removalWorker(worker.scope, workerOptions(description));
    await worker.lifecycle("install");
    expect(worker.scope.skipWaiting).toHaveBeenCalledTimes(1);
    await worker.lifecycle("activate");
    expect(await worker.caches.keys()).toEqual(["someone-else"]);
    expect(worker.scope.registration.unregister).toHaveBeenCalledTimes(1);
    expect(worker.client.navigate).toHaveBeenCalledWith(`${origin}/`);
    expect(worker.listeners.has("fetch")).toBe(false);
  });
});

describe("worker script", () => {
  const run = (script: string, scope: WorkerScope) => new Function("self", script)(scope);

  it("runs on its own with the build's id and precache list", async () => {
    const worker = makeScope(servingBuild);
    const script = workerScript("precache", description);
    expect(script).toContain(JSON.stringify(description.build));
    run(script, worker.scope);
    await worker.lifecycle("install");
    expect(storedPaths(worker.caches)).toHaveLength(description.precache.length);
  });

  it("runs the kill switch on its own", async () => {
    const worker = makeScope(servingBuild);
    await worker.caches.open(cacheName);
    run(workerScript("remove", description), worker.scope);
    await worker.lifecycle("activate");
    expect(await worker.caches.keys()).toEqual([]);
    expect(worker.scope.registration.unregister).toHaveBeenCalledTimes(1);
  });
});
