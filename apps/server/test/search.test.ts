import { it } from "@effect/vitest";
import type {
  AppNotification,
  IsoDateTime,
  MailboxId,
  MessageListScope,
  MessageSummary,
  SearchScope,
} from "@kinglet/contracts";
import { Effect, Option, type Scope, Stream } from "effect";
import type { SqlClient } from "effect/sql";
import { describe, expect } from "vitest";
import { MailArrivals } from "../src/mail/MailArrivals.ts";
import { MailProviderError } from "../src/mail/MailProvider.ts";
import { MailStore } from "../src/mail/MailStore.ts";
import { MailSync } from "../src/mail/MailSync.ts";
import { SenderStore } from "../src/mail/SenderStore.ts";
import { holdBack } from "./support/delivery.ts";
import { FakeAgent, reply } from "./support/FakeAgent.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, inboxScope, input, makeClient, type Client } from "./support/mailClient.ts";
import { makeTestApp, type TestAppOptions } from "./support/testApp.ts";

const jane = { name: "Jane Doe", address: "jane.doe@example.org" };
const sam = { name: "Sam Roe", address: "sam@example.net" };
const landlord = { name: "Example Lettings", address: "lettings@example.org" };

const search = (
  query: string,
  place: Partial<Omit<SearchScope, "_tag" | "query">> = {},
): SearchScope => ({
  _tag: "search",
  query,
  accountId: null,
  mailboxId: null,
  unread: false,
  attachments: false,
  ...place,
});

const listed = (client: Client, scope: MessageListScope) =>
  client["messages.list"]({ scope, limit: 1000 });

const titles = (client: Client, scope: MessageListScope) =>
  listed(client, scope).pipe(Effect.map((result) => result.messages.map((m) => m.subject)));

const sorted = (list: ReadonlyArray<string>) => list.toSorted();

const searchServer = (client: Client, scope: SearchScope) =>
  Effect.gen(function* () {
    yield* client["messages.loadOlder"]({ scope });
    return yield* eventually(
      listed(client, scope).pipe(
        Effect.map((result) => (result.search?.status === "done" ? result : undefined)),
      ),
    );
  });

const folderId = (client: Client, path: string) =>
  eventually(
    client["mailboxes.list"]().pipe(
      Effect.map((mailboxes) => mailboxes.find((mailbox) => mailbox.path === path)?.id),
    ),
  );

const openFolder = (client: Client, path: string, count: number) =>
  Effect.gen(function* () {
    const mailboxId = yield* folderId(client, path);
    yield* client["mailboxes.open"]({ mailboxId });
    const scope: MessageListScope = { _tag: "mailbox", mailboxId };
    yield* eventually(
      listed(client, scope).pipe(
        Effect.map((result) => (result.messages.length === count ? true : undefined)),
      ),
    );
    return mailboxId;
  });

const byTitle = (messages: ReadonlyArray<MessageSummary>, subject: string) => {
  const message = messages.find((entry) => entry.subject === subject);
  if (message === undefined) throw new Error(`${subject} is not listed`);
  return message;
};

const settle = Effect.sleep("200 millis");

const newMailOf = (client: Client) =>
  Effect.gen(function* () {
    const received: Array<AppNotification> = [];
    yield* client["notifications.events"]().pipe(
      Stream.runForEach((notification) => Effect.sync(() => received.push(notification))),
      Effect.forkScoped,
    );
    return () => received.filter((entry) => entry._tag === "NewMail");
  });

const refused = (message: string) => new MailProviderError({ reason: "protocol", message });

const withSearch = <A, E>(
  fake: FakeMailServer,
  body: (
    client: Client,
    inbox: MessageListScope,
  ) => Effect.Effect<
    A,
    E,
    Scope.Scope | MailStore | MailSync | SenderStore | MailArrivals | SqlClient.SqlClient
  >,
  options: Omit<TestAppOptions, "fake"> = {},
) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    yield* client["accounts.addImap"](input);
    const inbox = yield* inboxScope(client);
    const initial = Math.min(fake.folders.get("INBOX")?.messages.length ?? 0, 500);
    yield* eventually(
      listed(client, inbox).pipe(
        Effect.map((result) => (result.messages.length === initial ? true : undefined)),
      ),
    );
    return yield* body(client, inbox);
  }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake, ...options })));

const fillInbox = (fake: FakeMailServer, count: number, old = 3) => {
  for (let n = 1; n <= count; n++) {
    if (n === old) fake.deliver("INBOX", "Rental agreement", { from: landlord });
    else fake.deliver("INBOX", `Message ${n}`, { from: jane });
  }
};

const fillFolder = (fake: FakeMailServer, path: string, count: number, old = 3) => {
  for (let n = 1; n <= count; n++) {
    fake.deliver(path, n === old ? "Rental agreement" : `Archived ${n}`, {
      from: n === old ? landlord : jane,
    });
  }
};

