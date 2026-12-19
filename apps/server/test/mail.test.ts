import { it } from "@effect/vitest";
import { Deferred, Effect, Option } from "effect";
import { describe, expect } from "vitest";
import type { IsoDateTime } from "@kinglet/contracts";
import { MailArrivals } from "../src/mail/MailArrivals.ts";
import { SecretStore } from "../src/secrets/SecretStore.ts";
import { holdBack, jane, news, releaseHeld } from "./support/delivery.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, inboxScope, input, subjects, withApp } from "./support/mailClient.ts";

describe("mail accounts", () => {
  it.live("keeps syncing when a message is moved while its body is being fetched", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Moved away");
    const fetching = Deferred.makeUnsafe<void>();
    const release = Deferred.makeUnsafe<void>();
    fake.beforeSourceReturned = Deferred.succeed(fetching, undefined).pipe(
      Effect.andThen(Deferred.await(release)),
    );
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        yield* client["accounts.addImap"](input);
        const scope = yield* inboxScope(client);
        yield* Deferred.await(fetching);
        const listed = yield* client["messages.list"]({ scope, limit: 10 });
        yield* client["messages.move"]({
          messageIds: listed.messages.map((message) => message.id),
          target: { _tag: "role", role: "archive" },
        });
        fake.beforeSourceReturned = Effect.void;
        yield* Deferred.succeed(release, undefined);
        fake.deliver("INBOX", "Next mail");
        fake.signal();
        yield* eventually(
          subjects(client, scope).pipe(
            Effect.map((names) => (names.includes("Next mail") ? names : undefined)),
          ),
        );
        const accounts = yield* client["accounts.list"]();
        expect(accounts[0]?.syncStatus._tag).not.toBe("error");
      }),
    );
  });

  it.live("rejects a wrong password without saving the account", () => {
    const fake = new FakeMailServer();
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const error = yield* client["accounts.addImap"]({ ...input, password: "nope" }).pipe(
          Effect.flip,
        );
        expect(error.reason).toBe("auth");
        expect(error.message).toBe("The server rejected the username or password");
        expect(yield* client["accounts.list"]()).toEqual([]);
      }),
    );
  });

  it.live("refuses the same address twice", () => {
    const fake = new FakeMailServer();
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        yield* client["accounts.addImap"](input);
        const error = yield* client["accounts.addImap"](input).pipe(Effect.flip);
        expect(error.reason).toBe("duplicate");
      }),
    );
  });

  it.live("syncs folders and newest messages after adding", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "First");
    fake.deliver("INBOX", "Second", { flags: { seen: true } });
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const account = yield* client["accounts.addImap"](input);
        expect(account.config.username).toBe("jane@example.com");
        const scope = yield* inboxScope(client);
        const list = yield* eventually(
          subjects(client, scope).pipe(Effect.map((s) => (s.length === 2 ? s : undefined))),
        );
        expect(list).toEqual(["Second", "First"]);
        const mailboxes = yield* client["mailboxes.list"]();
        expect(mailboxes.map((m) => m.role)).toEqual(["inbox", "sent", "archive"]);
        const inbox = mailboxes[0];
        expect(inbox?.unread).toBe(1);
        expect(inbox?.total).toBe(2);
      }),
    );
  });

  it.live("picks up new mail, remote flag changes and deletions", () => {
    const fake = new FakeMailServer();
    const firstUid = fake.deliver("INBOX", "First");
    fake.deliver("INBOX", "Second");
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const account = yield* client["accounts.addImap"](input);
        const scope = yield* inboxScope(client);
        yield* eventually(
          subjects(client, scope).pipe(Effect.map((s) => (s.length === 2 ? s : undefined))),
        );

        fake.deliver("INBOX", "Third");
        fake.signal();
        yield* eventually(
          subjects(client, scope).pipe(Effect.map((s) => (s[0] === "Third" ? s : undefined))),
        );

        const folder = fake.folders.get("INBOX");
        if (folder === undefined) throw new Error("missing inbox");
        folder.messages = folder.messages.filter((message) => message.uid !== firstUid);
        const second = folder.messages[0];
        if (second === undefined) throw new Error("missing message");
        second.header = { ...second.header, flags: { ...second.header.flags, flagged: true } };
        yield* client["accounts.syncNow"]({ accountId: account.id });
        const result = yield* eventually(
          client["messages.list"]({ scope, limit: 50 }).pipe(
            Effect.map((r) =>
              r.messages.length === 2 && r.messages[1]?.flags.flagged ? r : undefined,
            ),
          ),
        );
        expect(result.messages.map((m) => m.subject)).toEqual(["Third", "Second"]);
      }),
    );
  });

  it.live("re-syncs a folder whose UIDVALIDITY changed", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Old");
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const account = yield* client["accounts.addImap"](input);
        const scope = yield* inboxScope(client);
        yield* eventually(
          subjects(client, scope).pipe(Effect.map((s) => (s.length === 1 ? s : undefined))),
        );
        fake.folders.set("INBOX", {
          path: "INBOX",
          role: "inbox",
          uidValidity: "2",
          nextUid: 1,
          messages: [],
        });
        fake.deliver("INBOX", "Rebuilt A");
        fake.deliver("INBOX", "Rebuilt B");
        yield* client["accounts.syncNow"]({ accountId: account.id });
        const list = yield* eventually(
          subjects(client, scope).pipe(
            Effect.map((s) => (s.includes("Rebuilt B") ? s : undefined)),
          ),
        );
        expect(list).toEqual(["Rebuilt B", "Rebuilt A"]);
      }),
    );
  });

  it.live("refuses to act on a message whose folder was rebuilt on the server", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Old");
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        yield* client["accounts.addImap"](input);
        const scope = yield* inboxScope(client);
        const stale = yield* eventually(
          client["messages.list"]({ scope, limit: 10 }).pipe(Effect.map((r) => r.messages[0])),
        );
        fake.folders.set("INBOX", {
          path: "INBOX",
          role: "inbox",
          uidValidity: "2",
          nextUid: 1,
          messages: [],
        });
        fake.deliver("INBOX", "Unrelated");
        const error = yield* client["messages.move"]({
          messageIds: [stale.id],
          target: { _tag: "role", role: "archive" },
        }).pipe(Effect.flip);
        expect(error.message).toContain("changed on the mail server");
        expect(fake.folders.get("INBOX")?.messages.map((m) => m.header.subject)).toEqual([
          "Unrelated",
        ]);
        const list = yield* eventually(
          subjects(client, scope).pipe(
            Effect.map((s) => (s.includes("Unrelated") ? s : undefined)),
          ),
        );
        expect(list).toEqual(["Unrelated"]);
      }),
    );
  });

  it.live("archives to All Mail when the account has no archive folder", () => {
    const fake = new FakeMailServer();
    fake.folders.delete("Archive");
    fake.addFolder("[Gmail]/All Mail", "all");
    fake.deliver("INBOX", "File me");
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        yield* client["accounts.addImap"](input);
        const scope = yield* inboxScope(client);
        const message = yield* eventually(
          client["messages.list"]({ scope, limit: 10 }).pipe(Effect.map((r) => r.messages[0])),
        );
        yield* client["messages.move"]({
          messageIds: [message.id],
          target: { _tag: "role", role: "archive" },
        });
        expect(fake.folders.get("INBOX")?.messages).toEqual([]);
        expect(fake.folders.get("[Gmail]/All Mail")?.messages.map((m) => m.header.subject)).toEqual(
          ["File me"],
        );
      }),
    );
  });

  it.live("opening a message fetches the body and marks it read", () => {
    const fake = new FakeMailServer();
    const uid = fake.deliver("INBOX", "Hello");
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        yield* client["accounts.addImap"](input);
        const scope = yield* inboxScope(client);
        const message = yield* eventually(
          client["messages.list"]({ scope, limit: 10 }).pipe(Effect.map((r) => r.messages[0])),
        );
        const detail = yield* client["messages.get"]({ messageId: message.id });
        expect(detail.text?.trim()).toBe("Body of Hello");
        expect(detail.summary.flags.seen).toBe(true);
        expect(fake.seenFlagsSet).toContain(uid);
        const after = yield* client["messages.list"]({ scope, limit: 10 });
        expect(after.messages[0]?.flags.seen).toBe(true);
        expect(after.messages[0]?.snippet).toBe("Body of Hello");
      }),
    );
  });

  it.live("fetches a message without marking it read when asked", () => {
    const fake = new FakeMailServer();
    const uid = fake.deliver("INBOX", "Hello");
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        yield* client["accounts.addImap"](input);
        const scope = yield* inboxScope(client);
        const message = yield* eventually(
          client["messages.list"]({ scope, limit: 10 }).pipe(Effect.map((r) => r.messages[0])),
        );
        const detail = yield* client["messages.get"]({ messageId: message.id, markSeen: false });
        expect(detail.text?.trim()).toBe("Body of Hello");
        expect(detail.summary.flags.seen).toBe(false);
        expect(fake.seenFlagsSet).not.toContain(uid);
        const after = yield* client["messages.list"]({ scope, limit: 10 });
        expect(after.messages[0]?.flags.seen).toBe(false);
      }),
    );
  });

  it.live("loads older messages beyond the initial window", () => {
    const fake = new FakeMailServer();
    for (let i = 1; i <= 503; i++) fake.deliver("INBOX", `Message ${i}`);
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        yield* client["accounts.addImap"](input);
        const scope = yield* inboxScope(client);
        const first = yield* eventually(
          client["messages.list"]({ scope, limit: 500 }).pipe(
            Effect.map((r) => (r.messages.length === 500 ? r : undefined)),
          ),
        );
        expect(first.hasMoreRemote).toBe(true);
        yield* client["messages.loadOlder"]({ scope });
        const after = yield* client["messages.list"]({ scope, limit: 500 });
        expect(after.hasMoreLocal).toBe(true);
        expect(after.hasMoreRemote).toBe(false);
      }),
    );
  });

  it.live("removing an account deletes its folders and messages", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Bye");
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const account = yield* client["accounts.addImap"](input);
        yield* inboxScope(client);
        yield* client["accounts.remove"]({ accountId: account.id });
        expect(yield* client["accounts.list"]()).toEqual([]);
        expect(yield* client["mailboxes.list"]()).toEqual([]);
        const all = yield* client["messages.list"]({ scope: { _tag: "allInboxes" }, limit: 10 });
        expect(all.messages).toEqual([]);
      }),
    );
  });

  it.live("removing an account deletes its saved password", () => {
    const fake = new FakeMailServer();
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const secrets = yield* SecretStore;
        const account = yield* client["accounts.addImap"](input);
        expect(Option.isSome(yield* secrets.get(account.id))).toBe(true);
        yield* client["accounts.remove"]({ accountId: account.id });
        expect(Option.isNone(yield* secrets.get(account.id))).toBe(true);
        const again = yield* client["accounts.remove"]({ accountId: account.id }).pipe(Effect.flip);
        expect(again.reason).toBe("notFound");
      }),
    );
  });

  it.live("marks the account as failing when the server is unreachable", () => {
    const fake = new FakeMailServer();
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const account = yield* client["accounts.addImap"](input);
        yield* inboxScope(client);
        fake.unreachable = true;
        yield* client["accounts.syncNow"]({ accountId: account.id });
        const status = yield* eventually(
          client["accounts.list"]().pipe(
            Effect.map((accounts) =>
              accounts[0]?.syncStatus._tag === "error" ? accounts[0].syncStatus : undefined,
            ),
          ),
        );
        expect(status).toMatchObject({ _tag: "error", message: "Could not reach the mail server" });
      }),
    );
  });
});

