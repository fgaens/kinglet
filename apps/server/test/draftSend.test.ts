import { it } from "@effect/vitest";
import { DraftSendError, type DraftId } from "@kinglet/contracts";
import { Deferred, Effect, Fiber, Redacted } from "effect";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect } from "vitest";
import type { ConnectTarget } from "../src/mail/MailProvider.ts";
import { MailProviderError } from "../src/mail/MailProvider.ts";
import { classifySmtpError, sendSmtp } from "../src/mail/smtp/SmtpSender.ts";
import { addAccount, content, draftRow, newDraftId } from "./support/drafts.ts";
import { FakeMailServer, rawMessage } from "./support/FakeMailServer.ts";
import { eventually, makeClient, withApp, type Client } from "./support/mailClient.ts";
import { makeTempHome, makeTestApp } from "./support/testApp.ts";

const messageIdOf = (raw: string) => /^Message-ID:\s*(.*)$/im.exec(raw)?.[1]?.trim();

const gateSmtp = (fake: FakeMailServer) =>
  Effect.gen(function* () {
    const reached = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    fake.beforeSend = Deferred.succeed(reached, undefined).pipe(
      Effect.andThen(Deferred.await(release)),
    );
    return {
      reached: Deferred.await(reached).pipe(Effect.timeout("5 seconds"), Effect.orDie),
      release: Deferred.succeed(release, undefined),
    };
  });

const sendError = <A, R>(effect: Effect.Effect<A, unknown, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => (error instanceof DraftSendError ? error : null)),
  );

const isEnded = (client: Client, id: DraftId) =>
  eventually(
    client["drafts.get"]({ id }).pipe(Effect.map((draft) => (draft === null ? true : undefined))),
  );