describe("search in Kinglet", () => {
  it.live("matches every word in the subject, sender, recipients and text", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Invoice 42", { from: jane });
    fake.deliver("INBOX", "Lunch on Friday", { from: jane });
    fake.deliver("INBOX", "Minutes", { cc: [sam] });
    fake.deliver("INBOX", "CAFÉ MENU");
    fake.deliver("INBOX", "Discount 100%");
    fake.deliver("INBOX", "Order 1000");
    fake.deliver("INBOX", "Pipe a|b");
    fake.deliver("INBOX", "Pipe ab");
    fake.deliver("INBOX", "Code a_b");
    fake.deliver("INBOX", "Code axb");
    return withSearch(fake, (client) =>
      Effect.gen(function* () {
        expect(yield* titles(client, search("jane invoice"))).toEqual(["Invoice 42"]);
        expect(yield* titles(client, search("  INVOICE   doe "))).toEqual(["Invoice 42"]);
        expect(yield* titles(client, search("sam@example.net"))).toEqual(["Minutes"]);
        expect(yield* titles(client, search("café"))).toEqual(["CAFÉ MENU"]);
        expect(yield* titles(client, search("Café"))).toEqual(["CAFÉ MENU"]);
        expect(yield* titles(client, search("100%"))).toEqual(["Discount 100%"]);
        expect(yield* titles(client, search("a|b"))).toEqual(["Pipe a|b"]);
        expect(yield* titles(client, search("a_b"))).toEqual(["Code a_b"]);
        const empty = yield* listed(client, search("   "));
        expect(empty.messages).toEqual([]);
        expect(empty.search).toEqual({ status: "none", hasMore: false, failed: [] });
        expect(fake.searches).toEqual([]);
      }),
    );
  });

  it.live("filters on unread and attachments, alone and together", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Invoice 1", { flags: { seen: true }, hasAttachments: true });
    fake.deliver("INBOX", "Invoice 2", { hasAttachments: true });
    fake.deliver("INBOX", "Invoice 3");
    return withSearch(fake, (client) =>
      Effect.gen(function* () {
        expect(yield* titles(client, search("invoice"))).toEqual([
          "Invoice 3",
          "Invoice 2",
          "Invoice 1",
        ]);
        expect(yield* titles(client, search("invoice", { attachments: true }))).toEqual([
          "Invoice 2",
          "Invoice 1",
        ]);
        expect(yield* titles(client, search("invoice", { unread: true }))).toEqual([
          "Invoice 3",
          "Invoice 2",
        ]);
        expect(
          yield* titles(client, search("invoice", { unread: true, attachments: true })),
        ).toEqual(["Invoice 2"]);
      }),
    );
  });

  it.live("searches all mail without Trash and Junk, one account or one folder", () => {
    const fake = new FakeMailServer();
    fake.addFolder("Receipts", "other");
    fake.addFolder("Trash", "trash");
    fake.addFolder("Junk", "junk");
    fake.deliver("INBOX", "Invoice 1", { messageId: "<invoice-1@example.org>" });
    fake.deliver("Receipts", "Invoice 2", { messageId: "<invoice-2@example.org>" });
    fake.deliver("Trash", "Invoice 42", { messageId: "<invoice-42@example.org>" });
    fake.deliver("Junk", "Invoice offer", { messageId: "<invoice-offer@example.org>" });
    return withSearch(fake, (client) =>
      Effect.gen(function* () {
        const receipts = yield* openFolder(client, "Receipts", 1);
        const trash = yield* openFolder(client, "Trash", 1);
        yield* openFolder(client, "Junk", 1);
        const [account] = yield* client["accounts.list"]();
        expect(sorted(yield* titles(client, search("invoice")))).toEqual([
          "Invoice 1",
          "Invoice 2",
        ]);
        expect(
          sorted(yield* titles(client, search("invoice", { accountId: account?.id ?? null }))),
        ).toEqual(["Invoice 1", "Invoice 2"]);
        expect(yield* titles(client, search("invoice", { mailboxId: receipts }))).toEqual([
          "Invoice 2",
        ]);
        expect(yield* titles(client, search("invoice", { mailboxId: trash }))).toEqual([
          "Invoice 42",
        ]);
      }),
    );
  });

  it.live("finds snoozed mail and mail of senders held back by the Screener", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Dinner plans", { from: jane });
    const codes = { name: "Example Codes", address: "codes@example.org" };
    return withSearch(fake, (client, inbox) =>
      Effect.gen(function* () {
        yield* client["settings.update"]({ patch: { screener: { enabled: true } } });
        fake.deliver("INBOX", "Your login code", { from: codes });
        fake.signal();
        yield* eventually(
          client["screener.senders"]({ decision: "pending" }).pipe(
            Effect.map((senders) => (senders.length === 1 ? senders : undefined)),
          ),
        );
        const dinner = byTitle((yield* listed(client, inbox)).messages, "Dinner plans");
        yield* client["messages.snooze"]({
          messageIds: [dinner.id],
          until: new Date(Date.now() + 86_400_000).toISOString() as IsoDateTime,
        });
        expect(yield* titles(client, inbox)).toEqual([]);
        expect(yield* titles(client, search("login code"))).toEqual(["Your login code"]);
        expect(yield* titles(client, search("dinner"))).toEqual(["Dinner plans"]);
        const pending = yield* client["screener.senders"]({ decision: "pending" });
        expect(pending.map((sender) => sender.address)).toEqual([codes.address]);
      }),
    );
  });

  it.live("finds mail that is still being sorted", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Lunch on Friday?", { from: jane });
    fake.deliver("INBOX", "Dinner plans", { from: sam });
    return withSearch(fake, (client, inbox) =>
      Effect.gen(function* () {
        const lunch = byTitle((yield* listed(client, inbox)).messages, "Lunch on Friday?");
        yield* holdBack([lunch.id]);
        expect(yield* titles(client, inbox)).toEqual(["Dinner plans"]);
        const found = yield* listed(client, search("lunch"));
        expect(found.messages.map((message) => message.subject)).toEqual(["Lunch on Friday?"]);
        expect(found.pending).toBeUndefined();
        expect(found.sorting).toBeUndefined();
      }),
    );
  });

  it.live("lists a message once: the inbox copy, else a regular folder", () => {
    const fake = new FakeMailServer();
    fake.addFolder("[Gmail]/All Mail", "all");
    fake.addFolder("Receipts", "other");
    fake.deliver("INBOX", "Trip plans", { messageId: "<trip@example.org>" });
    fake.deliver("[Gmail]/All Mail", "Trip plans", { messageId: "<trip@example.org>" });
    fake.deliver("[Gmail]/All Mail", "Old receipt", { messageId: "<receipt@example.org>" });
    fake.deliver("Receipts", "Old receipt", { messageId: "<receipt@example.org>" });
    fake.deliver("[Gmail]/All Mail", "Only labelled", { messageId: "<only@example.org>" });
    return withSearch(fake, (client, inbox) =>
      Effect.gen(function* () {
        const all = yield* openFolder(client, "[Gmail]/All Mail", 3);
        const receipts = yield* openFolder(client, "Receipts", 1);
        const mailboxOf = (query: string) =>
          listed(client, search(query)).pipe(
            Effect.map((result) => result.messages.map((message) => message.mailboxId)),
          );
        expect(yield* mailboxOf("trip")).toEqual([
          inbox._tag === "mailbox" ? inbox.mailboxId : null,
        ]);
        expect(yield* mailboxOf("receipt")).toEqual([receipts]);
        expect(yield* mailboxOf("labelled")).toEqual([all]);
      }),
    );
  });
});

