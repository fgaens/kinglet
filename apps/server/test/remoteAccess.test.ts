import { NodeHttpServer } from "@effect/platform-node";
import { it } from "@effect/vitest";
import { tailscaleServeCommand, tailscaleServeOffCommand } from "@kinglet/contracts";
import { Effect, Fiber, Layer, Option, Stream } from "effect";
import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import { describe, expect } from "vitest";
import {
  REMOTE_ACCESS_FILE,
  RemoteAccess,
  type ProbeResponse,
} from "../src/remote/RemoteAccess.ts";
import { EnvironmentName } from "../src/environment/EnvironmentName.ts";
import { makeSqlLayer } from "../src/persistence/Sql.ts";
import { Devices } from "../src/remote/Devices.ts";
import { Pairing } from "../src/remote/Pairing.ts";
import { RemoteListener } from "../src/remote/RemoteListener.ts";
import { RemoteServe } from "../src/remote/RemoteRoutes.ts";
import { eventually, makeClient } from "./support/mailClient.ts";
import {
  EXTERNAL_HOST,
  EXTERNAL_URL,
  freePort,
  isFree,
  occupy,
  rawRequest,
} from "./support/remote.ts";
import { makeTempHome, makeTestApp, testConfig, testEnvironment } from "./support/testApp.ts";

const offline = () => Effect.succeed<ProbeResponse>({ error: "getaddrinfo ENOTFOUND" });

interface RemoteOptions {
  readonly instance?: string | null;
  readonly host?: string;
  readonly fetchProbe?: (url: string) => Effect.Effect<ProbeResponse>;
}

const served = (home: string, options: RemoteOptions = {}) => {
  NodeFs.mkdirSync(NodePath.join(home, "userdata"), { recursive: true });
  return RemoteServe.pipe(
    Layer.provideMerge(Pairing.layer),
    Layer.provideMerge(Devices.layer),
    Layer.provideMerge(
      EnvironmentName.layerWith({
        computerName: Effect.succeed("Jane's Mac mini"),
        hostName: () => "janes-mini.local",
        timeout: "2 seconds",
      }),
    ),
    Layer.provideMerge(RemoteAccess.layerWith({ fetchProbe: options.fetchProbe ?? offline })),
    Layer.provideMerge(RemoteListener.layer),
    Layer.provideMerge(makeSqlLayer(NodePath.join(makeTempHome(), "kinglet.sqlite"))),
    Layer.provideMerge(
      testConfig(
        home,
        Option.none(),
        undefined,
        {
          ...testEnvironment,
          instance: options.instance === undefined ? testEnvironment.instance : options.instance,
        },
        options.host,
      ),
    ),
    Layer.provideMerge(NodeHttpServer.layerHttpServices),
  );
};

const withRemote = <A, E>(
  home: string,
  body: Effect.Effect<A, E, RemoteAccess>,
  options: RemoteOptions = {},
) => body.pipe(Effect.provide(served(home, options)));

const settingFile = (home: string) => NodePath.join(home, "userdata", REMOTE_ACCESS_FILE);

const readSetting = (home: string): unknown =>
  JSON.parse(NodeFs.readFileSync(settingFile(home), "utf8"));

const writeSetting = (home: string, value: unknown) => {
  NodeFs.mkdirSync(NodePath.join(home, "userdata"), { recursive: true });
  NodeFs.writeFileSync(settingFile(home), JSON.stringify(value));
};

const otherInstance = "c8f1a4e2-7d3b-4a6c-8e5f-1b9d2c7a3e04";

const atRoot = (port: number, headers: Record<string, string> = {}) =>
  rawRequest(port, "/", { headers: { host: EXTERNAL_HOST, ...headers } });