describe("sending a draft", () => {
  it.live("returns the first result to a retry with the same content and sends once", () => {
    const fake = new FakeMailServer();
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const accountId = yield* addAccount(client);
        const id = newDraftId();
        const typed = content(accountId, { cc: "carol@example.com" });
        const first = yield* client["drafts.send"]({ id, baseVersion: 0, content: typed });
        const again = yield* client["drafts.send"]({ id, baseVersion: 0, content: typed });
        expect(again).toEqual(first);
        expect(first.id).toBe(id);
        expect(fake.sent).toHaveLength(1);
        expect(messageIdOf(fake.sent[0]!.raw)).toBe(first.result.messageIdHeader);
        expect(fake.sent[0]!.envelope.to).toEqual(["bob@example.com", "carol@example.com"]);
        expect(yield* client["drafts.get"]({ id })).toBeNull();
        expect(yield* client["drafts.list"]()).toEqual([]);
        expect(yield* draftRow(id)).toMatchObject({ state: "sent", body: "", to_text: "" });
      }),
    );
  });

  it.live("fixes the Message-ID before SMTP and joins a retry to the running send", () => {
    const fake = new FakeMailServer();
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const gate = yield* gateSmtp(fake);
        const accountId = yield* addAccount(client);
        const id = newDraftId();
        const typed = content(accountId);
        const first = yield* client["drafts.send"]({ id, baseVersion: 0, content: typed }).pipe(
          Effect.forkChild,
        );
        yield* gate.reached;
        const row = yield* draftRow(id);
        expect(row).toMatchObject({ state: "sending", send_stage: "submitted" });
        expect(row?.send_message_id_header).toMatch(/^<[0-9a-f-]+@example\.com>$/);
        const retry = yield* client["drafts.send"]({ id, baseVersion: 1, content: typed }).pipe(
          Effect.forkChild,
        );
        yield* Effect.sleep("50 millis");
        expect(retry.pollUnsafe()).toBeUndefined();
        yield* gate.release;
        const results = [yield* Fiber.join(first), yield* Fiber.join(retry)];
        expect(results[1]).toEqual(results[0]);
        expect(results[0]?.result.messageIdHeader).toBe(row?.send_message_id_header);
        expect(fake.sent).toHaveLength(1);
        expect(messageIdOf(fake.sent[0]!.raw)).toBe(row?.send_message_id_header);
      }),
    );
  });

  it.live("finishes the send when the client disconnects", () => {
    const fake = new FakeMailServer();
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const gate = yield* gateSmtp(fake);
        const accountId = yield* addAccount(client);
        const id = newDraftId();
        yield* Effect.scoped(
          Effect.gen(function* () {
            const phone = yield* makeClient;
            yield* phone["drafts.send"]({ id, baseVersion: 0, content: content(accountId) }).pipe(
              Effect.forkScoped,
            );
            yield* gate.reached;
          }),
        );
        yield* gate.release;
        yield* isEnded(client, id);
        expect(fake.sent).toHaveLength(1);
        expect(fake.folders.get("Sent")?.messages).toHaveLength(1);
      }),
    );
  });

  it.live("sends one message when two devices send the same text at once", () => {
    const fake = new FakeMailServer();
    return withApp(fake, (mac) =>
      Effect.gen(function* () {
        const iphone = yield* makeClient;
        const gate = yield* gateSmtp(fake);
        const accountId = yield* addAccount(mac);
        const id = newDraftId();
        const typed = content(accountId);
        yield* mac["drafts.save"]({ id, baseVersion: 0, content: typed });
        const sends = yield* Effect.all(
          [mac, iphone].map((client) =>
            client["drafts.send"]({ id, baseVersion: 1, content: typed }).pipe(Effect.forkChild),
          ),
        );
        yield* gate.reached;
        yield* Effect.sleep("50 millis");
        yield* gate.release;
        const results = yield* Effect.forEach(sends, Fiber.join);
        expect(results[1]).toEqual(results[0]);
        expect(fake.sent).toHaveLength(1);
      }),
    );
  });

  it.live("sends a copy when a second device sends different text meanwhile", () => {
    const fake = new FakeMailServer();
    return withApp(fake, (mac) =>
      Effect.gen(function* () {
        const iphone = yield* makeClient;
        const gate = yield* gateSmtp(fake);
        const accountId = yield* addAccount(mac);
        const id = newDraftId();
        const typed = content(accountId);
        yield* mac["drafts.save"]({ id, baseVersion: 0, content: typed });
        const fromMac = yield* mac["drafts.send"]({
          id,
          baseVersion: 1,
          content: { ...typed, text: "Friday works, from the Mac" },
        }).pipe(Effect.forkChild);
        yield* gate.reached;
        const fromPhone = yield* iphone["drafts.send"]({
          id,
          baseVersion: 1,
          content: { ...typed, text: "Friday works, from the iPhone" },
        }).pipe(Effect.forkChild);
        yield* gate.release;
        const [macResult, phoneResult] = [yield* Fiber.join(fromMac), yield* Fiber.join(fromPhone)];
        expect(macResult.id).toBe(id);
        expect(phoneResult.id).not.toBe(id);
        expect(fake.sent).toHaveLength(2);
        expect(fake.sent.map((sent) => sent.raw.includes("from the iPhone"))).toContain(true);
        expect(yield* draftRow(phoneResult.id)).toMatchObject({
          state: "sent",
          copy_of: id,
          copy_reason: "sent",
        });
        expect(yield* mac["drafts.list"]()).toEqual([]);
      }),
    );
  });

  it.live("sends a copy once when the send after a send elsewhere is repeated", () => {
    const fake = new FakeMailServer();
    return withApp(fake, (mac) =>
      Effect.gen(function* () {
        const iphone = yield* makeClient;
        const accountId = yield* addAccount(mac);
        const typed = content(accountId);
        const later = { ...typed, text: "Friday works, from the Mac" };
        const sentElsewhere = newDraftId();
        yield* mac["drafts.save"]({ id: sentElsewhere, baseVersion: 0, content: typed });
        yield* iphone["drafts.send"]({ id: sentElsewhere, baseVersion: 1, content: typed });
        const first = yield* mac["drafts.send"]({
          id: sentElsewhere,
          baseVersion: 1,
          content: later,
        });
        const again = yield* mac["drafts.send"]({
          id: sentElsewhere,
          baseVersion: 1,
          content: later,
        });
        expect(first.id).not.toBe(sentElsewhere);
        expect(again).toEqual(first);
        expect(fake.sent).toHaveLength(2);

        const discarded = newDraftId();
        yield* mac["drafts.save"]({ id: discarded, baseVersion: 0, content: typed });
        yield* iphone["drafts.discard"]({ id: discarded });
        const afterDelete = yield* mac["drafts.send"]({
          id: discarded,
          baseVersion: 1,
          content: later,
        });
        expect(
          yield* mac["drafts.send"]({ id: discarded, baseVersion: 1, content: later }),
        ).toEqual(afterDelete);
        expect(fake.sent).toHaveLength(3);

        const stale = newDraftId();
        yield* mac["drafts.save"]({ id: stale, baseVersion: 0, content: typed });
        yield* iphone["drafts.save"]({
          id: stale,
          baseVersion: 1,
          content: { ...typed, text: "From the iPhone" },
        });
        const fromStale = yield* mac["drafts.send"]({ id: stale, baseVersion: 1, content: later });
        expect(yield* mac["drafts.send"]({ id: stale, baseVersion: 1, content: later })).toEqual(
          fromStale,
        );
        expect(fake.sent).toHaveLength(4);
        expect((yield* mac["drafts.get"]({ id: stale }))?.text).toBe("From the iPhone");
      }),
    );
  });

  it.live("claims an open copy instead of making another one", () => {
    const fake = new FakeMailServer();
    return withApp(fake, (mac) =>
      Effect.gen(function* () {
        const iphone = yield* makeClient;
        const accountId = yield* addAccount(mac);
        const typed = content(accountId);
        const later = { ...typed, text: "Friday works, from the Mac" };
        const id = newDraftId();
        yield* mac["drafts.save"]({ id, baseVersion: 0, content: typed });
        yield* iphone["drafts.send"]({ id, baseVersion: 1, content: typed });
        const copy = yield* mac["drafts.save"]({ id, baseVersion: 1, content: later });
        const sent = yield* mac["drafts.send"]({ id, baseVersion: 1, content: later });
        expect(sent.id).toBe(copy.id);
        expect(fake.sent).toHaveLength(2);
        expect(yield* mac["drafts.list"]()).toEqual([]);
      }),
    );
  });

  it.live("keeps the draft open with the error when the login is refused", () => {
    const fake = new FakeMailServer();
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const accountId = yield* addAccount(client);
        const id = newDraftId();
        const typed = content(accountId);
        yield* client["drafts.save"]({ id, baseVersion: 0, content: typed });
        fake.smtpError = new MailProviderError({
          reason: "auth",
          message: "The outgoing mail server rejected the username or password",
        });
        const edited = { ...typed, text: "Friday works, see you then" };
        const error = yield* sendError(
          client["drafts.send"]({ id, baseVersion: 1, content: edited }),
        );
        expect(error).toMatchObject({
          reason: "auth",
          message: "The outgoing mail server rejected the username or password",
          saved: { id, version: 2, copy: null },
        });
        expect(yield* client["drafts.get"]({ id })).toMatchObject({
          version: 2,
          text: "Friday works, see you then",
          sendUncertain: false,
        });
        expect((yield* client["drafts.list"]()).map((draft) => draft.id)).toEqual([id]);
        expect(yield* draftRow(id)).toMatchObject({ state: "open", send_stage: null });
        fake.smtpError = null;
        yield* client["drafts.send"]({ id, baseVersion: 2, content: edited });
        expect(fake.sent).toHaveLength(1);
      }),
    );
  });

  it.live("saves before refusing an invalid address", () => {
    const fake = new FakeMailServer();
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const accountId = yield* addAccount(client);
        const id = newDraftId();
        const typed = content(accountId, { to: "bob@example.com, carol@" });
        const error = yield* sendError(
          client["drafts.send"]({ id, baseVersion: 0, content: typed }),
        );
        expect(error).toMatchObject({
          reason: "invalidAddress",
          invalid: ["carol@"],
          saved: { id, version: 1 },
        });
        const empty = yield* sendError(
          client["drafts.send"]({ id, baseVersion: 1, content: { ...typed, to: "" } }),
        );
        expect(empty).toMatchObject({ reason: "noRecipients", saved: { id, version: 2 } });
        expect((yield* client["drafts.get"]({ id }))?.to).toBe("");
        expect(fake.sent).toHaveLength(0);
      }),
    );
  });

  it.live("ends the draft when a failure after DATA finds the message in Sent", () => {
    const fake = new FakeMailServer();
    fake.afterAccept = (raw) =>
      Effect.suspend(() => {
        fake.fileCopy("Sent", raw);
        return Effect.fail(
          new MailProviderError({
            reason: "unreachable",
            message: "The connection closed",
            afterData: true,
          }),
        );
      });
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const accountId = yield* addAccount(client);
        const id = newDraftId();
        const result = yield* client["drafts.send"]({
          id,
          baseVersion: 0,
          content: content(accountId),
        });
        expect(result.result.messageIdHeader).toBe(messageIdOf(fake.sent[0]!.raw));
        expect(fake.messageIdLookups).toEqual([
          { path: "Sent", messageIdHeader: result.result.messageIdHeader },
        ]);
        expect(yield* client["drafts.get"]({ id })).toBeNull();
      }),
    );
  });

  it.live("keeps the draft as uncertain when a failure after DATA is not in Sent", () => {
    const fake = new FakeMailServer();
    fake.afterAccept = () =>
      Effect.fail(
        new MailProviderError({
          reason: "unreachable",
          message: "The connection closed",
          afterData: true,
        }),
      );
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const accountId = yield* addAccount(client);
        const id = newDraftId();
        const error = yield* sendError(
          client["drafts.send"]({ id, baseVersion: 0, content: content(accountId) }),
        );
        expect(error).toMatchObject({
          reason: "uncertain",
          message: "The connection closed. Check Sent before sending it again.",
          saved: { id, version: 1 },
        });
        expect(yield* client["drafts.get"]({ id })).toMatchObject({ sendUncertain: true });
        const [listed] = yield* client["drafts.list"]();
        expect(listed).toMatchObject({ id, sendUncertain: true });
        fake.afterAccept = () => Effect.void;
        yield* client["drafts.send"]({ id, baseVersion: 1, content: content(accountId) });
        expect(yield* draftRow(id)).toMatchObject({ state: "sent", send_uncertain: 0 });
      }),
    );
  });
});

