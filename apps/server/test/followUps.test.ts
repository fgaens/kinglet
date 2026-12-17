import { it } from "@effect/vitest";
import type { AccountId, FollowUpId, IsoDateTime, MessageId } from "@kinglet/contracts";
import { Effect, Option, type Scope } from "effect";
import { describe, expect } from "vitest";
import { MailFollowUps } from "../src/mail/MailFollowUps.ts";
import { MailStore } from "../src/mail/MailStore.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, inboxScope, input, makeClient, type Client } from "./support/mailClient.ts";
import { makeTestApp } from "./support/testApp.ts";

const bob = { name: "Bob", address: "bob@example.com" };
const day = 24 * 60 * 60 * 1000;

const draft = (accountId: AccountId, followUpDays?: number) => ({
  accountId,
  to: [bob],
  cc: [],
  bcc: [],
  subject: "Contract draft",
  text: "Could you check this?",
  replyToMessageId: null,
  ...(followUpDays === undefined ? {} : { followUpDays }),
});

const withAccount = <A, E>(
  fake: FakeMailServer,
  body: (
    client: Client,
    accountId: AccountId,
  ) => Effect.Effect<A, E, MailStore | MailFollowUps | Scope.Scope>,
) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    const account = yield* client["accounts.addImap"](input);
    yield* inboxScope(client);
    return yield* body(client, account.id);
  }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake })));

const privacy = { name: "", address: "privacy@example.com" };
const jane = { name: "Jane", address: "jane@example.com" };

const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60 * 1000);

const syncedMessage = (client: Client, accountId: AccountId, path: string, subject: string) =>
  Effect.gen(function* () {
    const store = yield* MailStore;
    const mailbox = yield* eventually(
      store
        .listMailboxes(accountId)
        .pipe(Effect.map((mailboxes) => mailboxes.find((entry) => entry.path === path))),
    );
    yield* client["mailboxes.open"]({ mailboxId: mailbox.id });
    yield* client["accounts.syncNow"]({ accountId });
    return yield* eventually(
      store
        .searchMessages({ mailboxId: mailbox.id, limit: 50 })
        .pipe(
          Effect.map(
            (messages) =>
              messages.find((message) => message.summary.subject === subject)?.summary.id,
          ),
        ),
    );
  });

const waiting = Effect.gen(function* () {
  const followUps = yield* MailFollowUps;
  return yield* followUps.list;
});

describe("follow-ups", () => {
  it.live("tracks a message sent with a reminder", () => {
    const fake = new FakeMailServer();
    return withAccount(fake, (client, accountId) =>
      Effect.gen(function* () {
        yield* client["mail.send"]({ draft: draft(accountId) });
        expect(yield* client["followUps.list"]()).toEqual([]);

        const before = Date.now();
        yield* client["mail.send"]({ draft: draft(accountId, 3) });
        const [followUp] = yield* client["followUps.list"]();
        expect(followUp).toMatchObject({
          accountId,
          subject: "Contract draft",
          to: [bob],
          due: false,
        });
        const gap = Date.parse(followUp!.remindAt) - Date.parse(followUp!.sentAt);
        expect(gap).toBe(3 * day);
        expect(Date.parse(followUp!.sentAt)).toBeGreaterThanOrEqual(before - 1000);
      }),
    );
  });

  it.live("stops tracking once a reply arrives in the inbox", () => {
    const fake = new FakeMailServer();
    return withAccount(fake, (client, accountId) =>
      Effect.gen(function* () {
        const sent = yield* client["mail.send"]({ draft: draft(accountId, 1) });
        yield* client["accounts.syncNow"]({ accountId });
        expect(yield* client["followUps.list"]()).toHaveLength(1);

        fake.deliver("INBOX", "Re: Contract draft", { inReplyTo: sent.messageIdHeader });
        fake.signal();
        yield* eventually(
          client["followUps.list"]().pipe(
            Effect.map((list) => (list.length === 0 ? true : undefined)),
          ),
        );
      }),
    );
  });

  it.live("keeps tracking when the only later message is the user's own", () => {
    const fake = new FakeMailServer();
    return withAccount(fake, (client, accountId) =>
      Effect.gen(function* () {
        const sent = yield* client["mail.send"]({ draft: draft(accountId, 1) });
        fake.deliver("INBOX", "Re: Contract draft", {
          inReplyTo: sent.messageIdHeader,
          from: { name: "Jane", address: "jane@example.com" },
        });
        fake.deliver("INBOX", "Marker");
        fake.signal();
        const scope = yield* inboxScope(client);
        yield* eventually(
          client["messages.list"]({ scope, limit: 10 }).pipe(
            Effect.map((result) =>
              result.messages.some((message) => message.subject === "Marker") ? true : undefined,
            ),
          ),
        );
        yield* Effect.sleep("300 millis");
        expect(yield* client["followUps.list"]()).toHaveLength(1);
      }),
    );
  });

  it.live("lists overdue follow-ups as due and lets the user dismiss them", () => {
    const fake = new FakeMailServer();
    return withAccount(fake, (client, accountId) =>
      Effect.gen(function* () {
        const store = yield* MailStore;
        const id = "f1" as FollowUpId;
        yield* store.insertFollowUp({
          id,
          accountId,
          messageIdHeader: "<old@example.com>",
          subject: "Invoice question",
          to: [bob],
          sentAt: new Date(Date.now() - 4 * day).toISOString() as IsoDateTime,
          remindAt: new Date(Date.now() - day).toISOString() as IsoDateTime,
        });
        const [followUp] = yield* client["followUps.list"]();
        expect(followUp?.due).toBe(true);

        yield* client["followUps.dismiss"]({ id });
        expect(yield* client["followUps.list"]()).toEqual([]);
        const error = yield* Effect.flip(client["followUps.dismiss"]({ id }));
        expect(error.reason).toBe("notFound");
      }),
    );
  });
});

