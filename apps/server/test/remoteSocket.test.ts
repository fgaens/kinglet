import { it } from "@effect/vitest";
import {
  DeviceAccessError,
  DeviceRpcs,
  KingletRpcs,
  type AppNotification,
} from "@kinglet/contracts";
import { Clock, Deferred, Effect, Exit, Queue, Stream } from "effect";
import { RpcClient } from "effect/rpc";
import { SqlClient } from "effect/sql";
import { describe, expect } from "vitest";
import { MailArrivals } from "../src/mail/MailArrivals.ts";
import { DEVICE_COOKIE, Devices } from "../src/remote/Devices.ts";
import { RemoteAccess } from "../src/remote/RemoteAccess.ts";
import { holdBack, jane, news } from "./support/delivery.ts";
import { FakeAgent, reply } from "./support/FakeAgent.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, inboxScope, input, makeClient, type Client } from "./support/mailClient.ts";
import {
  connectDevice,
  cookieValue,
  pairDevice,
  pairingApp,
  remoteGet,
  remotePost,
} from "./support/pairing.ts";
import { EXTERNAL_URL } from "./support/remote.ts";
import { addAccount, content, draftRow, newDraftId } from "./support/drafts.ts";

const upgrade = {
  connection: "Upgrade",
  upgrade: "websocket",
  "sec-websocket-version": "13",
  "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
  "sec-websocket-protocol": "kinglet",
  origin: EXTERNAL_URL,
};

const run = <A, E, R>(body: (client: Client) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    return yield* body(client);
  }).pipe(Effect.scoped);

const connected = (cookie: string) =>
  Effect.gen(function* () {
    const device = yield* connectDevice(DeviceRpcs, { cookie });
    yield* Deferred.await(device.connected).pipe(Effect.timeout("2 seconds"));
    return device;
  });

const closesWithin = (disconnected: Deferred.Deferred<void>, duration: "1 second") =>
  Deferred.await(disconnected).pipe(
    Effect.timeout(duration),
    Effect.exit,
    Effect.map(Exit.isSuccess),
  );

const isOpen = (disconnected: Deferred.Deferred<void>) =>
  Effect.map(Deferred.isDone(disconnected), (done) => !done);

const refusal = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => (error instanceof DeviceAccessError ? error.reason : "other")),
  );

const prompt = {
  provider: "claude",
  mode: "full-access",
  contextMessageId: null,
  text: "Summarise my inbox",
} as const;