describe("sends that stopped with the host", () => {
  it.live("resolves every sending draft before the host answers", () => {
    const home = makeTempHome();
    const fake = new FakeMailServer();
    const [prepared, found, missing] = [newDraftId(), newDraftId(), newDraftId()];
    return Effect.gen(function* () {
      yield* Effect.gen(function* () {
        const client = yield* makeClient;
        const accountId = yield* addAccount(client);
        for (const id of [prepared, found, missing]) {
          yield* client["drafts.save"]({ id, baseVersion: 0, content: content(accountId) });
        }
      }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake, home })));
      const db = new DatabaseSync(NodePath.join(home, "userdata", "kinglet.sqlite"));
      try {
        const stop = db.prepare(
          "UPDATE drafts SET state = 'sending', send_stage = ?, send_message_id_header = ? WHERE id = ?",
        );
        stop.run("prepared", "<prepared@example.com>", prepared);
        stop.run("submitted", "<found@example.com>", found);
        stop.run("submitted", "<missing@example.com>", missing);
      } finally {
        db.close();
      }
      fake.fileCopy("Sent", rawMessage("found", "Friday works"));
      yield* Effect.gen(function* () {
        const client = yield* makeClient;
        expect(yield* client["drafts.get"]({ id: prepared })).toMatchObject({
          sendUncertain: false,
        });
        expect(yield* client["drafts.get"]({ id: found })).toBeNull();
        expect(yield* client["drafts.get"]({ id: missing })).toMatchObject({
          sendUncertain: true,
        });
        expect(yield* draftRow(found)).toMatchObject({ state: "sent", body: "" });
        expect(fake.messageIdLookups.map((lookup) => lookup.messageIdHeader).toSorted()).toEqual([
          "<found@example.com>",
          "<missing@example.com>",
        ]);
        expect(fake.sent).toHaveLength(0);
      }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake, home })));
    });
  });
});

