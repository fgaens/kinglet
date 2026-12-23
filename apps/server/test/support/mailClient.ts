import { KingletRpcs, type AddImapAccountInput, type MessageListScope } from "@kinglet/contracts";
import { Effect, Option, Schedule } from "effect";
import { RpcTest } from "effect/rpc";
import { MailStore } from "../../src/mail/MailStore.ts";
import type { FakeMailServer } from "./FakeMailServer.ts";
import { makeTestApp } from "./testApp.ts";

export const input: AddImapAccountInput = {
  preset: "custom",
  email: "jane@example.com",
  displayName: "Jane",
  username: "",
  password: "secret",
  imap: { host: "imap.example.com", port: 993, security: "tls" },
  smtp: { host: "smtp.example.com", port: 465, security: "tls" },
};

export const makeClient = RpcTest.makeClient(KingletRpcs);
export type Client = Effect.Success<typeof makeClient>;

export const eventually = <A>(check: Effect.Effect<A | undefined>) =>
  check.pipe(
    Effect.flatMap((value) =>
      value === undefined ? Effect.fail("pending" as const) : Effect.succeed(value),
    ),
    Effect.retry(Schedule.spaced("10 millis")),
    Effect.timeout("5 seconds"),
    Effect.orDie,
  );

export const inboxScope = (client: Client) =>
  eventually(
    client["mailboxes.list"]().pipe(
      Effect.map((mailboxes) => mailboxes.find((mailbox) => mailbox.role === "inbox")),
    ),
  ).pipe(Effect.map((inbox): MessageListScope => ({ _tag: "mailbox", mailboxId: inbox.id })));

const PARKED_UID = 1_000_000;

export const withFreshTriageStart = <A, E, R>(switchOn: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const store = yield* MailStore;
    const accounts = yield* store.listAccounts;
    const automationUids = Effect.forEach(accounts, (account) =>
      store
        .findMailboxByRole(account.id, "inbox")
        .pipe(Effect.map((inbox) => Option.getOrUndefined(inbox)?.automationUid ?? null)),
    );
    for (const account of accounts)
      yield* eventually(
        Effect.gen(function* () {
          const inbox = Option.getOrUndefined(yield* store.findMailboxByRole(account.id, "inbox"));
          if (inbox === undefined || inbox.automationUid === null) return undefined;
          const from = { uid: inbox.automationUid, uidValidity: inbox.uidValidity };
          return (yield* store.setAutomationUid(inbox.id, PARKED_UID, from)) ? true : undefined;
        }),
      );
    const result = yield* switchOn;
    yield* eventually(
      automationUids.pipe(
        Effect.map((uids) =>
          uids.every((uid) => uid !== null && uid !== PARKED_UID) ? true : undefined,
        ),
      ),
    );
    return result;
  });

export const subjects = (client: Client, scope: MessageListScope) =>
  client["messages.list"]({ scope, limit: 50 }).pipe(
    Effect.map((result) => result.messages.map((message) => message.subject)),
  );

export const withApp = <A, E, R>(
  fake: FakeMailServer,
  body: (client: Client) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    return yield* body(client);
  }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake })));