describe("remote access setting", () => {
  it.live("is off and unconfigured by default and holds no port", () =>
    Effect.gen(function* () {
      const remote = yield* RemoteAccess;
      expect(yield* remote.get).toEqual({
        setting: null,
        unavailable: null,
        listener: { _tag: "released" },
        route: { _tag: "unchecked" },
        funnelSeenAt: null,
        moved: false,
      });
    }).pipe(Effect.provide(served(makeTempHome()))),
  );

  it.live("turns on, stores the setting with the instance and holds the port across restarts", () =>
    Effect.gen(function* () {
      const home = makeTempHome();
      const port = yield* freePort;
      const turnedOn = yield* withRemote(
        home,
        Effect.gen(function* () {
          const remote = yield* RemoteAccess;
          const state = yield* remote.turnOn({ url: `${EXTERNAL_URL}/`, port });
          const answer = yield* atRoot(port);
          return { state, answer: answer.status };
        }),
      );
      expect(turnedOn.state.setting).toEqual({ url: EXTERNAL_URL, port, enabled: true });
      expect(turnedOn.state.listener).toEqual({ _tag: "listening" });
      expect(turnedOn.answer).toBe(200);
      expect(readSetting(home)).toEqual({
        url: EXTERNAL_URL,
        port,
        enabled: true,
        instance: testEnvironment.instance,
      });
      expect(NodeFs.existsSync(NodePath.join(home, "userdata", "settings.json"))).toBe(false);
      expect(yield* isFree(port)).toBe(true);
      const restarted = yield* withRemote(
        home,
        Effect.gen(function* () {
          const remote = yield* RemoteAccess;
          return { state: yield* remote.get, free: yield* isFree(port) };
        }),
      );
      expect(restarted.state.listener).toEqual({ _tag: "listening" });
      expect(restarted.free).toBe(false);
    }),
  );

  it.live("accepts an address on :8443 and shows the matching Serve commands", () =>
    Effect.gen(function* () {
      const port = yield* freePort;
      const state = yield* withRemote(
        makeTempHome(),
        Effect.flatMap(RemoteAccess, (remote) =>
          remote.turnOn({ url: `HTTPS://Kinglet.Tail1234.ts.net:8443`, port }),
        ),
      );
      expect(state.setting?.url).toBe(`${EXTERNAL_URL}:8443`);
      expect(tailscaleServeCommand(state.setting?.url ?? "", port)).toBe(
        `tailscale serve --bg --https=8443 http://127.0.0.1:${port}`,
      );
      expect(tailscaleServeOffCommand(state.setting?.url ?? "")).toBe(
        "tailscale serve --https=8443 off",
      );
    }),
  );

  it.live("rejects addresses and ports it cannot serve and writes nothing", () =>
    Effect.gen(function* () {
      const home = makeTempHome();
      const port = yield* freePort;
      const refusals = yield* withRemote(
        home,
        Effect.gen(function* () {
          const remote = yield* RemoteAccess;
          const attempt = (url: string, at = port) =>
            remote.turnOn({ url, port: at }).pipe(
              Effect.flip,
              Effect.map((error) => [error.reason, error.message] as const),
            );
          return [
            yield* attempt(`http://${EXTERNAL_HOST}`),
            yield* attempt(`${EXTERNAL_URL}/kinglet`),
            yield* attempt(`${EXTERNAL_URL}/?pair=1`),
            yield* attempt(`${EXTERNAL_URL}/#inbox`),
            yield* attempt(`https://jane@${EXTERNAL_HOST}`),
            yield* attempt(""),
            yield* attempt(EXTERNAL_URL, 0),
            yield* attempt(EXTERNAL_URL, 70000),
          ];
        }),
      );
      expect(refusals[0]).toEqual(["invalidAddress", "The address must use HTTPS."]);
      expect(refusals.slice(1, 6).map(([reason]) => reason)).toEqual(
        Array(5).fill("invalidAddress"),
      );
      expect(refusals.slice(6).map(([reason]) => reason)).toEqual(["invalidPort", "invalidPort"]);
      expect(NodeFs.existsSync(settingFile(home))).toBe(false);
    }),
  );

  it.live("refuses to turn on while the server listens beyond loopback", () =>
    Effect.gen(function* () {
      const port = yield* freePort;
      const result = yield* withRemote(
        makeTempHome(),
        Effect.gen(function* () {
          const remote = yield* RemoteAccess;
          const error = yield* Effect.flip(remote.turnOn({ url: EXTERNAL_URL, port }));
          return { error, state: yield* remote.get, free: yield* isFree(port) };
        }),
        { host: "0.0.0.0" },
      );
      expect(result.error.reason).toBe("unavailable");
      expect(result.error.message).toContain("loopback-only server");
      expect(result.state.unavailable).toBe("exposed");
      expect(result.free).toBe(true);
    }),
  );

  it.live("answers 503 while configured but off and keeps the port", () =>
    Effect.gen(function* () {
      const home = makeTempHome();
      const port = yield* freePort;
      const result = yield* withRemote(
        home,
        Effect.gen(function* () {
          const remote = yield* RemoteAccess;
          yield* remote.turnOn({ url: EXTERNAL_URL, port });
          const off = yield* remote.turnOff;
          const answers = yield* Effect.all([
            atRoot(port),
            rawRequest(port, "/ws", {
              headers: { host: EXTERNAL_HOST, origin: EXTERNAL_URL },
            }),
          ]);
          return { off, statuses: answers.map((answer) => answer.status) };
        }),
      );
      expect(result.off.setting).toEqual({ url: EXTERNAL_URL, port, enabled: false });
      expect(result.off.listener).toEqual({ _tag: "listening" });
      expect(result.statuses).toEqual([503, 503]);
      expect(readSetting(home)).toMatchObject({ enabled: false, port });
      const restarted = yield* withRemote(
        home,
        Effect.flatMap(atRoot(port), (answer) => Effect.succeed(answer.status)),
      );
      expect(restarted).toBe(503);
    }),
  );

  it.live("reports a taken port, keeps it configured and never moves", () =>
    Effect.gen(function* () {
      const home = makeTempHome();
      const port = yield* freePort;
      writeSetting(home, {
        url: EXTERNAL_URL,
        port,
        enabled: true,
        instance: testEnvironment.instance,
      });
      const result = yield* Effect.scoped(
        Effect.gen(function* () {
          yield* occupy(port);
          const atStart = yield* withRemote(
            home,
            Effect.flatMap(RemoteAccess, (remote) =>
              Effect.all([remote.get, remote.turnOn({ url: EXTERNAL_URL, port })]),
            ),
          );
          return { atStart };
        }),
      );
      const [started, retried] = result.atStart;
      expect(started.listener).toEqual({ _tag: "portInUse" });
      expect(started.setting).toEqual({ url: EXTERNAL_URL, port, enabled: true });
      expect(retried.listener).toEqual({ _tag: "portInUse" });
      expect(retried.setting?.port).toBe(port);
      const freed = yield* withRemote(
        home,
        Effect.flatMap(RemoteAccess, (remote) => remote.get),
      );
      expect(freed.listener).toEqual({ _tag: "listening" });
      expect(freed.setting?.port).toBe(port);
    }),
  );

  it.live("still serves local clients when the remote port is taken", () =>
    Effect.gen(function* () {
      const home = makeTempHome();
      const port = yield* freePort;
      writeSetting(home, {
        url: EXTERNAL_URL,
        port,
        enabled: true,
        instance: testEnvironment.instance,
      });
      const result = yield* Effect.scoped(
        Effect.gen(function* () {
          yield* occupy(port);
          return yield* Effect.gen(function* () {
            const client = yield* makeClient;
            const remote = yield* client["remoteAccess.get"]();
            const environment = yield* client["environment.get"]();
            return { remote, id: environment.description.id };
          }).pipe(Effect.scoped, Effect.provide(makeTestApp({ home })));
        }),
      );
      expect(result.remote.listener).toEqual({ _tag: "portInUse" });
      expect(result.id).toBe(testEnvironment.id);
    }),
  );

  it.live("releases the port when the setting is removed", () =>
    Effect.gen(function* () {
      const home = makeTempHome();
      const port = yield* freePort;
      const result = yield* withRemote(
        home,
        Effect.gen(function* () {
          const remote = yield* RemoteAccess;
          yield* remote.turnOn({ url: EXTERNAL_URL, port });
          const held = yield* isFree(port);
          const removed = yield* remote.remove;
          return { held, removed, free: yield* isFree(port) };
        }),
      );
      expect(result.held).toBe(false);
      expect(result.removed.setting).toBeNull();
      expect(result.removed.listener).toEqual({ _tag: "released" });
      expect(result.free).toBe(true);
      expect(NodeFs.existsSync(settingFile(home))).toBe(false);
    }),
  );

  it.live("streams changes to the setting", () =>
    Effect.gen(function* () {
      const port = yield* freePort;
      const seen = yield* withRemote(
        makeTempHome(),
        Effect.gen(function* () {
          const remote = yield* RemoteAccess;
          const fiber = yield* remote.changes.pipe(
            Stream.take(2),
            Stream.runCollect,
            Effect.forkScoped,
          );
          yield* Effect.sleep("20 millis");
          yield* remote.turnOn({ url: EXTERNAL_URL, port });
          return yield* Fiber.join(fiber);
        }).pipe(Effect.scoped),
      );
      expect(seen.map((state) => state.setting?.enabled ?? null)).toEqual([null, true]);
    }),
  );
});

