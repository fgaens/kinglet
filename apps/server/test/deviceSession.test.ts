import { it } from "@effect/vitest";
import type { DeviceSession, PairingTicket } from "@kinglet/contracts";
import { Clock, Effect } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";
import * as NodeCrypto from "node:crypto";
import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import { describe, expect } from "vitest";
import { DEVICE_COOKIE, Devices } from "../src/remote/Devices.ts";
import { PAIRING_COOKIE } from "../src/remote/Pairing.ts";
import { makeClient, type Client } from "./support/mailClient.ts";
import {
  adminGet,
  cookieLine,
  cookieValue,
  json,
  openPairing,
  pairingApp,
  remoteGet,
  remotePost,
  SAFARI,
  setCookies,
} from "./support/pairing.ts";
import { EXTERNAL_HOST, EXTERNAL_URL } from "./support/remote.ts";
import { makeTempHome, testEnvironment } from "./support/testApp.ts";

const DAY = 86_400_000;

const upgrade = {
  connection: "Upgrade",
  upgrade: "websocket",
  "sec-websocket-version": "13",
  "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
  origin: EXTERNAL_URL,
};

const pair = (client: Client, headers: Record<string, string> = {}) =>
  Effect.gen(function* () {
    const window = yield* openPairing(client);
    const request = yield* remotePost(
      "/api/pair",
      { name: "Jane's MacBook Air" },
      { "user-agent": SAFARI, ...headers },
    );
    const code = json<PairingTicket>(request).code;
    const match = yield* client["devices.match"]({ code });
    const device = yield* client["devices.approve"]({
      requestId: match.requestId,
      assistant: false,
    });
    const collected = yield* remotePost("/api/pair/collect", undefined, {
      cookie: `${PAIRING_COOKIE}=${cookieValue(request, PAIRING_COOKIE)}`,
      ...headers,
    });
    yield* window.close;
    const secret = cookieValue(collected, DEVICE_COOKIE) ?? "";
    return { device, secret, cookie: { cookie: `${DEVICE_COOKIE}=${secret}` } };
  });

const run = <A, E, R>(body: (client: Client) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    return yield* body(client);
  });

const sessionStatus = (cookie: Record<string, string>, headers: Record<string, string> = {}) =>
  Effect.map(remoteGet("/api/device", { ...cookie, ...headers }), (response) => response.status);