describe("remote socket", () => {
  it.live("upgrades only with a device session and serves mail to the device", () =>
    run((host) =>
      Effect.gen(function* () {
        const jane = yield* pairDevice(host, "Jane's MacBook Air");
        expect((yield* remoteGet("/ws", upgrade)).status).toBe(401);
        expect((yield* remoteGet("/ws", { ...upgrade, cookie: jane.cookie })).status).toBe(101);
        const { client } = yield* connected(jane.cookie);
        expect((yield* client["environment.get"]()).description.name).toBe("Jane's Mac mini");
        expect(yield* client["accounts.list"]()).toEqual([]);
        expect((yield* client["settings.get"]()).screener).toBeDefined();
        expect(yield* refusal(client["threads.list"]())).toBe("permission");
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.live("checks a call against the device that opened the socket", () =>
    run((host) =>
      Effect.gen(function* () {
        const jane = yield* pairDevice(host, "Jane's MacBook Air");
        const john = yield* pairDevice(host, "John's Mac mini", { assistant: true });
        const own = yield* connected(john.cookie);
        expect(yield* own.client["threads.list"]()).toEqual([]);
        const { client } = yield* connected(jane.cookie);
        const forged = client["threads.list"]().pipe(
          RpcClient.withHeaders({
            cookie: john.cookie,
            "tailscale-user-login": "john@example.com",
          }),
        );
        expect(yield* refusal(forged)).toBe("permission");
        const created = client["threads.create"](prompt).pipe(
          RpcClient.withHeaders({ cookie: john.cookie }),
        );
        expect(yield* refusal(created)).toBe("permission");
        expect(yield* host["threads.list"]()).toEqual([]);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.live(
    "gives a mail-only device the host's processed lists, counts and locations",
    () => {
      const fake = new FakeMailServer();
      fake.deliver("INBOX", "Lunch on Friday?", { from: jane });
      fake.deliver("INBOX", "This week in news", { from: news });
      return run((host) =>
        Effect.gen(function* () {
          yield* host["accounts.addImap"](input);
          const inbox = yield* inboxScope(host);
          const listed = yield* eventually(
            host["messages.list"]({ scope: inbox, limit: 50 }).pipe(
              Effect.map((result) =>
                result.messages.length === 2 &&
                result.messages.every((message) => message.snippet !== "")
                  ? result.messages
                  : undefined,
              ),
            ),
          );
          const [weekly, lunch] = ["This week in news", "Lunch on Friday?"].map((subject) => {
            const message = listed.find((entry) => entry.subject === subject);
            if (message === undefined) throw new Error(`missing ${subject}`);
            return message.id;
          });
          yield* holdBack([weekly!]);
          const paired = yield* pairDevice(host, "Jane's MacBook Air");
          const { client } = yield* connected(paired.cookie);
          for (const scope of [inbox, { _tag: "allInboxes" } as const]) {
            for (const pending of [undefined, "show"] as const) {
              const request = { scope, limit: 50, ...(pending === undefined ? {} : { pending }) };
              const own = yield* host["messages.list"](request);
              expect(yield* client["messages.list"](request)).toEqual(own);
            }
          }
          const hidden = yield* client["messages.list"]({ scope: inbox, limit: 50 });
          expect(hidden.messages.map((message) => message.subject)).toEqual(["Lunch on Friday?"]);
          expect(hidden.pending?.count).toBe(1);
          expect(yield* client["mailboxes.list"]()).toEqual(yield* host["mailboxes.list"]());
          expect(
            (yield* client["mailboxes.list"]()).find((mailbox) => mailbox.role === "inbox")?.unread,
          ).toBe(1);
          expect(yield* client["senders.summary"]()).toEqual(yield* host["senders.summary"]());
          expect(yield* client["messages.locate"]({ messageId: lunch! })).toEqual({
            _tag: "found",
            messageId: lunch,
          });
          yield* host["messages.move"]({
            messageIds: [weekly!],
            target: { _tag: "role", role: "archive" },
          });
          const moved = yield* client["messages.locate"]({ messageId: weekly! });
          expect(moved).toMatchObject({ _tag: "moved", mailboxName: "Archive", by: null });
          expect(yield* host["messages.locate"]({ messageId: weekly! })).toEqual(moved);
        }),
      ).pipe(Effect.provide(pairingApp({ fake })));
    },
    20_000,
  );

  it.live("starts no agent for a refused assistant call", () => {
    const claude = new FakeAgent("claude", reply("session-1", "Hello"));
    return run((host) =>
      Effect.gen(function* () {
        const jane = yield* pairDevice(host, "Jane's MacBook Air");
        const { client } = yield* connected(jane.cookie);
        expect(yield* refusal(client["threads.create"](prompt))).toBe("permission");
        expect(yield* refusal(client["triage.run"]({ provider: "claude" }))).toBe("permission");
        expect(yield* refusal(client["replyLater.draftAll"]({ provider: "claude" }))).toBe(
          "permission",
        );
        expect(yield* refusal(client["usage.refresh"]())).toBe("permission");
        expect(yield* refusal(Stream.runHead(client["agent.events"]()))).toBe("permission");
        yield* Effect.sleep("50 millis");
        expect(claude.turns).toEqual([]);
        expect(yield* host["threads.list"]()).toEqual([]);
      }),
    ).pipe(Effect.provide(pairingApp({ agents: [claude.adapter] })));
  });

  it.live("sends assistant notifications only to devices with the assistant", () => {
    const claude = new FakeAgent("claude", reply("session-1", "Hello"));
    return run((host) =>
      Effect.gen(function* () {
        const jane = yield* pairDevice(host, "Jane's MacBook Air");
        const john = yield* pairDevice(host, "John's Mac mini", { assistant: true });
        const listen = (cookie: string) =>
          Effect.gen(function* () {
            const { client } = yield* connected(cookie);
            const received = yield* Queue.unbounded<AppNotification>();
            yield* client["notifications.events"]().pipe(
              Stream.runForEach((notification) => Queue.offer(received, notification)),
              Effect.forkScoped,
            );
            return received;
          });
        const janeReceived = yield* listen(jane.cookie);
        const johnReceived = yield* listen(john.cookie);
        yield* Effect.sleep("100 millis");
        yield* host["threads.create"]({ ...prompt, mode: "approval-required" });
        const attention = yield* Queue.take(johnReceived).pipe(Effect.timeout("5 seconds"));
        expect(attention._tag).toBe("ThreadAttention");
        yield* Effect.sleep("100 millis");
        expect(yield* Queue.size(janeReceived)).toBe(0);
      }),
    ).pipe(Effect.provide(pairingApp({ agents: [claude.adapter] })));
  });

  it.live(
    "sends a withdrawn alert to a device without the assistant",
    () => {
      const fake = new FakeMailServer();
      fake.deliver("INBOX", "Already there", { from: jane });
      return run((host) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const arrivals = yield* MailArrivals;
          yield* host["accounts.addImap"](input);
          yield* eventually(
            host["accounts.list"]().pipe(
              Effect.map((accounts) =>
                accounts.length === 1 &&
                accounts[0]!.syncStatus._tag === "idle" &&
                accounts[0]!.syncStatus.lastSyncedAt !== null
                  ? true
                  : undefined,
              ),
            ),
          );
          const paired = yield* pairDevice(host, "Jane's MacBook Air");
          const { client } = yield* connected(paired.cookie);
          const received = yield* Queue.unbounded<AppNotification>();
          yield* client["notifications.events"]().pipe(
            Stream.runForEach((notification) => Queue.offer(received, notification)),
            Effect.forkScoped,
          );
          yield* Effect.sleep("100 millis");
          fake.deliver("INBOX", "Lunch on Friday?", { from: jane, date: new Date() });
          fake.signal();
          const announced = yield* Queue.take(received).pipe(Effect.timeout("5 seconds"));
          if (announced._tag !== "NewMail") return yield* Effect.die(announced._tag);
          const messageId = announced.messages[0]!.messageId;
          const [arrival] = yield* arrivals.list();
          yield* sql`UPDATE mail_arrivals SET job_id = 'job-rule' WHERE id = ${arrival!.id}`;
          yield* arrivals.markMovedByJob("job-rule", [
            {
              id: messageId,
              mailboxId: arrival!.mailboxId,
              messageIdHeader: arrival!.messageIdHeader,
            },
          ]);
          expect(yield* Queue.take(received).pipe(Effect.timeout("5 seconds"))).toEqual({
            _tag: "AlertWithdrawn",
            messageIds: [messageId],
          });
        }),
      ).pipe(Effect.provide(pairingApp({ fake })));
    },
    20_000,
  );

  it.live("refuses a local call and changes nothing", () =>
    run((host) =>
      Effect.gen(function* () {
        const jane = yield* pairDevice(host, "Jane's MacBook Air");
        const john = yield* pairDevice(host, "John's Mac mini");
        const { client, connected: open } = yield* connectDevice(KingletRpcs, {
          cookie: jane.cookie,
        });
        yield* Deferred.await(open).pipe(Effect.timeout("2 seconds"));
        const settings = yield* host["settings.get"]();
        const attempts: ReadonlyArray<Effect.Effect<unknown, unknown>> = [
          client["environment.rename"]({ name: "Office Mac" }),
          client["settings.update"]({ patch: { screener: { enabled: false } } }),
          client["devices.revoke"]({ deviceId: john.device.id }),
          client["devices.setPermissions"]({ deviceId: jane.device.id, assistant: true }),
          client["remoteAccess.turnOff"](),
          client["agentAccess.create"]({ name: "Laptop agent", level: "read" }),
          client["server.getInfo"](),
        ];
        for (const attempt of attempts) {
          const exit = yield* Effect.exit(attempt.pipe(Effect.timeout("2 seconds")));
          expect(Exit.isFailure(exit)).toBe(true);
        }
        expect((yield* host["environment.get"]()).description.name).toBe("Jane's Mac mini");
        expect(yield* host["settings.get"]()).toEqual(settings);
        expect((yield* host["devices.list"]()).map((device) => device.permissions)).toEqual([
          ["mail"],
          ["mail"],
        ]);
        expect((yield* host["agentAccess.list"]()).tokens).toEqual([]);
        expect((yield* host["remoteAccess.get"]()).setting?.enabled).toBe(true);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.live("lets no call succeed after a revoke that races opening sockets", () =>
    run((host) =>
      Effect.gen(function* () {
        const jane = yield* pairDevice(host, "Jane's MacBook Air");
        const devices = yield* Devices;
        const range = (length: number) => Array.from({ length }, (_, index) => index);
        const open = yield* Effect.forEach(range(4), () => connected(jane.cookie));
        const [opening] = yield* Effect.all(
          [
            Effect.forEach(range(8), () => connectDevice(DeviceRpcs, { cookie: jane.cookie }), {
              concurrency: "unbounded",
            }),
            host["devices.revoke"]({ deviceId: jane.device.id }),
          ],
          { concurrency: "unbounded" },
        );
        for (const { client } of [...open, ...opening]) {
          const exit = yield* Effect.exit(
            client["environment.get"]().pipe(Effect.timeout("1 second")),
          );
          expect(Exit.isFailure(exit)).toBe(true);
        }
        expect(yield* devices.openSockets(jane.device.id)).toBe(0);
        expect((yield* remoteGet("/ws", { ...upgrade, cookie: jane.cookie })).status).toBe(401);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.live("closes only the revoked device's socket within one second", () =>
    run((host) =>
      Effect.gen(function* () {
        const jane = yield* pairDevice(host, "Jane's MacBook Air");
        const john = yield* pairDevice(host, "John's Mac mini");
        const janeSocket = yield* connected(jane.cookie);
        const johnSocket = yield* connected(john.cookie);
        yield* host["devices.revoke"]({ deviceId: jane.device.id });
        expect(yield* closesWithin(janeSocket.disconnected, "1 second")).toBe(true);
        expect(yield* isOpen(johnSocket.disconnected)).toBe(true);
        expect((yield* johnSocket.client["environment.get"]()).description.name).toBe(
          "Jane's Mac mini",
        );
        const after = yield* Effect.exit(
          janeSocket.client["environment.get"]().pipe(Effect.timeout("1 second")),
        );
        expect(Exit.isFailure(after)).toBe(true);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.live("closes the socket of a device that signs out", () =>
    run((host) =>
      Effect.gen(function* () {
        const jane = yield* pairDevice(host, "Jane's MacBook Air");
        const john = yield* pairDevice(host, "John's Mac mini");
        const janeSocket = yield* connected(jane.cookie);
        const johnSocket = yield* connected(john.cookie);
        const signedOut = yield* remotePost("/api/device/sign-out", undefined, {
          cookie: jane.cookie,
        });
        expect(signedOut.status).toBe(204);
        expect(yield* closesWithin(janeSocket.disconnected, "1 second")).toBe(true);
        expect(yield* isOpen(johnSocket.disconnected)).toBe(true);
        expect((yield* host["devices.list"]()).map((device) => device.name)).toEqual([
          "John's Mac mini",
        ]);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.live("refuses a socket upgrade with the previous secret once the renewal window passed", () =>
    run((host) =>
      Effect.gen(function* () {
        const jane = yield* pairDevice(host, "Jane's MacBook Air");
        const sql = yield* SqlClient.SqlClient;
        const issued = new Date((yield* Clock.currentTimeMillis) - 31 * 86_400_000).toISOString();
        yield* sql`UPDATE devices SET session_issued_at = ${issued}`;
        const renewed = yield* remotePost("/api/device/renew", undefined, { cookie: jane.cookie });
        const fresh = cookieValue(renewed, DEVICE_COOKIE) ?? "";
        expect(fresh).not.toBe(jane.secret);
        expect((yield* remoteGet("/ws", { ...upgrade, cookie: jane.cookie })).status).toBe(101);
        yield* Effect.sleep("400 millis");
        const refused = yield* remoteGet("/ws", { ...upgrade, cookie: jane.cookie });
        expect(refused.status).toBe(401);
        expect(JSON.parse(refused.body)).toEqual({ reason: "replaced" });
        const current = `${DEVICE_COOKIE}=${fresh}`;
        expect((yield* remoteGet("/ws", { ...upgrade, cookie: current })).status).toBe(101);
        const { client } = yield* connected(current);
        expect((yield* client["environment.get"]()).description.name).toBe("Jane's Mac mini");
      }),
    ).pipe(Effect.provide(pairingApp({ previousSecretGrace: "250 millis" }))),
  );

  it.live("reconnects a device with its new permissions", () =>
    run((host) =>
      Effect.gen(function* () {
        const jane = yield* pairDevice(host, "Jane's MacBook Air");
        const john = yield* pairDevice(host, "John's Mac mini");
        const janeSocket = yield* connected(jane.cookie);
        const johnSocket = yield* connected(john.cookie);
        expect(yield* refusal(janeSocket.client["threads.list"]())).toBe("permission");
        yield* host["devices.setPermissions"]({ deviceId: jane.device.id, assistant: true });
        expect(yield* closesWithin(janeSocket.disconnected, "1 second")).toBe(true);
        expect(yield* isOpen(johnSocket.disconnected)).toBe(true);
        const threads = yield* eventually(
          janeSocket.client["threads.list"]().pipe(
            Effect.option,
            Effect.map((result) => (result._tag === "Some" ? result.value : undefined)),
          ),
        );
        expect(threads).toEqual([]);
        yield* host["devices.setPermissions"]({ deviceId: jane.device.id, assistant: false });
        const again = yield* connected(jane.cookie);
        expect(yield* refusal(again.client["threads.list"]())).toBe("permission");
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.live("refuses every call from a device whose stored permissions cannot be read", () =>
    run((host) =>
      Effect.gen(function* () {
        const jane = yield* pairDevice(host, "Jane's MacBook Air");
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE devices SET permissions = 'not json' WHERE id = ${jane.device.id}`;
        yield* pairDevice(host, "John's Mac mini");
        const { client } = yield* connected(jane.cookie);
        expect(yield* refusal(client["accounts.list"]())).toBe("permission");
        expect(yield* refusal(client["threads.list"]())).toBe("permission");
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.live("closes every device socket when remote access is turned off and keeps the devices", () =>
    run((host) =>
      Effect.gen(function* () {
        const jane = yield* pairDevice(host, "Jane's MacBook Air");
        const john = yield* pairDevice(host, "John's Mac mini");
        const janeSocket = yield* connected(jane.cookie);
        const johnSocket = yield* connected(john.cookie);
        const remote = yield* RemoteAccess;
        yield* remote.turnOff;
        expect(yield* closesWithin(janeSocket.disconnected, "1 second")).toBe(true);
        expect(yield* closesWithin(johnSocket.disconnected, "1 second")).toBe(true);
        expect((yield* remoteGet("/ws", { ...upgrade, cookie: jane.cookie })).status).toBe(503);
        expect((yield* host["devices.list"]()).length).toBe(2);
      }),
    ).pipe(Effect.provide(pairingApp())),
  );

  it.live("lets a mail-only device save, list and send drafts under its own name", () => {
    const fake = new FakeMailServer();
    return run((host) =>
      Effect.gen(function* () {
        const accountId = yield* addAccount(host);
        const phone = yield* pairDevice(host, "Jane's iPhone");
        const { client } = yield* connected(phone.cookie);
        const id = newDraftId();
        const typed = content(accountId, { subject: "Re: Lunch on Friday?" });
        const saved = yield* client["drafts.save"]({ id, baseVersion: 0, content: typed });
        expect(saved).toMatchObject({ id, version: 1, copy: null });
        const [listed] = yield* host["drafts.list"]();
        expect(listed).toMatchObject({ id, updatedOn: "Jane's iPhone", preview: "Friday works" });
        expect(yield* client["drafts.list"]()).toEqual(yield* host["drafts.list"]());
        expect(yield* draftRow(id)).toMatchObject({ updated_by: phone.device.id });
        const sent = yield* client["drafts.send"]({ id, baseVersion: 1, content: typed });
        expect(sent.id).toBe(id);
        expect(fake.sent).toHaveLength(1);
        expect(yield* host["drafts.get"]({ id })).toBeNull();
        expect(yield* draftRow(id)).toMatchObject({ state: "sent", updated_on: "Jane's iPhone" });
      }),
    ).pipe(Effect.provide(pairingApp({ fake })));
  });
});