describe("route probe", () => {
  it.live("reports the route reachable when the address reaches this listener", () =>
    Effect.gen(function* () {
      const port = yield* freePort;
      const throughServe = (url: string) =>
        rawRequest(port, new URL(url).pathname, { headers: { host: new URL(url).host } }).pipe(
          Effect.map((answer): ProbeResponse => ({ status: answer.status, body: answer.body })),
        );
      const result = yield* withRemote(
        makeTempHome(),
        Effect.gen(function* () {
          const remote = yield* RemoteAccess;
          yield* remote.turnOn({ url: EXTERNAL_URL, port });
          const checked = yield* remote.checkRoute;
          const probe = yield* rawRequest(port, "/api/remote/probe", {
            headers: { host: EXTERNAL_HOST },
          });
          return { checked, probe, token: remote.probeToken };
        }),
        { fetchProbe: throughServe },
      );
      expect(result.checked.route._tag).toBe("reachable");
      expect(result.probe.body).toBe(result.token);
      expect(result.probe.headers["cache-control"]).toBe("no-store");
    }),
  );

  it.live("reports a route that reaches the administrative port or another program", () =>
    Effect.gen(function* () {
      const port = yield* freePort;
      const answers: ReadonlyArray<ProbeResponse> = [
        { status: 403, body: "Forbidden host" },
        { status: 200, body: "<!doctype html>" },
        { error: "getaddrinfo ENOTFOUND kinglet.tail1234.ts.net" },
      ];
      let next = 0;
      const routes = yield* withRemote(
        makeTempHome(),
        Effect.gen(function* () {
          const remote = yield* RemoteAccess;
          yield* remote.turnOn({ url: EXTERNAL_URL, port });
          return yield* Effect.forEach(answers, () =>
            Effect.map(remote.checkRoute, (state) => state.route),
          );
        }),
        { fetchProbe: () => Effect.sync(() => answers[next++]!) },
      );
      expect(routes.map((route) => route._tag)).toEqual([
        "unreachable",
        "unreachable",
        "unreachable",
      ]);
      expect(routes[0]).toMatchObject({ message: expect.stringContaining("403") });
    }),
  );

  it.live("uses a new probe value on every start and sends no credential", () =>
    Effect.gen(function* () {
      const home = makeTempHome();
      const urls: Array<string> = [];
      const token = Effect.map(RemoteAccess, (remote) => remote.probeToken);
      const options = {
        fetchProbe: (url: string) =>
          Effect.sync((): ProbeResponse => {
            urls.push(url);
            return { status: 200, body: "" };
          }),
      };
      const port = yield* freePort;
      const first = yield* withRemote(
        home,
        Effect.gen(function* () {
          const remote = yield* RemoteAccess;
          yield* remote.turnOn({ url: EXTERNAL_URL, port });
          yield* remote.checkRoute;
          return yield* token;
        }),
        options,
      );
      const second = yield* withRemote(home, token, options);
      expect(first).not.toBe(second);
      expect(urls).toEqual([`${EXTERNAL_URL}/api/remote/probe`]);
    }),
  );

  it.live("refuses to probe while remote access is off", () =>
    Effect.gen(function* () {
      const error = yield* withRemote(
        makeTempHome(),
        Effect.flatMap(RemoteAccess, (remote) => Effect.flip(remote.checkRoute)),
      );
      expect(error.reason).toBe("notConfigured");
    }),
  );
});

