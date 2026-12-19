import { NodeHttpServer } from "@effect/platform-node";
import { it } from "@effect/vitest";
import { parseRemoteAddress, type RemoteAddress } from "@kinglet/contracts";
import { Effect, Layer } from "effect";
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import { describe, expect } from "vitest";
import { AccessTokens } from "../src/agents/AccessTokens.ts";
import { AppKey } from "../src/http/AppKey.ts";
import { RemoteAccess } from "../src/remote/RemoteAccess.ts";
import { RemoteServe } from "../src/remote/RemoteRoutes.ts";
import { remoteRefusal } from "../src/remote/remoteGuard.ts";
import { EXTERNAL_HOST, EXTERNAL_URL, freePort, rawRequest } from "./support/remote.ts";
import { makeTestApp } from "./support/testApp.ts";

const root = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "kinglet-remote-web-"));
NodeFs.writeFileSync(NodePath.join(root, "index.html"), "<!doctype html><title>Kinglet</title>");

const RemoteOn = Layer.effectDiscard(
  Effect.gen(function* () {
    const remote = yield* RemoteAccess;
    const port = yield* freePort;
    yield* remote.turnOn({ url: EXTERNAL_URL, port });
  }),
);

const TestRemote = RemoteOn.pipe(
  Layer.provideMerge(RemoteServe),
  Layer.provideMerge(AppKey.layer),
  Layer.provideMerge(makeTestApp({ home: root, webDistDir: root })),
  Layer.provideMerge(NodeHttpServer.layerHttpServices),
);

const remotePort = Effect.map(
  Effect.flatMap(RemoteAccess, (remote) => remote.get),
  (state) => state.setting?.port ?? 0,
);

const send = (
  path: string,
  headers: Record<string, string> = {},
  options: { readonly method?: string; readonly body?: string } = {},
) =>
  Effect.flatMap(remotePort, (port) =>
    rawRequest(port, path, { ...options, headers: { host: EXTERNAL_HOST, ...headers } }),
  );

const upgrade = {
  connection: "Upgrade",
  upgrade: "websocket",
  "sec-websocket-version": "13",
  "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
};

const signInKey = Effect.map(
  AppKey,
  (appKey) => new URLSearchParams(new URL(appKey.signInUrl).hash.slice(1)).get("key") ?? "",
);

const deviceCookie = "__Host-kinglet-device=bm90LWEtcmVhbC1zZXNzaW9uLXNlY3JldC1mb3ItdGVzdHM";

const address = parseRemoteAddress(EXTERNAL_URL) as RemoteAddress;

describe("remote request checks", () => {
  it.each([
    ["GET", { host: EXTERNAL_HOST }, null],
    ["GET", { host: "KINGLET.TAIL1234.TS.NET" }, null],
    ["GET", { host: `${EXTERNAL_HOST}:443` }, null],
    ["HEAD", { host: EXTERNAL_HOST }, null],
    ["GET", { host: EXTERNAL_HOST, origin: EXTERNAL_URL }, null],
    ["POST", { host: EXTERNAL_HOST, origin: EXTERNAL_URL }, null],
    ["GET", { host: "127.0.0.1:4871" }, "host"],
    ["GET", { host: `${EXTERNAL_HOST}:8443` }, "host"],
    ["GET", { host: `${EXTERNAL_HOST}.evil.example` }, "host"],
    ["GET", { host: `jane@${EXTERNAL_HOST}` }, "host"],
    ["GET", {}, "host"],
    ["GET", { host: EXTERNAL_HOST, origin: "https://evil.example" }, "origin"],
    ["GET", { host: EXTERNAL_HOST, origin: `http://${EXTERNAL_HOST}` }, "origin"],
    ["GET", { host: EXTERNAL_HOST, origin: "null" }, "origin"],
    ["POST", { host: EXTERNAL_HOST, origin: "https://printer.tail1234.ts.net" }, "origin"],
    ["POST", { host: EXTERNAL_HOST }, "origin"],
    ["DELETE", { host: EXTERNAL_HOST }, "origin"],
    ["GET", { host: EXTERNAL_HOST, upgrade: "websocket" }, "origin"],
    ["GET", { host: EXTERNAL_HOST, "tailscale-funnel-request": "?1" }, "funnel"],
    ["GET", { host: "127.0.0.1:4871", "tailscale-funnel-request": "?1" }, "funnel"],
  ] as const)("%s %o -> %s", (method, headers, expected) => {
    expect(remoteRefusal(address, method, headers)).toBe(expected);
  });

  it("checks the port of an address on :8443", () => {
    const onAlternatePort = parseRemoteAddress(`${EXTERNAL_URL}:8443`) as RemoteAddress;
    expect(remoteRefusal(onAlternatePort, "GET", { host: `${EXTERNAL_HOST}:8443` })).toBeNull();
    expect(remoteRefusal(onAlternatePort, "GET", { host: EXTERNAL_HOST })).toBe("host");
    expect(
      remoteRefusal(onAlternatePort, "POST", {
        host: `${EXTERNAL_HOST}:8443`,
        origin: EXTERNAL_URL,
      }),
    ).toBe("origin");
  });
});

