import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-node";
import { it } from "@effect/vitest";
import type { DeviceRefusal, DeviceSession, PairingTicket } from "@kinglet/contracts";
import { Clock, Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";
import * as NodeCrypto from "node:crypto";
import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import { describe, expect } from "vitest";
import { migrations } from "../src/persistence/migrations.ts";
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
import { EXTERNAL_HOST, EXTERNAL_URL, type RawResponse } from "./support/remote.ts";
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
          build: null,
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
        expect(yield* sessionStatus(cookie)).toBe(200);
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

const refusalOf = (response: RawResponse) => ({
  status: response.status,
  body: json<DeviceRefusal>(response),
});

const renewedPair = (client: Client) =>
  Effect.gen(function* () {
    const paired = yield* pair(client);
    yield* setColumn("session_issued_at", (yield* Clock.currentTimeMillis) - 31 * DAY);
    const renewed = yield* remotePost("/api/device/renew", undefined, paired.cookie);
    expect(renewed.status).toBe(200);
    const fresh = cookieValue(renewed, DEVICE_COOKIE) ?? "";
    expect(fresh).not.toBe(paired.secret);
    return { ...paired, fresh: { cookie: `${DEVICE_COOKIE}=${fresh}` } };
  });

describe("a secret held by two apps", () => {
  it.effect(
    "accepts the previous secret for 60 seconds after a renewal, then answers replaced",
    () =>
      run((client) =>
        Effect.gen(function* () {
          const { cookie, fresh } = yield* renewedPair(client);
          const sql = yield* SqlClient.SqlClient;
          const rows = yield* sql<{
            readonly session_hash: string;
            readonly previous_session_hash: string;
          }>`SELECT session_hash, previous_session_hash FROM devices`.pipe(Effect.orDie);
          expect(rows).toEqual([
            {
              session_hash: sha256(fresh.cookie.slice(DEVICE_COOKIE.length + 1)),
              previous_session_hash: sha256(cookie.cookie.slice(DEVICE_COOKIE.length + 1)),
            },
          ]);
          const previous = yield* remoteGet("/api/device", cookie);
          expect(previous.status).toBe(200);
          expect(json<DeviceSession>(previous).renew).toBe(false);
          const again = yield* remotePost("/api/device/renew", undefined, cookie);
          expect(again.status).toBe(200);
          expect(json<DeviceSession>(again).renew).toBe(false);
          expect(setCookies(again)).toEqual([]);
          yield* TestClock.adjust("59999 millis");
          expect(yield* sessionStatus(cookie)).toBe(200);
          expect(yield* sessionStatus(fresh)).toBe(200);
          yield* TestClock.adjust("1 millis");
          expect(refusalOf(yield* remoteGet("/api/device", cookie))).toEqual({
            status: 401,
            body: { reason: "replaced" },
          });
          const renewLater = yield* remotePost("/api/device/renew", undefined, cookie);
          expect(refusalOf(renewLater)).toEqual({ status: 401, body: { reason: "replaced" } });
          expect(setCookies(renewLater)).toEqual([]);
          const socket = yield* remoteGet("/ws", { ...upgrade, ...cookie });
          expect(refusalOf(socket)).toEqual({ status: 401, body: { reason: "replaced" } });
          expect(yield* sessionStatus(fresh)).toBe(200);
          expect(yield* client["devices.list"]()).toHaveLength(1);
        }),
      ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("answers signed out for an unknown, missing or revoked secret", () =>
    run((client) =>
      Effect.gen(function* () {
        const { device, cookie, fresh } = yield* renewedPair(client);
        const signedOut = { status: 401, body: { reason: "signedOut" } };
        expect(refusalOf(yield* remoteGet("/api/device"))).toEqual(signedOut);
        const guess = { cookie: `${DEVICE_COOKIE}=guess` };
        expect(refusalOf(yield* remoteGet("/api/device", guess))).toEqual(signedOut);
        expect(refusalOf(yield* remotePost("/api/device/renew", undefined, guess))).toEqual(
          signedOut,
        );
        yield* client["devices.revoke"]({ deviceId: device.id });
        expect(refusalOf(yield* remoteGet("/api/device", fresh))).toEqual(signedOut);
        expect(refusalOf(yield* remoteGet("/api/device", cookie))).toEqual(signedOut);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("renews once when two tabs of one browser renew at the same time", () =>
    run((client) =>
      Effect.gen(function* () {
        const { cookie } = yield* pair(client);
        yield* setColumn("session_issued_at", (yield* Clock.currentTimeMillis) - 31 * DAY);
        const answers = yield* Effect.all(
          [
            remotePost("/api/device/renew", undefined, cookie),
            remotePost("/api/device/renew", undefined, cookie),
          ],
          { concurrency: "unbounded" },
        );
        expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
        const issued = answers.flatMap((answer) => setCookies(answer));
        expect(issued).toHaveLength(1);
        const fresh = issued[0]?.split(";")[0] ?? "";
        expect(yield* sessionStatus({ cookie: fresh })).toBe(200);
        expect(yield* sessionStatus(cookie)).toBe(200);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.live("refuses the previous secret once the window has passed on the real clock", () =>
    run((client) =>
      Effect.gen(function* () {
        const { cookie, fresh } = yield* renewedPair(client);
        expect(yield* sessionStatus(cookie)).toBe(200);
        yield* Effect.sleep("400 millis");
        expect(refusalOf(yield* remoteGet("/api/device", cookie))).toEqual({
          status: 401,
          body: { reason: "replaced" },
        });
        expect(yield* sessionStatus(fresh)).toBe(200);
      }),
    ).pipe(Effect.provide(pairingApp({ previousSecretGrace: "250 millis" }))),
  );

  it.effect("adds the previous secret to an existing profile and keeps its devices", () =>
    Effect.gen(function* () {
      const home = makeTempHome();
      const file = NodePath.join(home, "userdata", "kinglet.sqlite");
      NodeFs.mkdirSync(NodePath.dirname(file), { recursive: true });
      const before = Object.fromEntries(
        Object.entries(migrations).filter(([name]) => name < "0028"),
      );
      const secret = "fictional-device-secret-for-an-older-profile";
      const at = new Date(yield* Clock.currentTimeMillis).toISOString();
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO devices ${sql.insert({
          id: "0e6b2f4a-8c1d-4e3f-9a5b-7d2c6e8f1a03",
          instance: testEnvironment.instance,
          name: "Jane's iPad",
          permissions: JSON.stringify(["mail"]),
          user_agent: SAFARI,
          login: null,
          session_hash: sha256(secret),
          session_issued_at: at,
          created_at: at,
          collected_at: at,
          last_used_at: at,
        })}`;
      }).pipe(
        Effect.orDie,
        Effect.provide(
          SqliteMigrator.layer({ loader: SqliteMigrator.fromRecord(before) }).pipe(
            Layer.provideMerge(SqliteClient.layer({ filename: file })),
          ),
        ),
      );
      yield* Effect.gen(function* () {
        expect(yield* sessionStatus({ cookie: `${DEVICE_COOKIE}=${secret}` })).toBe(200);
        const sql = yield* SqlClient.SqlClient;
        const rows = yield* sql<{ readonly previous_session_hash: string | null }>`
          SELECT previous_session_hash FROM devices
        `.pipe(Effect.orDie);
        expect(rows).toEqual([{ previous_session_hash: null }]);
      }).pipe(Effect.scoped, Effect.provide(pairingApp({ home })));
    }),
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
        expect((yield* devices.authenticate(secret, undefined))._tag).toBe("Failure");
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
