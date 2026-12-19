import { NodeSocket } from "@effect/platform-node";
import { it } from "@effect/vitest";
import {
  DEVICE_LIMIT,
  KingletRpcs,
  type PairingWindow,
  type DeviceSession,
  type PairingProblem,
  type PairingTicket,
} from "@kinglet/contracts";
import { Effect, Exit, Layer, Queue, Stream } from "effect";
import { HttpServer } from "effect/http";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";
import * as NodeCrypto from "node:crypto";
import { describe, expect } from "vitest";
import { AppKey } from "../src/http/AppKey.ts";
import { DEVICE_COOKIE } from "../src/remote/Devices.ts";
import { PAIRING_COOKIE } from "../src/remote/Pairing.ts";
import { RemoteAccess } from "../src/remote/RemoteAccess.ts";
import { eventually, makeClient, type Client } from "./support/mailClient.ts";
import {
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
import type { RawResponse } from "./support/remote.ts";
import { makeTempHome, testEnvironment } from "./support/testApp.ts";

const jane = { "user-agent": SAFARI };

const requestAccess = (name: string, headers: Record<string, string> = jane) =>
  Effect.gen(function* () {
    const response = yield* remotePost("/api/pair", { name }, headers);
    return { response, cookie: cookieValue(response, PAIRING_COOKIE) };
  });

const pairingCookie = (secret: string | undefined) => ({ cookie: `${PAIRING_COOKIE}=${secret}` });

const statusOf = (secret: string | undefined) =>
  Effect.map(
    remoteGet("/api/pair", pairingCookie(secret)),
    (response) => json<{ status: string }>(response).status,
  );

const ticketOf = (response: RawResponse) => json<PairingTicket>(response);

const run = <A, E, R>(body: (client: Client) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    return yield* body(client);
  });

const insertDevices = (count: number, instance = testEnvironment.instance ?? "") =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    for (let index = 0; index < count; index++) {
      yield* sql`INSERT INTO devices ${sql.insert({
        id: NodeCrypto.randomUUID(),
        instance,
        name: `Device ${index}`,
        permissions: JSON.stringify(["mail"]),
        user_agent: SAFARI,
        login: null,
        session_hash: null,
        session_issued_at: null,
        created_at: new Date(0).toISOString(),
        collected_at: new Date(0).toISOString(),
        last_used_at: new Date(0).toISOString(),
      })}`;
    }
  }).pipe(Effect.orDie);