it.layer(TestRemote)("remote listener", (it) => {
  it.effect("serves the web client for the external address with a strict policy", () =>
    Effect.gen(function* () {
      for (const path of ["/", "/inbox/some-id"]) {
        const response = yield* send(path, { accept: "text/html" });
        expect(response.status).toBe(200);
        expect(response.body).toContain("<title>Kinglet</title>");
        expect(response.headers["content-security-policy"]).toBe(
          `default-src 'self'; script-src 'self'; connect-src ${EXTERNAL_URL} wss://${EXTERNAL_HOST}; img-src 'self' data: https:; style-src 'self' 'unsafe-inline' https:; font-src 'self' data: https:; media-src https:; worker-src 'self'; manifest-src 'self'; object-src 'none'; frame-ancestors 'none'`,
        );
        expect(response.headers["referrer-policy"]).toBe("no-referrer");
        expect(response.headers["set-cookie"]).toBeUndefined();
      }
    }),
  );

  it.effect("answers 403 for another host name before anything else", () =>
    Effect.gen(function* () {
      const port = yield* remotePort;
      for (const host of [`127.0.0.1:${port}`, "localhost", "evil.example"]) {
        const response = yield* send("/", { host, accept: "text/html" });
        expect(response.status).toBe(403);
        expect(response.body).not.toContain("<title>Kinglet</title>");
      }
    }),
  );

  it.effect("refuses a socket from a foreign origin even with a device cookie", () =>
    Effect.gen(function* () {
      const response = yield* send("/ws", {
        ...upgrade,
        origin: "https://evil.example",
        cookie: deviceCookie,
      });
      expect(response.status).toBe(403);
    }),
  );

  it.effect("refuses a socket upgrade without an origin", () =>
    Effect.gen(function* () {
      const response = yield* send("/ws", { ...upgrade, cookie: deviceCookie });
      expect(response.status).toBe(403);
    }),
  );

  it.effect("refuses another node of the tailnet that sends the device cookie", () =>
    Effect.gen(function* () {
      for (const path of ["/api/pair/collect", "/api/device/renew"]) {
        const response = yield* send(
          path,
          { origin: "https://printer.tail1234.ts.net", cookie: deviceCookie },
          { method: "POST" },
        );
        expect(response.status).toBe(403);
        expect(response.headers["set-cookie"]).toBeUndefined();
      }
    }),
  );

  it.effect("refuses a write without an origin", () =>
    Effect.gen(function* () {
      const response = yield* send(
        "/api/pair",
        { "content-type": "application/json" },
        { method: "POST", body: JSON.stringify({ name: "Jane's MacBook Air" }) },
      );
      expect(response.status).toBe(403);
    }),
  );

  it.effect("refuses Funnel traffic with 403 and reports that Funnel is on", () =>
    Effect.gen(function* () {
      const response = yield* send("/", {
        accept: "text/html",
        "tailscale-funnel-request": "?1",
      });
      expect(response.status).toBe(403);
      expect(response.body).not.toContain("<title>Kinglet</title>");
      const state = yield* Effect.flatMap(RemoteAccess, (remote) => remote.get);
      expect(state.funnelSeenAt).not.toBeNull();
    }),
  );

  it.effect("answers 404 for every administrative path", () =>
    Effect.gen(function* () {
      const key = yield* signInKey;
      const tokens = yield* AccessTokens;
      const agent = yield* tokens.create({ name: "Claude Code", level: "read" });
      const mcpCall = JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "test", version: "1.0.0" },
        },
      });
      const attempts = [
        send("/api/session", { authorization: `Bearer ${key}` }),
        send("/api/session", { accept: "text/html" }),
        send(
          "/mcp",
          {
            origin: EXTERNAL_URL,
            authorization: `Bearer ${agent.token}`,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
          },
          { method: "POST", body: mcpCall },
        ),
        send("/mcp", { authorization: `Bearer ${agent.token}`, accept: "text/html" }),
        send("/oauth/callback?state=forged&code=code-1", { accept: "text/html" }),
        send("/sign-in", { accept: "text/html" }),
        send("/api/unknown", { accept: "text/html" }),
        send("/", { origin: EXTERNAL_URL }, { method: "POST" }),
      ];
      for (const attempt of attempts) {
        const response = yield* attempt;
        expect(response.status).toBe(404);
        expect(response.body).not.toContain("<title>Kinglet</title>");
        expect(response.body).not.toContain("Sign-in link not recognized");
        expect(response.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
      }
    }),
  );

  it.effect("refuses the sign-in key in every position", () =>
    Effect.gen(function* () {
      const key = yield* signInKey;
      const socket = { ...upgrade, origin: EXTERNAL_URL };
      const attempts = [
        send("/ws", { ...socket, "sec-websocket-protocol": `kinglet, kinglet-key.${key}` }),
        send("/ws", { ...socket, authorization: `Bearer ${key}` }),
        send("/ws", { ...socket, cookie: `kinglet-key=${key}; kinglet_key_0=${key}` }),
        send("/api/device", { authorization: `Bearer ${key}` }),
        send("/api/device", { cookie: `kinglet-key=${key}` }),
      ];
      for (const attempt of attempts) {
        const response = yield* attempt;
        expect(response.status).toBe(401);
        expect(response.headers["cache-control"]).toBe("no-store");
      }
    }),
  );

  it.effect("keeps API answers out of caches", () =>
    Effect.gen(function* () {
      const probe = yield* send("/api/remote/probe");
      expect(probe.status).toBe(200);
      expect(probe.headers["cache-control"]).toBe("no-store");
      expect(probe.headers["referrer-policy"]).toBe("no-referrer");
    }),
  );
});