describe("found messages", () => {
  it.live("stay out of the loaded range, so loading older mail leaves no gap", () => {
    const fake = new FakeMailServer();
    fillInbox(fake, 700);
    return withSearch(fake, (client, inbox) =>
      Effect.gen(function* () {
        const store = yield* MailStore;
        const inboxId = inbox._tag === "mailbox" ? inbox.mailboxId : ("" as MailboxId);
        const result = yield* searchServer(client, search("rental"));
        expect(result.messages.map((message) => message.subject)).toEqual(["Rental agreement"]);
        expect(yield* store.uidBounds(inboxId)).toEqual({ min: 201, max: 700, count: 500 });
        expect(yield* titles(client, inbox)).not.toContain("Rental agreement");

        yield* client["messages.loadOlder"]({ scope: inbox });
        const after = yield* titles(client, inbox);
        expect(after).toHaveLength(600);
        expect(after).toContain("Message 101");
        expect(after).not.toContain("Message 100");
        expect(after).not.toContain("Rental agreement");
      }),
    );
  });

  it.live("stay out of new-mail detection", () => {
    const fake = new FakeMailServer();
    fillInbox(fake, 600);
    return withSearch(fake, (client, inbox) =>
      Effect.gen(function* () {
        const store = yield* MailStore;
        const inboxId = inbox._tag === "mailbox" ? inbox.mailboxId : ("" as MailboxId);
        const received: Array<AppNotification> = [];
        yield* client["notifications.events"]().pipe(
          Stream.runForEach((notification) => Effect.sync(() => received.push(notification))),
          Effect.forkScoped,
        );
        const arrivals = yield* MailArrivals;
        fake.deliver("INBOX", "Rental extension", { from: landlord });
        const result = yield* searchServer(client, search("rental"));
        expect(sorted(result.messages.map((message) => message.subject))).toEqual([
          "Rental agreement",
          "Rental extension",
        ]);
        expect(yield* arrivals.list()).toEqual([]);
        const above = yield* store.inboxMessagesAbove(inboxId, 0);
        expect(above.some((message) => message.summary.subject.startsWith("Rental"))).toBe(false);
        yield* settle;
        expect(received.filter((entry) => entry._tag === "NewMail")).toEqual([]);

        fake.signal();
        const notified = yield* eventually(
          Effect.sync(() => {
            const entry = received.find((notification) => notification._tag === "NewMail");
            return entry?._tag === "NewMail" ? entry.messages.map((m) => m.subject) : undefined;
          }),
        );
        expect(notified).toEqual(["Rental extension"]);
        expect(yield* arrivals.list()).toMatchObject([{ alert: "announce" }]);
        expect(yield* titles(client, inbox)).toContain("Rental extension");
      }),
    );
  });

  it.live("stay out of lists, counts, bundles and triage", () => {
    const fake = new FakeMailServer();
    fillInbox(fake, 600);
    return withSearch(fake, (client, inbox) =>
      Effect.gen(function* () {
        const store = yield* MailStore;
        const imbox: MessageListScope = { _tag: "allInboxes" };
        yield* client["senders.setDestination"]({
          addresses: [landlord.address],
          destination: "feed",
        });
        const counts = Effect.gen(function* () {
          const summary = yield* client["senders.summary"]();
          const mailboxes = yield* client["mailboxes.list"]();
          const listedInbox = yield* listed(client, inbox);
          const listedImbox = yield* listed(client, imbox);
          return {
            summary,
            unread: mailboxes.find((mailbox) => mailbox.role === "inbox")?.unread,
            inbox: listedInbox.messages.length,
            imbox: listedImbox.messages.length,
            hasMoreRemote: listedInbox.hasMoreRemote,
            untriaged: yield* store.countUntriagedInbox(),
            bundles: (yield* client["senders.bundles"]({ destination: "feed" })).map(
              (bundle) => bundle.address,
            ),
          };
        });
        const before = yield* counts;
        yield* searchServer(client, search("rental"));
        const after = yield* counts;
        expect(after).toEqual(before);
        expect(after.bundles).not.toContain(landlord.address);
        expect(yield* titles(client, imbox)).not.toContain("Rental agreement");
        const untriaged = yield* store.untriagedInbox(1000);
        expect(untriaged.some((message) => message.found)).toBe(false);
      }),
    );
  });

  it.live("stay found in the gaps that loading back to a date leaves, in either order", () => {
    const fake = new FakeMailServer();
    const start = Date.UTC(2026, 0, 1);
    const old = new Date(Date.UTC(2025, 5, 1));
    const subjects = new Map([
      [40, "Rental deposit"],
      [60, "Rental agreement"],
      [70, "Rental inventory"],
    ]);
    for (let uid = 1; uid <= 600; uid++) {
      fake.deliver("INBOX", subjects.get(uid) ?? `Message ${uid}`, {
        from: subjects.has(uid) ? landlord : jane,
        date: uid === 60 || uid === 70 ? old : new Date(start + uid * 60 * 60 * 1000),
      });
    }
    return withSearch(fake, (client, inbox) =>
      Effect.gen(function* () {
        const store = yield* MailStore;
        const inboxId = inbox._tag === "mailbox" ? inbox.mailboxId : ("" as MailboxId);
        yield* searchServer(client, search("deposit"));
        yield* searchServer(client, search("agreement"));
        const deposit = fake.folders.get("INBOX")!.messages.find((message) => message.uid === 40)!;
        deposit.header = { ...deposit.header, flags: { ...deposit.header.flags, seen: true } };

        const since = new Date(start + 30 * 60 * 60 * 1000).toISOString() as IsoDateTime;
        yield* (yield* MailSync).loadBackTo(inboxId, since);
        expect(yield* store.uidBounds(inboxId)).toEqual({ min: 30, max: 600, count: 569 });
        const result = yield* searchServer(client, search("inventory"));
        expect(result.messages.map((message) => message.subject)).toEqual(["Rental inventory"]);

        const rows = yield* store.messagesAt(inboxId, [40, 60, 70]);
        expect(
          rows
            .map((row) => [row.uid, row.found, row.summary.flags.seen] as const)
            .toSorted(([a], [b]) => a - b),
        ).toEqual([
          [40, false, true],
          [60, true, false],
          [70, true, false],
        ]);
        const inInbox = yield* titles(client, inbox);
        expect(inInbox).toContain("Rental deposit");
        expect(inInbox).not.toContain("Rental agreement");
        expect(inInbox).not.toContain("Rental inventory");
      }),
    );
  });

  it.live("get no text fetched ahead", () => {
    const fake = new FakeMailServer();
    fillInbox(fake, 600);
    return withSearch(fake, (client, inbox) =>
      Effect.gen(function* () {
        const store = yield* MailStore;
        const inboxId = inbox._tag === "mailbox" ? inbox.mailboxId : ("" as MailboxId);
        yield* searchServer(client, search("rental"));
        const missing = yield* store.messagesWithoutBody(inboxId, 1000);
        expect(missing.length).toBeGreaterThan(0);
        expect(missing.some((message) => message.found)).toBe(false);
      }),
    );
  });

  it.live("are not archived as part of a muted conversation", () => {
    const fake = new FakeMailServer();
    for (let n = 1; n <= 600; n++) {
      fake.deliver("INBOX", n === 3 ? "Rental agreement" : `Message ${n}`, {
        from: n === 3 ? landlord : jane,
        ...(n === 3 ? { inReplyTo: "<600@example.com>" } : {}),
      });
    }
    return withSearch(fake, (client, inbox) =>
      Effect.gen(function* () {
        const store = yield* MailStore;
        const latest = byTitle((yield* listed(client, inbox)).messages, "Message 600");
        yield* client["conversations.mute"]({ messageId: latest.id });
        yield* eventually(
          titles(client, inbox).pipe(
            Effect.map((list) => (list.includes("Message 600") ? undefined : true)),
          ),
        );
        yield* searchServer(client, search("rental"));
        yield* settle;
        expect(yield* store.mutedInboxMessages).toEqual([]);
        expect(fake.folders.get("INBOX")?.messages.some((message) => message.uid === 3)).toBe(true);
      }),
    );
  });

  it.live("do not decide on their senders", () => {
    const fake = new FakeMailServer();
    fillInbox(fake, 600);
    return withSearch(fake, (client) =>
      Effect.gen(function* () {
        const senders = yield* SenderStore;
        yield* client["settings.update"]({ patch: { screener: { enabled: true } } });
        yield* searchServer(client, search("rental"));
        yield* settle;
        expect(yield* senders.undecidedInboxMessages).toEqual([]);
        expect(yield* senders.decisionOf(landlord.address)).toBeNull();
        yield* client["settings.update"]({ patch: { screener: { enabled: false } } });
        yield* client["settings.update"]({ patch: { screener: { enabled: true } } });
        yield* settle;
        expect(yield* senders.decisionOf(landlord.address)).toBeNull();
        expect(yield* senders.decisionOf(jane.address)).toBe("allowed");
      }),
    );
  });

  it.live("stay out of the Screener's samples and the sender list", () => {
    const fake = new FakeMailServer();
    fillInbox(fake, 600);
    return withSearch(fake, (client) =>
      Effect.gen(function* () {
        yield* client["settings.update"]({ patch: { screener: { enabled: true } } });
        yield* settle;
        fake.deliver("INBOX", "Rental reminder", { from: landlord });
        fake.signal();
        yield* eventually(
          client["screener.senders"]({ decision: "pending" }).pipe(
            Effect.map((pending) => (pending.length > 0 ? true : undefined)),
          ),
        );
        const lists = Effect.gen(function* () {
          const pending = yield* client["screener.senders"]({ decision: "pending" });
          const known = yield* client["senders.list"]({ limit: 500 });
          return { pending, known };
        });
        const before = yield* lists;
        expect(before.pending.map((sender) => [sender.address, sender.messageCount])).toEqual([
          [landlord.address, 1],
        ]);
        const result = yield* searchServer(client, search("rental"));
        expect(sorted(result.messages.map((message) => message.subject))).toEqual([
          "Rental agreement",
          "Rental reminder",
        ]);
        expect(yield* lists).toEqual(before);
      }),
    );
  });
});