const setColumn = (column: "last_used_at" | "session_issued_at", at: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE devices SET ${sql.literal(column)} = ${new Date(at).toISOString()}`;
  }).pipe(Effect.orDie);

const sha256 = (value: string) => NodeCrypto.createHash("sha256").update(value).digest("hex");

describe("device session", () => {
  it.effect("stores only a digest of the session secret", () =>
    Effect.gen(function* () {
      const home = makeTempHome();
      yield* run((client) =>
        Effect.gen(function* () {
          const { secret, cookie } = yield* pair(client);
          expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
          const sql = yield* SqlClient.SqlClient;
          const rows = yield* sql<{ readonly session_hash: string }>`
            SELECT session_hash FROM devices
          `.pipe(Effect.orDie);
          expect(rows.map((row) => row.session_hash)).toEqual([sha256(secret)]);
          const response = yield* remoteGet("/api/device", cookie);
          expect(response.status).toBe(200);
          expect(response.body).not.toContain(secret);
          const listed = JSON.stringify(yield* client["devices.list"]());
          expect(listed).not.toContain(secret);
          expect(listed).not.toContain(sha256(secret));
          const files = NodeFs.readdirSync(NodePath.join(home, "userdata"));
          for (const file of files) {
            const path = NodePath.join(home, "userdata", file);
            if (NodeFs.statSync(path).isFile())
              expect(NodeFs.readFileSync(path).includes(secret)).toBe(false);
          }
        }),
      ).pipe(Effect.scoped, Effect.provide(pairingApp({ home })));
    }),
  );

  it.effect("tells the device its name and permissions and no secret", () =>
    run((client) =>
      Effect.gen(function* () {
        const { device, cookie } = yield* pair(client);
        const response = yield* remoteGet("/api/device", cookie);
        expect(json<DeviceSession>(response)).toEqual({
          device: { id: device.id, name: "Jane's MacBook Air", permissions: ["mail"] },
          environment: { id: testEnvironment.id, name: "Jane's Mac mini" },
          renew: false,
        });
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(setCookies(response)).toEqual([]);
        expect(yield* sessionStatus({})).toBe(401);
        expect(yield* sessionStatus({ cookie: `${DEVICE_COOKIE}=guess` })).toBe(401);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("sets the cookie only on a POST with the exact origin", () =>
    run((client) =>
      Effect.gen(function* () {
        const { cookie } = yield* pair(client);
        for (const path of ["/", "/api/device", "/api/pair", "/api/device/renew", "/ws"]) {
          const response = yield* remoteGet(path, { ...cookie, accept: "text/html" });
          expect(setCookies(response)).toEqual([]);
        }
        for (const path of ["/api/device/renew", "/api/pair/collect", "/api/device/sign-out"]) {
          for (const origin of ["", "https://printer.tail1234.ts.net", `http://${EXTERNAL_HOST}`]) {
            const response = yield* remotePost(path, undefined, { ...cookie, origin });
            expect(response.status).toBe(403);
            expect(setCookies(response)).toEqual([]);
          }
        }
        expect(yield* sessionStatus(cookie)).toBe(200);
        const renewed = yield* remotePost("/api/device/renew", undefined, cookie);
        expect(cookieValue(renewed, DEVICE_COOKIE)).toMatch(/^[A-Za-z0-9_-]{43}$/);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("renews a session issued more than 30 days ago", () =>
    run((client) =>
      Effect.gen(function* () {
        const { cookie, secret } = yield* pair(client);
        const now = yield* Clock.currentTimeMillis;
        yield* setColumn("session_issued_at", now - 31 * DAY);
        expect(json<DeviceSession>(yield* remoteGet("/api/device", cookie)).renew).toBe(true);
        const renewed = yield* remotePost("/api/device/renew", undefined, cookie);
        expect(renewed.status).toBe(200);
        expect(json<DeviceSession>(renewed).renew).toBe(false);
        const fresh = cookieValue(renewed, DEVICE_COOKIE) ?? "";
        expect(fresh).not.toBe(secret);
        expect(cookieLine(renewed, DEVICE_COOKIE)).toMatch(
          /Max-Age=34560000.*HttpOnly|HttpOnly.*Max-Age=34560000/,
        );
        expect(yield* sessionStatus(cookie)).toBe(401);
        const next = { cookie: `${DEVICE_COOKIE}=${fresh}` };
        expect(json<DeviceSession>(yield* remoteGet("/api/device", next)).renew).toBe(false);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("ends a session unused for 90 days even though the cookie is still valid", () =>
    run((client) =>
      Effect.gen(function* () {
        const { cookie } = yield* pair(client);
        const now = yield* Clock.currentTimeMillis;
        yield* setColumn("last_used_at", now - 89 * DAY);
        expect(yield* sessionStatus(cookie)).toBe(200);
        yield* setColumn("last_used_at", now - 90 * DAY);
        expect(yield* sessionStatus(cookie)).toBe(401);
        expect(yield* client["devices.list"]()).toEqual([]);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("binds a device paired with a tailnet login to that login", () =>
    run((client) =>
      Effect.gen(function* () {
        const jane = { "tailscale-user-login": "jane@example.com" };
        const { cookie } = yield* pair(client, jane);
        expect(yield* sessionStatus(cookie, jane)).toBe(200);
        expect(yield* sessionStatus(cookie)).toBe(401);
        expect(yield* sessionStatus(cookie, { "tailscale-user-login": "john@example.com" })).toBe(
          401,
        );
        const renew = yield* remotePost("/api/device/renew", undefined, {
          ...cookie,
          "tailscale-user-login": "john@example.com",
        });
        expect(renew.status).toBe(401);
        expect(setCookies(renew)).toEqual([]);
        const socket = yield* remoteGet("/ws", {
          ...upgrade,
          ...cookie,
          "tailscale-user-login": "john@example.com",
        });
        expect(socket.status).toBe(401);
        expect(yield* client["devices.list"]()).toHaveLength(1);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("accepts any login for a device paired without one", () =>
    run((client) =>
      Effect.gen(function* () {
        const { cookie } = yield* pair(client);
        expect(yield* sessionStatus(cookie, { "tailscale-user-login": "jane@example.com" })).toBe(
          200,
        );
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("records last use at most once a minute", () =>
    run((client) =>
      Effect.gen(function* () {
        const { cookie } = yield* pair(client);
        const lastUse = Effect.map(client["devices.list"](), (list) => list[0]?.lastUsedAt);
        const collected = yield* lastUse;
        yield* TestClock.adjust("30 seconds");
        yield* sessionStatus(cookie);
        expect(yield* lastUse).toBe(collected);
        yield* TestClock.adjust("30 seconds");
        yield* sessionStatus(cookie);
        const used = yield* lastUse;
        expect(Date.parse(used ?? "") - Date.parse(collected ?? "")).toBe(60_000);
        yield* TestClock.adjust("59 seconds");
        yield* sessionStatus(cookie);
        expect(yield* lastUse).toBe(used);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("signs out with a POST and removes the device", () =>
    run((client) =>
      Effect.gen(function* () {
        const { cookie } = yield* pair(client);
        const signedOut = yield* remotePost("/api/device/sign-out", undefined, cookie);
        expect(signedOut.status).toBe(204);
        expect(cookieLine(signedOut, DEVICE_COOKIE)).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/);
        expect(yield* client["devices.list"]()).toEqual([]);
        expect(yield* sessionStatus(cookie)).toBe(401);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("ends the session when the host revokes the device", () =>
    run((client) =>
      Effect.gen(function* () {
        const { device, cookie } = yield* pair(client);
        yield* client["devices.revoke"]({ deviceId: device.id });
        expect(yield* sessionStatus(cookie)).toBe(401);
        expect(yield* client["devices.list"]()).toEqual([]);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("keeps the remote socket closed until device permissions are enforced", () =>
    run((client) =>
      Effect.gen(function* () {
        const { cookie } = yield* pair(client);
        expect((yield* remoteGet("/ws", upgrade)).status).toBe(401);
        const socket = yield* remoteGet("/ws", { ...upgrade, ...cookie });
        expect(socket.status).toBe(503);
        expect(socket.headers["upgrade"]).toBeUndefined();
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("is refused as signed out on the administrative listener", () =>
    run((client) =>
      Effect.gen(function* () {
        const { cookie } = yield* pair(client);
        expect(yield* sessionStatus(cookie)).toBe(200);
        const socket = yield* adminGet("/ws", {
          ...upgrade,
          origin: "http://localhost",
          ...cookie,
        });
        const session = yield* adminGet("/api/session", cookie);
        const device = yield* adminGet("/api/device", cookie);
        expect([socket.status, session.status, device.status]).toEqual([401, 401, 404]);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("streams the device list to the host", () =>
    run((client) =>
      Effect.gen(function* () {
        const devices = yield* Devices;
        expect(yield* devices.list).toEqual([]);
        const { device } = yield* pair(client);
        expect((yield* devices.list).map((entry) => entry.id)).toEqual([device.id]);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );
});

describe("devices on a copied profile", () => {
  const otherInstance = "c8f1a4e2-7d3b-4a6c-8e5f-1b9d2c7a3e04";

  it.effect("does not authenticate a device from another instance and removes it", () =>
    Effect.gen(function* () {
      const home = makeTempHome();
      const paired = yield* run((client) => pair(client)).pipe(
        Effect.scoped,
        Effect.provide(pairingApp({ home })),
      );
      yield* run((client) =>
        Effect.gen(function* () {
          expect(yield* sessionStatus(paired.cookie)).toBe(401);
          expect(yield* client["devices.list"]()).toEqual([]);
          const sql = yield* SqlClient.SqlClient;
          const rows = yield* sql`SELECT id FROM devices`.pipe(Effect.orDie);
          expect(rows).toEqual([]);
        }),
      ).pipe(
        Effect.scoped,
        Effect.provide(
          pairingApp({ home, environment: { ...testEnvironment, instance: otherInstance } }),
        ),
      );
    }),
  );

  it.effect("keeps a device from another instance invalid when cleanup did not run", () =>
    run((client) =>
      Effect.gen(function* () {
        const { device, secret, cookie } = yield* pair(client);
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE devices SET instance = ${otherInstance} WHERE id = ${device.id}`.pipe(
          Effect.orDie,
        );
        expect(yield* sessionStatus(cookie)).toBe(401);
        expect(yield* client["devices.list"]()).toEqual([]);
        const devices = yield* Devices;
        expect((yield* devices.authenticate(secret, undefined))._tag).toBe("None");
        const rows = yield* sql<{ readonly id: string }>`SELECT id FROM devices`.pipe(Effect.orDie);
        expect(rows.map((row) => row.id)).toEqual([device.id]);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("keeps its devices on a restart with the same instance", () =>
    Effect.gen(function* () {
      const home = makeTempHome();
      const paired = yield* run((client) => pair(client)).pipe(
        Effect.scoped,
        Effect.provide(pairingApp({ home })),
      );
      const status = yield* sessionStatus(paired.cookie).pipe(Effect.provide(pairingApp({ home })));
      expect(status).toBe(200);
    }),
  );

  it.effect("cannot approve a device without an instance", () =>
    run((client) =>
      Effect.gen(function* () {
        const devices = yield* Devices;
        const error = yield* Effect.flip(
          devices.create({
            name: "Jane's MacBook Air",
            userAgent: SAFARI,
            login: null,
            assistant: false,
          }),
        );
        expect(error.reason).toBe("unavailable");
        expect(yield* client["devices.list"]()).toEqual([]);
      }),
    ).pipe(
      Effect.provide(
        pairingApp({ remote: false, environment: { ...testEnvironment, instance: null } }),
      ),
    ),
  );
});