describe("processed inbox", () => {
  it.live(
    "hides unreleased mail from inbox scopes and reports it there only",
    () => {
      const fake = new FakeMailServer();
      fake.deliver("INBOX", "Lunch on Friday?", { from: jane });
      fake.deliver("INBOX", "This week in news", { from: news });
      fake.deliver("Archive", "Old receipt", { from: jane });
      return withApp(fake, (client) =>
        Effect.gen(function* () {
          yield* client["accounts.addImap"](input);
          const inbox = yield* inboxScope(client);
          const listed = yield* eventually(
            client["messages.list"]({ scope: inbox, limit: 50 }).pipe(
              Effect.map((result) => (result.messages.length === 2 ? result : undefined)),
            ),
          );
          const weekly = listed.messages.find((message) => message.subject === "This week in news");
          if (weekly === undefined) throw new Error("missing newsletter");
          yield* holdBack([weekly.id]);
          const [arrival] = yield* (yield* MailArrivals).list();

          for (const scope of [inbox, { _tag: "allInboxes" } as const]) {
            const hidden = yield* client["messages.list"]({ scope, limit: 50 });
            expect(hidden.messages.map((message) => message.subject)).toEqual(["Lunch on Friday?"]);
            expect(hidden.pending).toEqual({ count: 1, until: arrival?.deadlineAt, hold: "busy" });
            expect(hidden.sorting).toEqual([]);
            const shown = yield* client["messages.list"]({ scope, limit: 50, pending: "show" });
            expect(shown.messages.map((message) => message.subject).toSorted()).toEqual([
              "Lunch on Friday?",
              "This week in news",
            ]);
            expect(shown.pending?.count).toBe(1);
            expect(shown.sorting).toEqual([{ messageId: weekly.id, hold: "busy" }]);
          }
          const inboxCount = (yield* client["mailboxes.list"]()).find(
            (mailbox) => mailbox.role === "inbox",
          );
          expect(inboxCount?.unread).toBe(1);

          const archive = (yield* client["mailboxes.list"]()).find(
            (mailbox) => mailbox.role === "archive",
          );
          if (archive === undefined) throw new Error("missing archive");
          yield* client["mailboxes.open"]({ mailboxId: archive.id });
          const folder = yield* eventually(
            client["messages.list"]({
              scope: { _tag: "mailbox", mailboxId: archive.id },
              limit: 50,
            }).pipe(Effect.map((result) => (result.messages.length === 1 ? result : undefined))),
          );
          expect(folder.pending).toBeUndefined();
          expect(folder.sorting).toBeUndefined();

          yield* client["messages.snooze"]({
            messageIds: [weekly.id],
            until: new Date(Date.now() + 86_400_000).toISOString() as IsoDateTime,
          });
          const snoozed = yield* client["messages.list"]({ scope: { _tag: "snoozed" }, limit: 50 });
          expect(snoozed.messages.map((message) => message.subject)).toEqual(["This week in news"]);
          expect(snoozed.pending).toBeUndefined();
          expect((yield* client["messages.list"]({ scope: inbox, limit: 50 })).pending?.count).toBe(
            0,
          );
          yield* client["messages.unsnooze"]({ messageIds: [weekly.id] });

          yield* releaseHeld([weekly.id]);
          const released = yield* client["messages.list"]({ scope: inbox, limit: 50 });
          expect(released.messages.map((message) => message.subject).toSorted()).toEqual([
            "Lunch on Friday?",
            "This week in news",
          ]);
          expect(released.pending).toEqual({ count: 0, until: null, hold: null });
          expect(released.sorting).toEqual([{ messageId: weekly.id, hold: "usageLimit" }]);
          expect(
            (yield* client["mailboxes.list"]()).find((mailbox) => mailbox.role === "inbox")?.unread,
          ).toBe(2);
        }),
      );
    },
    20_000,
  );
});