type SmtpMode = "accept" | "dropAfterData" | "refuseRecipient";

const smtpServer = (mode: SmtpMode, pipelining: boolean) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<NodeNet.Server>((resolve) => {
          const server = NodeNet.createServer((socket) => {
            let buffer = "";
            let data = false;
            const answer = (line: string) => {
              const verb = (line.split(/[ :]/)[0] ?? "").toUpperCase();
              if (verb === "EHLO") {
                socket.write(
                  pipelining
                    ? "250-smtp.example.com\r\n250 PIPELINING\r\n"
                    : "250 smtp.example.com\r\n",
                );
              } else if (verb === "RCPT" && mode === "refuseRecipient") {
                socket.write("550 5.1.1 No such user\r\n");
              } else if (verb === "DATA" && mode === "refuseRecipient") {
                socket.write("554 5.5.1 No valid recipients\r\n");
              } else if (verb === "DATA") {
                data = true;
                socket.write("354 Go ahead\r\n");
              } else if (verb === "QUIT") {
                socket.end("221 Bye\r\n");
              } else {
                socket.write("250 OK\r\n");
              }
            };
            const consume = () => {
              for (;;) {
                if (data) {
                  const end = buffer.indexOf("\r\n.\r\n");
                  if (end === -1) return;
                  buffer = buffer.slice(end + 5);
                  data = false;
                  if (mode === "dropAfterData") {
                    socket.destroy();
                    return;
                  }
                  socket.write("250 2.0.0 Queued\r\n");
                  continue;
                }
                const end = buffer.indexOf("\r\n");
                if (end === -1) return;
                const line = buffer.slice(0, end);
                buffer = buffer.slice(end + 2);
                answer(line);
              }
            };
            socket.on("data", (chunk) => {
              buffer += chunk.toString("utf8");
              consume();
            });
            socket.on("error", () => undefined);
            socket.write("220 smtp.example.com ESMTP\r\n");
          });
          server.listen(0, "127.0.0.1", () => resolve(server));
        }),
    ),
    (server) => Effect.promise(() => new Promise<void>((resolve) => server.close(() => resolve()))),
  );

