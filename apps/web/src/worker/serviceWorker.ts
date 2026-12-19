export const WORKER_PATH = "/sw.js";
export const WORKER_CACHE_PREFIX = "kinglet-";
export const LAUNCH_MESSAGE = "kinglet.launch";
export const NAVIGATION_TIMEOUT_MS = 4_000;
export const SHELL_PATH = "/index.html";
export const BUILD_META = "kinglet-build";

export type UnreachableReason =
  | { readonly _tag: "network" }
  | { readonly _tag: "timeout" }
  | { readonly _tag: "status"; readonly status: number };

export type WorkerKind = "precache" | "remove";

export interface WorkerOptions {
  readonly build: string;
  readonly precache: ReadonlyArray<string>;
  readonly cachePrefix: string;
  readonly launchMessage: string;
  readonly navigationTimeoutMs: number;
  readonly shell: string;
}

export interface WorkerEvent {
  waitUntil(promise: Promise<unknown>): void;
}

export interface WorkerFetchEvent extends WorkerEvent {
  readonly request: Request;
  readonly resultingClientId: string;
  respondWith(response: Promise<Response>): void;
}

export interface WorkerClient {
  readonly id: string;
  readonly url: string;
  postMessage(message: unknown, transfer: ReadonlyArray<Transferable>): void;
  navigate?(url: string): Promise<unknown>;
}

export interface WorkerMessageEvent {
  readonly data: unknown;
  readonly source: WorkerClient | null;
}

export interface WorkerEvents {
  readonly install: WorkerEvent;
  readonly activate: WorkerEvent;
  readonly fetch: WorkerFetchEvent;
  readonly message: WorkerMessageEvent;
}

export interface WorkerScope {
  readonly location: { readonly origin: string };
  readonly caches: CacheStorage;
  readonly registration: { unregister(): Promise<boolean> };
  readonly clients: {
    claim(): Promise<void>;
    matchAll(options: { readonly type: "window" }): Promise<ReadonlyArray<WorkerClient>>;
  };
  fetch(request: Request): Promise<Response>;
  skipWaiting(): Promise<void>;
  addEventListener<K extends keyof WorkerEvents>(
    type: K,
    listener: (event: WorkerEvents[K]) => void,
  ): void;
}

export const precacheWorker = (scope: WorkerScope, options: WorkerOptions) => {
  const cacheName = `${options.cachePrefix}${options.build}`;
  const precached = new Set(options.precache);
  const reasons = new Map<string, UnreachableReason>();

  scope.addEventListener("install", (event) => {
    event.waitUntil(
      scope.caches
        .open(cacheName)
        .then((cache) =>
          Promise.all(
            options.precache.map((path) =>
              scope
                .fetch(new Request(`${scope.location.origin}${path}`, { cache: "reload" }))
                .then((response) => {
                  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
                  return cache.put(path, response);
                }),
            ),
          ),
        )
        .then(() => scope.skipWaiting()),
    );
  });

  scope.addEventListener("activate", (event) => {
    event.waitUntil(
      scope.caches
        .keys()
        .then((names) =>
          Promise.all(
            names
              .filter((name) => name.startsWith(options.cachePrefix) && name !== cacheName)
              .map((name) => scope.caches.delete(name)),
          ),
        )
        .then(() => scope.clients.claim()),
    );
  });

  const shell = (reason: UnreachableReason, clientId: string, answer: Response | null) =>
    scope.caches.match(options.shell, { cacheName }).then((cached) => {
      if (cached === undefined) return answer ?? Response.error();
      if (clientId !== "") reasons.set(clientId, reason);
      return cached;
    });

  const navigate = (event: WorkerFetchEvent) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), options.navigationTimeoutMs);
    });
    const network = scope.fetch(event.request).then(
      (response) => response,
      () => undefined,
    );
    return Promise.race([network, timeout]).then((response) => {
      clearTimeout(timer);
      if (response === null) return shell({ _tag: "timeout" }, event.resultingClientId, null);
      if (response === undefined) return shell({ _tag: "network" }, event.resultingClientId, null);
      if (response.ok || response.type === "opaqueredirect") return response;
      return shell({ _tag: "status", status: response.status }, event.resultingClientId, response);
    });
  };

  const fromPrecache = (request: Request, path: string) =>
    scope.caches.match(path, { cacheName }).then((cached) => cached ?? scope.fetch(request));

  scope.addEventListener("fetch", (event) => {
    const request = event.request;
    if (request.method !== "GET") return;
    const url = new URL(request.url);
    if (url.origin !== scope.location.origin) return;
    if (url.pathname === "/ws" || url.pathname.startsWith("/api/")) return;
    if (request.mode === "navigate") {
      event.respondWith(navigate(event));
      return;
    }
    if (url.search === "" && precached.has(url.pathname))
      event.respondWith(fromPrecache(request, url.pathname));
  });

  scope.addEventListener("message", (event) => {
    const source = event.source;
    const data = event.data;
    if (source === null || typeof data !== "object" || data === null) return;
    if (!("type" in data) || data.type !== options.launchMessage) return;
    const reason = reasons.get(source.id) ?? null;
    reasons.delete(source.id);
    source.postMessage({ type: options.launchMessage, reason }, []);
  });
};

export const removalWorker = (scope: WorkerScope, options: WorkerOptions) => {
  scope.addEventListener("install", (event) => {
    event.waitUntil(scope.skipWaiting());
  });

  scope.addEventListener("activate", (event) => {
    event.waitUntil(
      scope.caches
        .keys()
        .then((names) =>
          Promise.all(
            names
              .filter((name) => name.startsWith(options.cachePrefix))
              .map((name) => scope.caches.delete(name)),
          ),
        )
        .then(() => scope.registration.unregister())
        .then(() => scope.clients.matchAll({ type: "window" }))
        .then((clients) =>
          Promise.all(clients.map((client) => client.navigate?.(client.url) ?? null)),
        ),
    );
  });
};

export const workerOptions = (description: {
  readonly build: string;
  readonly precache: ReadonlyArray<string>;
}): WorkerOptions => ({
  build: description.build,
  precache: description.precache,
  cachePrefix: WORKER_CACHE_PREFIX,
  launchMessage: LAUNCH_MESSAGE,
  navigationTimeoutMs: NAVIGATION_TIMEOUT_MS,
  shell: SHELL_PATH,
});

export const workerScript = (
  kind: WorkerKind,
  description: { readonly build: string; readonly precache: ReadonlyArray<string> },
) => {
  const worker = kind === "precache" ? precacheWorker : removalWorker;
  return `(${worker.toString()})(self, ${JSON.stringify(workerOptions(description))});\n`;
};