describe("remote access on a copied profile", () => {
  it.live("counts a setting from another instance as unconfigured and shows the notice once", () =>
    Effect.gen(function* () {
      const home = makeTempHome();
      const port = yield* freePort;
      writeSetting(home, { url: EXTERNAL_URL, port, enabled: true, instance: otherInstance });
      const first = yield* withRemote(
        home,
        Effect.gen(function* () {
          const remote = yield* RemoteAccess;
          return { state: yield* remote.get, free: yield* isFree(port) };
        }),
      );
      expect(first.state.setting).toBeNull();
      expect(first.state.listener).toEqual({ _tag: "released" });
      expect(first.state.moved).toBe(true);
      expect(first.free).toBe(true);
      expect(readSetting(home)).toEqual({ instance: testEnvironment.instance, moved: true });
      const dismissed = yield* withRemote(
        home,
        Effect.flatMap(RemoteAccess, (remote) =>
          Effect.all([Effect.map(remote.get, (state) => state.moved), remote.dismissMoved]),
        ),
      );
      expect(dismissed[0]).toBe(true);
      expect(dismissed[1].moved).toBe(false);
      const later = yield* withRemote(
        home,
        Effect.flatMap(RemoteAccess, (remote) => remote.get),
      );
      expect(later.moved).toBe(false);
      expect(later.setting).toBeNull();
    }),
  );

  it.live("stays invalid when cleanup fails before the next start", () =>
    Effect.gen(function* () {
      const home = makeTempHome();
      const port = yield* freePort;
      writeSetting(home, { url: EXTERNAL_URL, port, enabled: true, instance: otherInstance });
      const dataDir = NodePath.join(home, "userdata");
      NodeFs.chmodSync(dataDir, 0o500);
      const blocked = yield* withRemote(
        home,
        Effect.gen(function* () {
          const remote = yield* RemoteAccess;
          return { state: yield* remote.get, free: yield* isFree(port) };
        }),
      ).pipe(Effect.ensuring(Effect.sync(() => NodeFs.chmodSync(dataDir, 0o700))));
      expect(blocked.state.setting).toBeNull();
      expect(blocked.free).toBe(true);
      expect(readSetting(home)).toMatchObject({ instance: otherInstance });
      const next = yield* withRemote(
        home,
        Effect.flatMap(RemoteAccess, (remote) => remote.get),
      );
      expect(next.setting).toBeNull();
      expect(next.moved).toBe(true);
    }),
  );

  it.live("lets a setting from before this change adopt the current instance", () =>
    Effect.gen(function* () {
      const home = makeTempHome();
      const port = yield* freePort;
      writeSetting(home, { url: EXTERNAL_URL, port, enabled: true });
      const state = yield* withRemote(
        home,
        Effect.flatMap(RemoteAccess, (remote) => remote.get),
      );
      expect(state.setting).toEqual({ url: EXTERNAL_URL, port, enabled: true });
      expect(state.listener).toEqual({ _tag: "listening" });
      expect(state.moved).toBe(false);
      expect(readSetting(home)).toEqual({
        url: EXTERNAL_URL,
        port,
        enabled: true,
        instance: testEnvironment.instance,
      });
    }),
  );

  it.live("cannot be configured without an instance", () =>
    Effect.gen(function* () {
      const home = makeTempHome();
      const port = yield* freePort;
      const stored = { url: EXTERNAL_URL, port, enabled: true, instance: testEnvironment.instance };
      writeSetting(home, stored);
      const result = yield* withRemote(
        home,
        Effect.gen(function* () {
          const remote = yield* RemoteAccess;
          const state = yield* remote.get;
          const error = yield* Effect.flip(remote.turnOn({ url: EXTERNAL_URL, port }));
          return { state, error, free: yield* isFree(port) };
        }),
        { instance: null },
      );
      expect(result.state.unavailable).toBe("noInstance");
      expect(result.state.setting).toBeNull();
      expect(result.error.reason).toBe("unavailable");
      expect(result.free).toBe(true);
      expect(readSetting(home)).toEqual(stored);
    }),
  );
});

describe("remote access RPCs", () => {
  it.live("turns remote access on and off for a local client", () =>
    Effect.gen(function* () {
      const port = yield* freePort;
      const result = yield* Effect.gen(function* () {
        const client = yield* makeClient;
        const on = yield* client["remoteAccess.turnOn"]({ url: EXTERNAL_URL, port });
        const off = yield* client["remoteAccess.turnOff"]();
        const events = yield* client["remoteAccess.events"]().pipe(
          Stream.take(1),
          Stream.runCollect,
        );
        const removed = yield* client["remoteAccess.remove"]();
        const listener = yield* eventually(
          Effect.map(client["remoteAccess.get"](), (state) =>
            state.setting === null ? state.listener : undefined,
          ),
        );
        return { on, off, events, removed, listener };
      }).pipe(Effect.scoped, Effect.provide(makeTestApp()));
      expect(result.on.setting?.enabled).toBe(true);
      expect(result.off.setting?.enabled).toBe(false);
      expect(result.events).toHaveLength(1);
      expect(result.removed.setting).toBeNull();
      expect(result.listener).toEqual({ _tag: "released" });
    }),
  );
});