const smtpTarget = (server: NodeNet.Server): ConnectTarget => {
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return {
    config: {
      imap: { host: "127.0.0.1", port: 1, security: "none" },
      smtp: { host: "127.0.0.1", port, security: "none" },
      username: "jane",
    },
    credentials: { _tag: "password", password: Redacted.make("secret") },
  };
};

const sendTo = (mode: SmtpMode, pipelining = false) =>
  Effect.gen(function* () {
    const server = yield* smtpServer(mode, pipelining);
    const raw = new TextEncoder().encode(rawMessage("Lunch on Friday?", "Friday works"));
    return yield* sendSmtp(
      smtpTarget(server),
      { from: "jane@example.com", to: ["bob@example.com"] },
      raw,
    ).pipe(Effect.flip);
  }).pipe(Effect.scoped);

describe("SmtpSender", () => {
  it.live("reports a connection lost after DATA as after DATA", () =>
    Effect.gen(function* () {
      const error = yield* sendTo("dropAfterData");
      expect(error.afterData).toBe(true);
    }),
  );

  it.live("reports refused recipients as before DATA, also when pipelined", () =>
    Effect.gen(function* () {
      for (const pipelining of [false, true]) {
        const error = yield* sendTo("refuseRecipient", pipelining);
        expect(error.afterData).toBeUndefined();
      }
    }),
  );

  it.live("accepts a message the server queued", () =>
    Effect.gen(function* () {
      const server = yield* smtpServer("accept", false);
      const receipt = yield* sendSmtp(
        smtpTarget(server),
        { from: "jane@example.com", to: ["bob@example.com"] },
        new TextEncoder().encode(rawMessage("Lunch on Friday?", "Friday works")),
      );
      expect(receipt.rejected).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it("keeps login and envelope errors before DATA even after DATA was sent", () => {
    expect(classifySmtpError({ code: "EAUTH" }, true).afterData).toBeUndefined();
    expect(
      classifySmtpError({ code: "EENVELOPE", rejected: ["x@example.com"] }, true).afterData,
    ).toBeUndefined();
    expect(classifySmtpError({ code: "ECONNRESET" }, true).afterData).toBe(true);
    expect(classifySmtpError({ code: "ECONNRESET" }, false).afterData).toBeUndefined();
  });
});