describe("pairing window", () => {
  it.effect("refuses a request while nobody has Link a device open", () =>
    Effect.gen(function* () {
      const { response } = yield* requestAccess("Jane's MacBook Air");
      expect(response.status).toBe(409);
      expect(json<PairingProblem>(response)).toEqual({
        reason: "closed",
        message: expect.stringContaining("choose Link a device"),
      });
      expect(setCookies(response)).toEqual([]);
    }).pipe(Effect.provide(pairingApp())),
  );

  it.effect("cannot open without remote access", () =>
    run((client) =>
      Effect.gen(function* () {
        const error = yield* client["devices.openPairing"]().pipe(Stream.runDrain, Effect.flip);
        expect(error).toMatchObject({ reason: "unavailable" });
      }),
    ).pipe(Effect.provide(pairingApp({ remote: false }))),
  );

  it.effect("closes after 5 minutes and denies pending requests", () =>
    run((client) =>
      Effect.gen(function* () {
        const window = yield* openPairing(client);
        expect(window.first).toMatchObject({ _tag: "open", attemptsLeft: 5 });
        const { response, cookie } = yield* requestAccess("Jane's MacBook Air");
        expect(ticketOf(response).expiresIn).toBe(300);
        yield* TestClock.adjust("4 minutes");
        expect(yield* statusOf(cookie)).toBe("pending");
        const later = yield* requestAccess("Jane's iPhone");
        expect(ticketOf(later.response).expiresIn).toBe(60);
        yield* TestClock.adjust("1 minute");
        expect(yield* window.next).toEqual({ _tag: "closed", reason: "timeout" });
        expect(yield* statusOf(cookie)).toBe("denied");
        expect((yield* requestAccess("Jane's iPad")).response.status).toBe(409);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("closes when the host closes Link a device and denies what was not approved", () =>
    run((client) =>
      Effect.gen(function* () {
        const window = yield* openPairing(client);
        const approved = yield* requestAccess("Jane's MacBook Air");
        const stray = yield* requestAccess("Printer");
        const match = yield* client["devices.match"]({ code: ticketOf(approved.response).code });
        yield* client["devices.approve"]({ requestId: match.requestId, assistant: false });
        yield* window.close;
        expect(yield* statusOf(stray.cookie)).toBe("denied");
        expect(yield* statusOf(approved.cookie)).toBe("approved");
        const refused = yield* remotePost(
          "/api/pair/collect",
          undefined,
          pairingCookie(stray.cookie),
        );
        expect(refused.status).toBe(409);
        expect(cookieValue(refused, DEVICE_COOKIE)).toBeUndefined();
        expect((yield* requestAccess("Jane's iPad")).response.status).toBe(409);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.live("closes when the host's socket disconnects", () =>
    Effect.gen(function* () {
      const url = yield* HttpServer.addressFormattedWith((address) =>
        Effect.succeed(`${address.replace("http", "ws")}/ws`),
      );
      const appKey = yield* AppKey;
      const key = new URLSearchParams(new URL(appKey.signInUrl).hash.slice(1)).get("key") ?? "";
      const pending = yield* Effect.gen(function* () {
        const client = yield* RpcClient.make(KingletRpcs);
        const states = yield* Queue.unbounded<PairingWindow>();
        yield* client["devices.openPairing"]().pipe(
          Stream.runForEach((state) => Queue.offer(states, state)),
          Effect.forkScoped,
        );
        expect(yield* Queue.take(states)).toMatchObject({ _tag: "open" });
        const { response, cookie } = yield* requestAccess("Jane's MacBook Air");
        expect(response.status).toBe(200);
        return cookie;
      }).pipe(
        Effect.scoped,
        Effect.provide(
          RpcClient.layerProtocolSocket().pipe(
            Layer.provide(
              NodeSocket.layerWebSocket(url, { protocols: ["kinglet", `kinglet-key.${key}`] }),
            ),
            Layer.provide(RpcSerialization.layerJson),
          ),
        ),
      );
      const remote = yield* RemoteAccess;
      yield* eventually(
        Effect.map(statusOf(pending), (status) => (status === "denied" ? status : undefined)).pipe(
          Effect.provideService(RemoteAccess, remote),
        ),
      );
      expect((yield* requestAccess("Jane's iPhone")).response.status).toBe(409);
    }).pipe(Effect.provide(pairingApp())),
  );

  it.effect("closes the older window when the host opens another", () =>
    run((client) =>
      Effect.gen(function* () {
        const first = yield* openPairing(client);
        const { cookie } = yield* requestAccess("Jane's MacBook Air");
        const second = yield* openPairing(client);
        expect(yield* first.next).toEqual({ _tag: "closed", reason: "replaced" });
        expect(second.first).toMatchObject({ _tag: "open" });
        expect(yield* statusOf(cookie)).toBe("denied");
        expect((yield* requestAccess("Jane's iPhone")).response.status).toBe(200);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("closes after 5 wrong codes", () =>
    run((client) =>
      Effect.gen(function* () {
        const window = yield* openPairing(client);
        const { response, cookie } = yield* requestAccess("Jane's MacBook Air");
        const code = ticketOf(response).code;
        const wrong = code === "000000" ? "111111" : "000000";
        for (const left of [4, 3, 2, 1]) {
          const error = yield* Effect.flip(client["devices.match"]({ code: wrong }));
          expect(error).toMatchObject({
            reason: "wrongCode",
            message: `The code does not match. ${left} ${left === 1 ? "attempt" : "attempts"} left.`,
          });
          expect(yield* window.next).toMatchObject({ _tag: "open", attemptsLeft: left });
        }
        const last = yield* Effect.flip(client["devices.match"]({ code: wrong }));
        expect(last.message).toContain("closed after 5 wrong codes");
        expect(yield* window.next).toEqual({ _tag: "closed", reason: "attempts" });
        expect(yield* statusOf(cookie)).toBe("denied");
        expect(yield* Effect.flip(client["devices.match"]({ code }))).toMatchObject({
          reason: "closed",
        });
      }),
    ).pipe(Effect.provide(pairingApp())),
  );
});

describe("pairing requests", () => {
  it.effect("answers a 6-digit code and binds the request to the browser", () =>
    run((client) =>
      Effect.gen(function* () {
        yield* openPairing(client);
        const { response, cookie } = yield* requestAccess("  Jane's MacBook Air  ", {
          ...jane,
          "tailscale-user-login": "jane@example.com",
          "x-forwarded-for": "198.51.100.9, 100.64.0.7",
        });
        expect(response.status).toBe(200);
        const ticket = ticketOf(response);
        expect(ticket.code).toMatch(/^\d{6}$/);
        expect(ticket.expiresIn).toBe(300);
        expect(response.headers["cache-control"]).toBe("no-store");
        const line = cookieLine(response, PAIRING_COOKIE) ?? "";
        expect(line).toMatch(/; HttpOnly/);
        expect(line).toMatch(/; Secure/);
        expect(line).toMatch(/; SameSite=Strict/);
        expect(line).toMatch(/; Path=\//);
        expect(line).not.toMatch(/Domain/i);
        expect(cookie).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(response.body).not.toContain(cookie);
        expect(yield* statusOf(cookie)).toBe("pending");
        const match = yield* client["devices.match"]({ code: ticket.code });
        expect(match).toMatchObject({
          name: "Jane's MacBook Air",
          userAgent: SAFARI,
          login: "jane@example.com",
          address: "100.64.0.7",
        });
        expect(JSON.stringify(match)).not.toContain(cookie);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("rejects names with control or format characters", () =>
    run((client) =>
      Effect.gen(function* () {
        yield* openPairing(client);
        for (const [name, message] of [
          ["Jane's MacBook Air\u202e", "invisible"],
          ["Jane's\u0007 MacBook", "control"],
          ["\u200bJane", "invisible"],
          ["   ", "required"],
          ["x".repeat(65), "64"],
        ] as const) {
          const { response, cookie } = yield* requestAccess(name);
          expect(response.status).toBe(400);
          expect(json<PairingProblem>(response).reason).toBe("invalidName");
          expect(json<PairingProblem>(response).message).toContain(message);
          expect(cookie).toBeUndefined();
        }
        expect((yield* requestAccess("x".repeat(64))).response.status).toBe(200);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("allows 3 pending requests at a time", () =>
    run((client) =>
      Effect.gen(function* () {
        yield* openPairing(client);
        const first = yield* requestAccess("Jane's MacBook Air");
        for (const name of ["Jane's iPhone", "Jane's iPad"])
          expect((yield* requestAccess(name)).response.status).toBe(200);
        const extra = yield* requestAccess("Printer");
        expect(extra.response.status).toBe(429);
        expect(json<PairingProblem>(extra.response)).toEqual({
          reason: "busy",
          message: expect.stringContaining("Try again later"),
        });
        const match = yield* client["devices.match"]({ code: ticketOf(first.response).code });
        yield* client["devices.deny"]({ requestId: match.requestId });
        expect(yield* statusOf(first.cookie)).toBe("denied");
        expect((yield* requestAccess("Printer")).response.status).toBe(200);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("replaces the earlier request of the same browser", () =>
    run((client) =>
      Effect.gen(function* () {
        yield* openPairing(client);
        const first = yield* requestAccess("Jane's MacBook Air");
        const again = yield* requestAccess("Jane's MacBook Air", {
          ...jane,
          ...pairingCookie(first.cookie),
        });
        expect(again.response.status).toBe(200);
        expect(yield* statusOf(first.cookie)).toBe("expired");
        expect(yield* statusOf(again.cookie)).toBe("pending");
        const code = ticketOf(first.response).code;
        expect(yield* Effect.flip(client["devices.match"]({ code }))).toMatchObject({
          reason: "wrongCode",
        });
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("allows 10 requests in 10 minutes", () =>
    run((client) =>
      Effect.gen(function* () {
        const window = yield* openPairing(client);
        for (let index = 0; index < 10; index++) {
          const { response } = yield* requestAccess(`Browser ${index}`);
          expect(response.status).toBe(200);
          const match = yield* client["devices.match"]({ code: ticketOf(response).code });
          yield* client["devices.deny"]({ requestId: match.requestId });
        }
        expect((yield* requestAccess("Browser 10")).response.status).toBe(429);
        yield* window.close;
        yield* TestClock.adjust("10 minutes");
        yield* openPairing(client);
        expect((yield* requestAccess("Browser 10")).response.status).toBe(200);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("counts a code that matches nothing as wrong and approves nothing", () =>
    run((client) =>
      Effect.gen(function* () {
        yield* openPairing(client);
        const { response } = yield* requestAccess("Jane's MacBook Air");
        const code = ticketOf(response).code;
        const wrong = code === "123456" ? "654321" : "123456";
        expect(yield* Effect.flip(client["devices.match"]({ code: wrong }))).toMatchObject({
          reason: "wrongCode",
        });
        expect(yield* client["devices.list"]()).toEqual([]);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("drops pending requests on a restart", () =>
    Effect.gen(function* () {
      const dir = makeTempHome();
      const first = yield* run((client) =>
        Effect.gen(function* () {
          yield* openPairing(client);
          const pending = yield* requestAccess("Jane's MacBook Air");
          const approved = yield* requestAccess("Jane's iPhone");
          const match = yield* client["devices.match"]({ code: ticketOf(approved.response).code });
          yield* client["devices.approve"]({ requestId: match.requestId, assistant: false });
          return { pending: pending.cookie, approved: approved.cookie };
        }),
      ).pipe(Effect.scoped, Effect.provide(pairingApp({ home: dir })));
      yield* run((client) =>
        Effect.gen(function* () {
          expect(yield* statusOf(first.pending)).toBe("expired");
          expect(yield* statusOf(first.approved)).toBe("expired");
          const collect = yield* remotePost(
            "/api/pair/collect",
            undefined,
            pairingCookie(first.approved),
          );
          expect(collect.status).toBe(410);
          expect(cookieValue(collect, DEVICE_COOKIE)).toBeUndefined();
          yield* openPairing(client);
          expect((yield* requestAccess("Jane's MacBook Air")).response.status).toBe(200);
        }),
      ).pipe(Effect.scoped, Effect.provide(pairingApp({ home: dir })));
    }),
  );
});

describe("approval and collection", () => {
  const pairOne = (client: Client, headers: Record<string, string> = jane, assistant = false) =>
    Effect.gen(function* () {
      const { response, cookie } = yield* requestAccess("Jane's MacBook Air", headers);
      const match = yield* client["devices.match"]({ code: ticketOf(response).code });
      const device = yield* client["devices.approve"]({ requestId: match.requestId, assistant });
      return { device, cookie };
    });

  it.effect("approves by code and lets the browser collect its session once", () =>
    run((client) =>
      Effect.gen(function* () {
        yield* openPairing(client);
        const { device, cookie } = yield* pairOne(client);
        expect(device).toMatchObject({
          name: "Jane's MacBook Air",
          permissions: ["mail"],
          collectedAt: null,
        });
        expect((yield* client["devices.list"]()).map((entry) => entry.id)).toEqual([device.id]);
        const status = yield* remoteGet("/api/pair", pairingCookie(cookie));
        expect(json<{ status: string }>(status).status).toBe("approved");
        expect(setCookies(status)).toEqual([]);
        const collected = yield* remotePost("/api/pair/collect", undefined, pairingCookie(cookie));
        expect(collected.status).toBe(200);
        const session = json<DeviceSession>(collected);
        expect(session).toEqual({
          device: { id: device.id, name: "Jane's MacBook Air", permissions: ["mail"] },
          environment: { id: testEnvironment.id, name: "Jane's Mac mini" },
          renew: false,
          build: null,
        });
        const line = cookieLine(collected, DEVICE_COOKIE) ?? "";
        expect(line).toMatch(/; Max-Age=34560000/);
        expect(line).toMatch(/; HttpOnly/);
        expect(line).toMatch(/; Secure/);
        expect(line).toMatch(/; SameSite=Strict/);
        expect(line).toMatch(/; Path=\//);
        expect(line).not.toMatch(/Domain/i);
        expect(cookieLine(collected, PAIRING_COOKIE)).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/);
        const again = yield* remotePost("/api/pair/collect", undefined, pairingCookie(cookie));
        expect(again.status).toBe(410);
        expect(cookieValue(again, DEVICE_COOKIE)).toBeUndefined();
        const listed = yield* client["devices.list"]();
        expect(listed).toHaveLength(1);
        expect(listed[0]?.collectedAt).not.toBeNull();
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("grants the assistant only when the host chooses it", () =>
    run((client) =>
      Effect.gen(function* () {
        yield* openPairing(client);
        const { device } = yield* pairOne(client, jane, true);
        expect(device.permissions).toEqual(["mail", "assistant"]);
        const changed = yield* client["devices.setPermissions"]({
          deviceId: device.id,
          assistant: false,
        });
        expect(changed.permissions).toEqual(["mail"]);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("gives another browser no session without the request's secret", () =>
    run((client) =>
      Effect.gen(function* () {
        yield* openPairing(client);
        const { cookie } = yield* pairOne(client);
        const other = yield* requestAccess("Jane's iPhone");
        for (const headers of [{}, pairingCookie(other.cookie), pairingCookie("guess")]) {
          const response = yield* remotePost("/api/pair/collect", undefined, headers);
          expect([409, 410]).toContain(response.status);
          expect(cookieValue(response, DEVICE_COOKIE)).toBeUndefined();
        }
        const own = yield* remotePost("/api/pair/collect", undefined, pairingCookie(cookie));
        expect(own.status).toBe(200);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("removes an approved device that nobody collects within 60 seconds", () =>
    run((client) =>
      Effect.gen(function* () {
        yield* openPairing(client);
        const { cookie } = yield* pairOne(client);
        yield* TestClock.adjust("59 seconds");
        expect(yield* client["devices.list"]()).toHaveLength(1);
        yield* TestClock.adjust("1 second");
        expect(yield* client["devices.list"]()).toEqual([]);
        expect(yield* statusOf(cookie)).toBe("expired");
        const late = yield* remotePost("/api/pair/collect", undefined, pairingCookie(cookie));
        expect(late.status).toBe(410);
        expect(cookieValue(late, DEVICE_COOKIE)).toBeUndefined();
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("keeps a collected device after 60 seconds", () =>
    run((client) =>
      Effect.gen(function* () {
        yield* openPairing(client);
        const { cookie } = yield* pairOne(client);
        yield* remotePost("/api/pair/collect", undefined, pairingCookie(cookie));
        yield* TestClock.adjust("2 minutes");
        expect(yield* client["devices.list"]()).toHaveLength(1);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("refuses an approval beyond the device limit and creates no device", () =>
    run((client) =>
      Effect.gen(function* () {
        yield* insertDevices(DEVICE_LIMIT);
        yield* openPairing(client);
        const { response, cookie } = yield* requestAccess("Jane's MacBook Air");
        const match = yield* client["devices.match"]({ code: ticketOf(response).code });
        const error = yield* Effect.flip(
          client["devices.approve"]({ requestId: match.requestId, assistant: false }),
        );
        expect(error).toMatchObject({
          reason: "limit",
          message: expect.stringContaining("Revoke"),
        });
        expect(yield* client["devices.list"]()).toHaveLength(DEVICE_LIMIT);
        expect(yield* statusOf(cookie)).toBe("pending");
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("checks the limit in the same step as the insert", () =>
    run((client) =>
      Effect.gen(function* () {
        yield* insertDevices(DEVICE_LIMIT - 1);
        yield* openPairing(client);
        const matches = [];
        for (const name of ["Jane's MacBook Air", "Jane's iPhone"]) {
          const { response } = yield* requestAccess(name);
          matches.push(yield* client["devices.match"]({ code: ticketOf(response).code }));
        }
        const results = yield* Effect.all(
          matches.map((match) =>
            Effect.exit(
              client["devices.approve"]({ requestId: match.requestId, assistant: false }),
            ),
          ),
          { concurrency: "unbounded" },
        );
        expect(results.filter(Exit.isSuccess)).toHaveLength(1);
        expect(yield* client["devices.list"]()).toHaveLength(DEVICE_LIMIT);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("does not approve a denied request", () =>
    run((client) =>
      Effect.gen(function* () {
        yield* openPairing(client);
        const { response, cookie } = yield* requestAccess("Jane's MacBook Air");
        const match = yield* client["devices.match"]({ code: ticketOf(response).code });
        yield* client["devices.deny"]({ requestId: match.requestId });
        expect(
          yield* Effect.flip(
            client["devices.approve"]({ requestId: match.requestId, assistant: false }),
          ),
        ).toMatchObject({ reason: "notPending" });
        expect(yield* statusOf(cookie)).toBe("denied");
        expect(yield* client["devices.list"]()).toEqual([]);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.effect("needs the same tailnet login to collect", () =>
    run((client) =>
      Effect.gen(function* () {
        yield* openPairing(client);
        const { cookie } = yield* pairOne(client, {
          ...jane,
          "tailscale-user-login": "jane@example.com",
        });
        for (const login of [{}, { "tailscale-user-login": "john@example.com" }]) {
          const response = yield* remotePost("/api/pair/collect", undefined, {
            ...pairingCookie(cookie),
            ...login,
          });
          expect(response.status).toBe(409);
          expect(cookieValue(response, DEVICE_COOKIE)).toBeUndefined();
        }
      }),
    ).pipe(Effect.provide(pairingApp())),
  );
});
