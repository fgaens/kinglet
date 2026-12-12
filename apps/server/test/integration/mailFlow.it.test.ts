import { KingletRpcs, type MessageListScope } from "@kinglet/contracts";
import { Effect, Layer, ManagedRuntime, Schedule } from "effect";
import { RpcTest } from "effect/rpc";
import { ImapFlow } from "imapflow";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rawMessage } from "../support/FakeMailServer.ts";
import { makeTestApp } from "../support/testApp.ts";
import { integrationEnabled, startGreenMail, type GreenMail } from "./greenmail.ts";

describe.skipIf(!integrationEnabled)("mail flow against GreenMail", () => {
  let server: GreenMail;
  let runtime: ManagedRuntime.ManagedRuntime<never, never>;

  beforeAll(async () => {
    server = await startGreenMail(["bob:secret@example.com"]);
    runtime = ManagedRuntime.make(Layer.empty);
  }, 60_000);

  afterAll(async () => {
    await runtime?.dispose();
    server?.stop();
  });

  const append = async (subject: string) => {
    const client = new ImapFlow({
      host: "127.0.0.1",
      port: server.imapPort,
      secure: false,
      doSTARTTLS: false,
      auth: { user: "bob", pass: "secret" },
      logger: false,
    });
    await client.connect();
    await client.append("INBOX", rawMessage(subject, `Body of ${subject}`));
    await client.logout();
  };

  const eventually = <A>(check: Effect.Effect<A | undefined>) =>
    check.pipe(
      Effect.flatMap((value) =>
        value === undefined ? Effect.fail("pending" as const) : Effect.succeed(value),
      ),
      Effect.retry(Schedule.spaced("50 millis")),
      Effect.timeout("20 seconds"),
      Effect.orDie,
    );

  it("adds an account, reads mail, and receives new mail over IDLE", async () => {
    await append("Welcome");
    const program = Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(KingletRpcs);
      yield* client["accounts.addImap"]({
        preset: "custom",
        email: "bob@example.com",
        displayName: "Bob",
        username: "bob",
        password: "secret",
        imap: { host: "127.0.0.1", port: server.imapPort, security: "none" },
        smtp: { host: "127.0.0.1", port: server.smtpPort, security: "none" },
      });
      const inbox = yield* eventually(
        client["mailboxes.list"]().pipe(
          Effect.map((list) => list.find((mailbox) => mailbox.role === "inbox")),
        ),
      );
      const scope: MessageListScope = { _tag: "mailbox", mailboxId: inbox.id };
      const first = yield* eventually(
        client["messages.list"]({ scope, limit: 20 }).pipe(
          Effect.map((result) =>
            result.messages[0]?.snippet === "Body of Welcome" ? result.messages[0] : undefined,
          ),
        ),
      );
      const detail = yield* client["messages.get"]({ messageId: first.id });
      yield* Effect.promise(() => append("Fresh"));
      const fresh = yield* eventually(
        client["messages.list"]({ scope, limit: 20 }).pipe(
          Effect.map((result) => result.messages.find((message) => message.subject === "Fresh")),
        ),
      );
      return { detail, fresh };
    }).pipe(Effect.scoped, Effect.provide(makeTestApp({ realProviders: true })));
    const { detail, fresh } = await runtime.runPromise(program);
    expect(detail.text?.trim()).toBe("Body of Welcome");
    expect(detail.summary.flags.seen).toBe(true);
    expect(fresh.flags.seen).toBe(false);
  }, 60_000);
});