describe("search on the mail server", () => {
  it.live("finds old mail that can be opened, answered and moved", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Welcome", { from: jane });
    fillFolder(fake, "Archive", 600);
    return withSearch(fake, (client, inbox) =>
      Effect.gen(function* () {
        const local = yield* listed(client, search("rental"));
        expect(local.messages).toEqual([]);
        expect(local.search?.status).toBe("none");
        expect(fake.searches).toEqual([]);
        const connects = fake.connects;

        const result = yield* searchServer(client, search("rental"));
        expect(fake.connects).toBe(connects + 1);
        expect(fake.searches.map((entry) => entry.path)).toEqual(["INBOX", "Sent", "Archive"]);
        const found = byTitle(result.messages, "Rental agreement");
        const detail = yield* client["messages.get"]({ messageId: found.id });
        expect(detail.text?.trim()).toBe("Body of Rental agreement");

        const [account] = yield* client["accounts.list"]();
        yield* client["mail.send"]({
          draft: {
            accountId: account!.id,
            to: [landlord],
            cc: [],
            bcc: [],
            subject: "Re: Rental agreement",
            text: "Signed.",
            replyToMessageId: found.id,
          },
        });
        expect(fake.sent.at(-1)?.raw).toContain("In-Reply-To: <3@example.com>");

        yield* client["messages.move"]({
          messageIds: [found.id],
          target: { _tag: "role", role: "inbox" },
        });
        expect(fake.folders.get("Archive")?.messages.some((m) => m.uid === 3)).toBe(false);
        yield* eventually(
          titles(client, inbox).pipe(
            Effect.map((list) => (list.includes("Rental agreement") ? true : undefined)),
          ),
        );
      }),
    );
  });

  it.live("loads the newest 500 when a folder that only has found mail is opened", () => {
    const fake = new FakeMailServer();
    fillFolder(fake, "Archive", 600);
    return withSearch(fake, (client) =>
      Effect.gen(function* () {
        yield* searchServer(client, search("rental"));
        const archive = yield* openFolder(client, "Archive", 500);
        const list = yield* titles(client, { _tag: "mailbox", mailboxId: archive });
        expect(list[0]).toBe("Archived 600");
        expect(list).not.toContain("Rental agreement");
        expect(yield* titles(client, search("rental"))).toEqual(["Rental agreement"]);
      }),
    );
  });

  it.live("adds the newest 100 new matches per folder and finds more on request", () => {
    const fake = new FakeMailServer();
    for (let n = 1; n <= 250; n++) fake.deliver("Archive", `Report ${n}`);
    return withSearch(fake, (client) =>
      Effect.gen(function* () {
        const archive = yield* folderId(client, "Archive");
        const scope = search("report", { mailboxId: archive });
        const first = yield* searchServer(client, scope);
        expect(first.messages).toHaveLength(100);
        expect(first.messages[0]?.subject).toBe("Report 250");
        expect(first.messages.at(-1)?.subject).toBe("Report 151");
        expect(first.search).toEqual({ status: "done", hasMore: true, failed: [] });

        const second = yield* searchServer(client, scope);
        expect(second.messages).toHaveLength(200);
        expect(second.search?.hasMore).toBe(true);
        const third = yield* searchServer(client, scope);
        expect(third.messages).toHaveLength(250);
        expect(third.search?.hasMore).toBe(false);
        expect(fake.searches).toHaveLength(1);
      }),
    );
  });

  it.live("keeps server matches listed when their words are not visible", () => {
    const fake = new FakeMailServer();
    fake.deliver("Archive", "Quarterly numbers", { body: "The quokka count went up." });
    return withSearch(fake, (client) =>
      Effect.gen(function* () {
        expect(yield* titles(client, search("quokka"))).toEqual([]);
        const result = yield* searchServer(client, search("quokka"));
        expect(result.messages.map((message) => message.subject)).toEqual(["Quarterly numbers"]);
        expect(yield* titles(client, search("quokka"))).toEqual(["Quarterly numbers"]);
      }),
    );
  });

  it.live("only shows mail in Kinglet for a changed text until the server is searched", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Lease agreement", { from: landlord });
    fillFolder(fake, "Archive", 10);
    return withSearch(fake, (client) =>
      Effect.gen(function* () {
        yield* searchServer(client, search("rental"));
        const searches = fake.searches.length;
        const changed = yield* listed(client, search("agreement"));
        expect(changed.messages.map((message) => message.subject)).toEqual([
          "Rental agreement",
          "Lease agreement",
        ]);
        expect(changed.search?.status).toBe("none");
        const back = yield* listed(client, search("Rental"));
        expect(back.search?.status).toBe("done");
        expect(fake.searches).toHaveLength(searches);
      }),
    );
  });

  it.live("refreshes flags and drops mail deleted elsewhere when searching again", () => {
    const fake = new FakeMailServer();
    fillFolder(fake, "Archive", 10);
    fake.deliver("Archive", "Rental deposit", { from: landlord });
    return withSearch(fake, (client) =>
      Effect.gen(function* () {
        const first = yield* searchServer(client, search("rental"));
        const deleted = byTitle(first.messages, "Rental agreement");
        const archive = fake.folders.get("Archive")!;
        archive.messages = archive.messages.filter((message) => message.uid !== 3);
        const deposit = archive.messages.find((message) => message.uid === 11)!;
        deposit.header = { ...deposit.header, flags: { ...deposit.header.flags, seen: true } };

        const again = yield* searchServer(client, search("rental"));
        expect(again.messages.map((message) => message.subject)).toEqual(["Rental deposit"]);
        expect(again.messages[0]?.flags.seen).toBe(true);
        const gone = yield* client["messages.get"]({ messageId: deleted.id }).pipe(Effect.flip);
        expect(gone.reason).toBe("notFound");
      }),
    );
  });

  it.live("discards found mail of a folder rebuilt on the server", () => {
    const fake = new FakeMailServer();
    fillFolder(fake, "Archive", 10);
    return withSearch(fake, (client) =>
      Effect.gen(function* () {
        const first = yield* searchServer(client, search("rental"));
        const old = byTitle(first.messages, "Rental agreement");
        fake.folders.set("Archive", {
          path: "Archive",
          role: "archive",
          uidValidity: "2",
          nextUid: 1,
          messages: [],
        });
        fake.deliver("Archive", "Unrelated");
        fake.deliver("Archive", "Unrelated too");
        fake.deliver("Archive", "Rental agreement", { from: landlord });

        const opened = yield* client["messages.get"]({ messageId: old.id }).pipe(Effect.flip);
        expect(opened.message).toContain("changed on the mail server");
        const moved = yield* client["messages.move"]({
          messageIds: [old.id],
          target: { _tag: "role", role: "inbox" },
        }).pipe(Effect.flip);
        expect(moved.message).toContain("changed on the mail server");
        expect(fake.folders.get("Archive")?.messages).toHaveLength(3);

        const again = yield* searchServer(client, search("rental"));
        const renewed = byTitle(again.messages, "Rental agreement");
        expect(renewed.id).not.toBe(old.id);
        const detail = yield* client["messages.get"]({ messageId: renewed.id });
        expect(detail.summary.subject).toBe("Rental agreement");
      }),
    );
  });

  it.live("keeps the results of other accounts when one cannot be reached", () => {
    const fake = new FakeMailServer();
    fillFolder(fake, "Archive", 10);
    return withSearch(fake, (client) =>
      Effect.gen(function* () {
        const second = yield* client["accounts.addImap"]({ ...input, email: sam.address });
        yield* eventually(
          client["mailboxes.list"]().pipe(
            Effect.map((mailboxes) =>
              mailboxes.some((mailbox) => mailbox.accountId === second.id) ? true : undefined,
            ),
          ),
        );
        fake.unreachableUsers.add(input.email);

        const result = yield* searchServer(client, search("rental"));
        expect(result.messages.map((message) => message.accountId)).toEqual([second.id]);
        expect(result.search?.failed.map(({ email, message }) => ({ email, message }))).toEqual([
          { email: input.email, message: "Could not reach the mail server" },
        ]);

        fake.unreachableUsers.clear();
        const retried = yield* searchServer(client, search("rental"));
        expect(retried.search?.failed).toEqual([]);
        expect(retried.messages).toHaveLength(2);
      }),
    );
  });

  it.live("stops an account after the time limit and keeps what it found", () => {
    const fake = new FakeMailServer();
    fillInbox(fake, 600);
    fake.beforeSearch = (path) => (path === "Archive" ? Effect.sleep("5 seconds") : Effect.void);
    return withSearch(
      fake,
      (client, inbox) =>
        Effect.gen(function* () {
          yield* client["messages.loadOlder"]({ scope: search("rental") });
          const old = (yield* listed(client, inbox)).messages.at(-1)!;
          const opened = yield* client["messages.get"]({ messageId: old.id }).pipe(
            Effect.timeout("2 seconds"),
          );
          expect(opened.summary.id).toBe(old.id);
          const result = yield* eventually(
            listed(client, search("rental")).pipe(
              Effect.map((entry) => (entry.search?.status === "done" ? entry : undefined)),
            ),
          );
          expect(result.messages.map((message) => message.subject)).toEqual(["Rental agreement"]);
          expect(result.search?.failed[0]?.message).toContain("took longer than");
        }),
      { searchTimeout: "1 second" },
    );
  });

  it.live("leaves a rebuilt inbox to sync, so its mail does not count as new", () => {
    const fake = new FakeMailServer();
    fillInbox(fake, 20);
    const claude = new FakeAgent("claude", reply("s", "[]"));
    return withSearch(
      fake,
      (client, inbox) =>
        Effect.gen(function* () {
          const newMail = yield* newMailOf(client);
          yield* client["settings.update"]({ patch: { assistant: { autoTriage: true } } });
          yield* settle;
          const turns = claude.turns.length;
          fake.folders.set("INBOX", {
            path: "INBOX",
            role: "inbox",
            uidValidity: "2",
            nextUid: 1,
            messages: [],
          });
          fillInbox(fake, 30, 5);

          const result = yield* searchServer(client, search("rental"));
          yield* eventually(
            titles(client, inbox).pipe(
              Effect.map((list) => (list.length === 30 ? true : undefined)),
            ),
          );
          yield* settle;
          expect(newMail()).toEqual([]);
          expect(claude.turns).toHaveLength(turns);
          expect(result.search?.failed.map((failure) => failure.message)).toEqual([
            "Inbox: This folder changed on the mail server. Kinglet is syncing it again; try once more in a moment.",
          ]);

          const retried = yield* searchServer(client, search("rental"));
          expect(retried.search?.failed).toEqual([]);
          expect(retried.messages.map((message) => message.subject)).toEqual(["Rental agreement"]);
        }),
      { agents: [claude.adapter] },
    );
  });

  it.live("leaves the inbox of a new account to its first sync", () => {
    const fake = new FakeMailServer();
    fillInbox(fake, 20);
    fake.beforeFolderState = (path) =>
      path === "INBOX" ? Effect.fail(refused("Try again later")) : Effect.void;
    return Effect.gen(function* () {
      const store = yield* MailStore;
      const client = yield* makeClient;
      yield* client["accounts.addImap"](input);
      const inbox = yield* inboxScope(client);
      const inboxId = inbox._tag === "mailbox" ? inbox.mailboxId : ("" as MailboxId);
      yield* eventually(
        client["accounts.list"]().pipe(
          Effect.map((accounts) => (accounts[0]?.syncStatus._tag === "error" ? true : undefined)),
        ),
      );
      const newMail = yield* newMailOf(client);
      fake.beforeFolderState = () => Effect.void;

      const result = yield* searchServer(client, search("rental"));
      expect(result.messages.map((message) => message.subject)).toEqual(["Rental agreement"]);
      expect(
        Option.map(yield* store.getMailbox(inboxId), (mailbox) => mailbox.uidValidity),
      ).toEqual(Option.some(null));

      fake.signal();
      yield* eventually(
        titles(client, inbox).pipe(Effect.map((list) => (list.length === 20 ? true : undefined))),
      );
      yield* settle;
      expect(newMail()).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake })));
  });

  it.live("starts a folder afresh when finding more after it was rebuilt", () => {
    const fake = new FakeMailServer();
    for (let n = 1; n <= 150; n++) fake.deliver("Archive", `Rental ${n}`);
    return withSearch(fake, (client) =>
      Effect.gen(function* () {
        const first = yield* searchServer(client, search("rental"));
        expect(first.messages).toHaveLength(100);
        expect(first.search?.hasMore).toBe(true);
        const archive = yield* openFolder(client, "Archive", 150);
        fake.folders.set("Archive", {
          path: "Archive",
          role: "archive",
          uidValidity: "2",
          nextUid: 1,
          messages: [],
        });
        for (let n = 1; n <= 150; n++) fake.deliver("Archive", `Unrelated ${n}`);
        fake.signal();
        yield* eventually(
          titles(client, { _tag: "mailbox", mailboxId: archive }).pipe(
            Effect.map((list) =>
              list.length === 150 && list.every((subject) => subject.startsWith("Unrelated"))
                ? true
                : undefined,
            ),
          ),
        );
        const searches = fake.searches.length;

        const more = yield* searchServer(client, search("rental"));
        expect(more.messages).toEqual([]);
        expect(more.search).toEqual({ status: "done", hasMore: false, failed: [] });
        expect(fake.searches.slice(searches).map((entry) => entry.path)).toEqual(["Archive"]);
      }),
    );
  });

  it.live("refreshes the flags of mail the server matched by its text only", () => {
    const fake = new FakeMailServer();
    fillFolder(fake, "Archive", 10);
    const lease = fake.deliver("Archive", "Lease", { body: "The deposit is due." });
    const setSeen = (seen: boolean) => {
      const message = fake.folders.get("Archive")!.messages.find((entry) => entry.uid === lease)!;
      message.header = { ...message.header, flags: { ...message.header.flags, seen } };
    };
    const seenOf = (messages: ReadonlyArray<MessageSummary>) =>
      messages.map((message) => [message.subject, message.flags.seen]);
    return withSearch(fake, (client) =>
      Effect.gen(function* () {
        const first = yield* searchServer(client, search("deposit"));
        expect(seenOf(first.messages)).toEqual([["Lease", false]]);

        setSeen(true);
        const again = yield* searchServer(client, search("deposit"));
        expect(seenOf(again.messages)).toEqual([["Lease", true]]);

        setSeen(false);
        const unread = yield* searchServer(client, search("deposit", { unread: true }));
        expect(seenOf(unread.messages)).toEqual([["Lease", false]]);
      }),
    );
  });

  it.live("searches the other folders of an account when one fails, and retries that one", () => {
    const fake = new FakeMailServer();
    fake.deliver("Sent", "Rental question", { to: [landlord] });
    fillFolder(fake, "Archive", 10);
    fake.beforeSearch = (path) =>
      path === "Sent" ? Effect.fail(refused("SEARCH failed")) : Effect.void;
    return withSearch(fake, (client) =>
      Effect.gen(function* () {
        const result = yield* searchServer(client, search("rental"));
        expect(result.messages.map((message) => message.subject)).toEqual(["Rental agreement"]);
        expect(result.search?.failed.map(({ email, message }) => ({ email, message }))).toEqual([
          { email: input.email, message: "Sent: SEARCH failed" },
        ]);

        fake.beforeSearch = () => Effect.void;
        const searches = fake.searches.length;
        const retried = yield* searchServer(client, search("rental"));
        expect(fake.searches.slice(searches).map((entry) => entry.path)).toEqual(["Sent"]);
        expect(retried.search?.failed).toEqual([]);
        expect(retried.messages.map((message) => message.subject)).toEqual([
          "Rental agreement",
          "Rental question",
        ]);
      }),
    );
  });

  it.live("stops a running server search when another one starts", () => {
    const fake = new FakeMailServer();
    fake.deliver("Sent", "Rental question", { to: [landlord] });
    fillFolder(fake, "Archive", 10);
    fake.beforeSearch = (path, words) =>
      path === "Archive" && words.includes("rental") ? Effect.never : Effect.void;
    return withSearch(fake, (client) =>
      Effect.gen(function* () {
        const connections = fake.openConnections;
        yield* client["messages.loadOlder"]({ scope: search("rental") });
        yield* eventually(
          listed(client, search("rental")).pipe(
            Effect.map((result) =>
              result.search?.status === "running" && result.messages.length === 1
                ? true
                : undefined,
            ),
          ),
        );
        expect(fake.openConnections).toBe(connections + 1);

        const other = yield* searchServer(client, search("archived"));
        expect(other.messages).toHaveLength(9);
        const stopped = yield* eventually(
          listed(client, search("rental")).pipe(
            Effect.map((result) => (result.search?.status === "done" ? result : undefined)),
          ),
        );
        expect(stopped.messages.map((message) => message.subject)).toEqual(["Rental question"]);
        expect(stopped.search?.failed.map((failure) => failure.message)).toEqual([
          "Stopped for a newer search",
        ]);
        expect(fake.openConnections).toBe(connections);
      }),
    );
  });

  it.live("changes nothing else: no decision, notification or agent turn", () => {
    const fake = new FakeMailServer();
    fillInbox(fake, 600);
    const claude = new FakeAgent("claude", reply("s", "[]"));
    return withSearch(
      fake,
      (client) =>
        Effect.gen(function* () {
          const senders = yield* SenderStore;
          const received: Array<AppNotification> = [];
          yield* client["notifications.events"]().pipe(
            Stream.runForEach((notification) => Effect.sync(() => received.push(notification))),
            Effect.forkScoped,
          );
          yield* client["settings.update"]({
            patch: { screener: { enabled: true }, assistant: { autoTriage: true } },
          });
          yield* settle;
          const turns = claude.turns.length;
          yield* searchServer(client, search("rental"));
          yield* settle;
          expect(yield* senders.decisionOf(landlord.address)).toBeNull();
          expect(received.filter((entry) => entry._tag === "NewMail")).toEqual([]);
          expect(claude.turns).toHaveLength(turns);
        }),
      { agents: [claude.adapter] },
    );
  });
});