describe("follow-ups added after sending", () => {
  it.live("counts only replies dated after an entry was added", () => {
    const fake = new FakeMailServer();
    return withAccount(fake, (_client, accountId) =>
      Effect.gen(function* () {
        const store = yield* MailStore;
        const inbox = yield* store.findMailboxByRole(accountId, "inbox");
        const inboxId = Option.getOrThrow(inbox).id;
        const addedAt = new Date(Date.now() - 60 * 60 * 1000);
        const entry = (id: string, header: string) => ({
          id: id as FollowUpId,
          accountId,
          messageIdHeader: header,
          subject: id,
          to: [privacy],
          sentAt: new Date(Date.now() - 2 * day).toISOString() as IsoDateTime,
          remindAt: new Date(Date.now() + day).toISOString() as IsoDateTime,
        });
        yield* store.insertFollowUp(entry("never-added", "<never@example.com>"));
        yield* store.waitForReply({
          ...entry("older-reply", "<older@example.com>"),
          addedAt: addedAt.toISOString() as IsoDateTime,
        });
        yield* store.waitForReply({
          ...entry("newer-reply", "<newer@example.com>"),
          addedAt: addedAt.toISOString() as IsoDateTime,
        });
        const reply = (uid: number, inReplyTo: string, date: Date) => ({
          uid,
          messageId: `<reply-${uid}@example.com>`,
          inReplyTo,
          subject: "Re: request",
          from: [privacy],
          to: [jane],
          cc: [],
          replyTo: [],
          date,
          flags: { seen: false, flagged: false, answered: false, draft: false },
          size: 100,
          hasAttachments: false,
        });
        yield* store.upsertHeaders(accountId, inboxId, [
          reply(9001, "<never@example.com>", new Date(Date.now() - 3 * day)),
          reply(9002, "<older@example.com>", new Date(addedAt.getTime() - 60 * 1000)),
          reply(9003, "<newer@example.com>", new Date(addedAt.getTime() + 60 * 1000)),
        ]);
        yield* store.markRepliedFollowUps(new Date().toISOString() as IsoDateTime);
        expect((yield* waiting).map((followUp) => followUp.id)).toEqual(["older-reply"]);
      }),
    );
  });

  it.live("adds mail sent from another app with a reminder from now", () => {
    const fake = new FakeMailServer();
    const sentDate = new Date(Date.UTC(2026, 11, 1, 9, 0));
    fake.deliver("Sent", "Data access request", {
      from: jane,
      to: [privacy],
      date: sentDate,
      messageId: "<gdpr@example.com>",
    });
    return withAccount(fake, (client, accountId) =>
      Effect.gen(function* () {
        const followUps = yield* MailFollowUps;
        const id = yield* syncedMessage(client, accountId, "Sent", "Data access request");
        const before = Date.now();
        const added = yield* followUps.add(id, 14);
        expect(added.lastReplyAt).toBeNull();
        const [followUp] = yield* waiting;
        expect(followUp).toMatchObject({
          id: added.id,
          accountId,
          subject: "Data access request",
          to: [privacy],
          sentAt: sentDate.toISOString(),
          due: false,
        });
        const remindAt = Date.parse(followUp!.remindAt);
        expect(remindAt).toBeGreaterThanOrEqual(before + 14 * day);
        expect(remindAt).toBeLessThanOrEqual(Date.now() + 14 * day);
        expect(yield* client["followUps.list"]()).toHaveLength(1);
      }),
    );
  });

  it.live("keeps waiting after an interim answer until the next reply", () => {
    const fake = new FakeMailServer();
    fake.deliver("Sent", "Data access request", {
      from: jane,
      to: [privacy],
      messageId: "<gdpr@example.com>",
    });
    const interimDate = new Date(Date.UTC(2026, 11, 12, 10, 0));
    fake.deliver("INBOX", "Re: Data access request", {
      from: privacy,
      inReplyTo: "<gdpr@example.com>",
      date: interimDate,
    });
    return withAccount(fake, (client, accountId) =>
      Effect.gen(function* () {
        const followUps = yield* MailFollowUps;
        const id = yield* syncedMessage(client, accountId, "Sent", "Data access request");
        yield* syncedMessage(client, accountId, "INBOX", "Re: Data access request");
        const added = yield* followUps.add(id, 30);
        expect(added.lastReplyAt).toBe(interimDate.toISOString());
        yield* followUps.check;
        expect((yield* waiting).map((followUp) => followUp.id)).toEqual([added.id]);

        fake.deliver("INBOX", "Re: Data access request (2)", {
          from: privacy,
          inReplyTo: "<gdpr@example.com>",
          date: minutesFromNow(1),
        });
        fake.signal();
        yield* eventually(
          followUps.list.pipe(Effect.map((list) => (list.length === 0 ? true : undefined))),
        );
      }),
    );
  });

  it.live("moves the reminder of a message that is already waiting", () => {
    const fake = new FakeMailServer();
    fake.deliver("Sent", "Data access request", { from: jane, to: [privacy] });
    return withAccount(fake, (client, accountId) =>
      Effect.gen(function* () {
        const followUps = yield* MailFollowUps;
        const id = yield* syncedMessage(client, accountId, "Sent", "Data access request");
        const first = yield* followUps.add(id, 1);
        const before = Date.now();
        const second = yield* followUps.add(id, 7);
        expect(second.id).toBe(first.id);
        const list = yield* waiting;
        expect(list).toHaveLength(1);
        expect(Date.parse(list[0]!.remindAt)).toBeGreaterThanOrEqual(before + 7 * day);
      }),
    );
  });

  it.live("refuses received mail and mail without a Message-ID", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Your order", { from: privacy });
    fake.deliver("Sent", "No id", { from: jane, to: [privacy], messageId: null });
    return withAccount(fake, (client, accountId) =>
      Effect.gen(function* () {
        const followUps = yield* MailFollowUps;
        const received = yield* syncedMessage(client, accountId, "INBOX", "Your order");
        const refused = yield* Effect.flip(followUps.add(received, 7));
        expect(refused.reason).toBe("notSent");
        expect(refused.message).toBe("Only sent mail can wait for a reply");

        const withoutId = yield* syncedMessage(client, accountId, "Sent", "No id");
        const noId = yield* Effect.flip(followUps.add(withoutId, 7));
        expect(noId.reason).toBe("noMessageId");

        const missing = yield* Effect.flip(followUps.add("missing" as MessageId, 7));
        expect(missing.reason).toBe("notFound");
        expect(yield* waiting).toEqual([]);
      }),
    );
  });
});
