import { it } from "@effect/vitest";
import type { Account, AccountId } from "@kinglet/contracts";
import { Effect } from "effect";
import { simpleParser } from "mailparser";
import { describe, expect } from "vitest";
import { MailProviderError } from "../src/mail/MailProvider.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import {
  eventually,
  inboxScope,
  input,
  subjects,
  withApp,
  type Client,
} from "./support/mailClient.ts";

const bob = { name: "Bob", address: "bob@example.com" };

const draft = (
  accountId: AccountId,
  overrides: Partial<Parameters<Client["mail.send"]>[0]["draft"]> = {},
) => ({
  accountId,
  to: [bob],
  cc: [],
  bcc: [],
  subject: "Lunch?",
  text: "Noon at the usual place",
  replyToMessageId: null,
  ...overrides,
});

const setup = (client: Client, preset: Account["preset"] = "custom") =>
  Effect.gen(function* () {
    const account = yield* client["accounts.addImap"]({ ...input, preset });
    const scope = yield* inboxScope(client);
    return { account, scope };
  });

const firstMessage = (client: Client, scope: Parameters<typeof subjects>[1], subject: string) =>
  eventually(
    client["messages.list"]({ scope, limit: 50 }).pipe(
      Effect.map((result) => result.messages.find((message) => message.subject === subject)),
    ),
  );

describe("sending mail", () => {
  it.live("sends over SMTP and saves the same message in Sent", () => {
    const fake = new FakeMailServer();
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const { account } = yield* setup(client);
        const result = yield* client["mail.send"]({
          draft: draft(account.id, { bcc: [{ name: "", address: "hidden@example.com" }] }),
        });
        expect(fake.sent).toHaveLength(1);
        const sent = fake.sent[0];
        expect(sent?.envelope.to).toEqual(["bob@example.com", "hidden@example.com"]);
        expect(sent?.raw).toContain("From: Jane <jane@example.com>");
        expect(sent?.raw).not.toContain("hidden@example.com");
        const copy = fake.folders.get("Sent")?.messages[0];
        expect(copy?.header.messageId).toBe(result.messageIdHeader);
        expect(copy?.header.flags.seen).toBe(true);
      }),
    );
  });

  it.live("reports recipients the server refused while the rest was sent", () => {
    const fake = new FakeMailServer();
    fake.refusedRecipients.add("typo@example.invalid");
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const { account } = yield* setup(client);
        const result = yield* client["mail.send"]({
          draft: draft(account.id, { cc: [{ name: "", address: "typo@example.invalid" }] }),
        });
        expect(fake.sent).toHaveLength(1);
        expect(result.rejected).toEqual(["typo@example.invalid"]);
      }),
    );
  });

  it.live("sends the markdown source as text and the rendered html, also in the Sent copy", () => {
    const fake = new FakeMailServer();
    const text = "Agenda:\n\n- **budget**\n- [notes](https://example.com)\n\n> See you at noon";
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const { account } = yield* setup(client);
        yield* client["mail.send"]({ draft: draft(account.id, { text }) });
        const sources = [
          fake.sent[0]?.raw ?? "",
          fake.folders.get("Sent")?.messages[0]?.source ?? "",
        ];
        for (const source of sources) {
          expect(source).toMatch(/^Content-Type: multipart\/alternative;/im);
          const parsed = yield* Effect.promise(() => simpleParser(source));
          expect(parsed.text?.trimEnd()).toBe(text);
          expect(parsed.html).toContain("<li><strong>budget</strong></li>");
          expect(parsed.html).toContain('<a href="https://example.com">notes</a>');
          expect(parsed.html).toMatch(/<blockquote style="[^"]*">\s*<p>See you at noon<\/p>/);
        }
      }),
    );
  });

  it.live("does not append to Sent for providers that store it themselves", () => {
    const fake = new FakeMailServer();
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const { account } = yield* setup(client, "gmail");
        yield* client["mail.send"]({ draft: draft(account.id) });
        expect(fake.sent).toHaveLength(1);
        expect(fake.folders.get("Sent")?.messages).toHaveLength(0);
      }),
    );
  });

  it.live("rejects invalid addresses without sending", () => {
    const fake = new FakeMailServer();
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const { account } = yield* setup(client);
        const error = yield* client["mail.send"]({
          draft: draft(account.id, { to: [{ name: "", address: "bob@" }] }),
        }).pipe(Effect.flip);
        expect(error.reason).toBe("invalidAddress");
        expect(error.invalid).toEqual(["bob@"]);
        const empty = yield* client["mail.send"]({ draft: draft(account.id, { to: [] }) }).pipe(
          Effect.flip,
        );
        expect(empty.reason).toBe("noRecipients");
        expect(fake.sent).toHaveLength(0);
      }),
    );
  });

  it.live("reports SMTP login failures", () => {
    const fake = new FakeMailServer();
    fake.smtpError = new MailProviderError({
      reason: "auth",
      message: "The outgoing mail server rejected the username or password",
    });
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const { account } = yield* setup(client);
        const error = yield* client["mail.send"]({ draft: draft(account.id) }).pipe(Effect.flip);
        expect(error.reason).toBe("auth");
        expect(fake.folders.get("Sent")?.messages).toHaveLength(0);
      }),
    );
  });

  it.live("threads replies and marks the original answered", () => {
    const fake = new FakeMailServer();
    const uid = fake.deliver("INBOX", "Plans");
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const { account, scope } = yield* setup(client);
        const original = yield* firstMessage(client, scope, "Plans");
        yield* client["messages.get"]({ messageId: original.id });
        yield* client["mail.send"]({
          draft: draft(account.id, { subject: "Re: Plans", replyToMessageId: original.id }),
        });
        const raw = fake.sent[0]?.raw ?? "";
        expect(raw).toContain(`In-Reply-To: <${uid}@example.com>`);
        expect(raw).toMatch(/References: .*<1@example\.com>/);
        expect(fake.folders.get("INBOX")?.messages[0]?.header.flags.answered).toBe(true);
        const updated = yield* firstMessage(client, scope, "Plans");
        expect(updated.flags.answered).toBe(true);
      }),
    );
  });

  it.live("finds a moved original by its Message-ID and marks that copy answered", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Plans", { messageId: "<a@example.com>" });
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const { account, scope } = yield* setup(client);
        const original = yield* firstMessage(client, scope, "Plans");
        yield* client["replyLater.add"]({ messageIds: [original.id] });
        yield* client["messages.move"]({
          messageIds: [original.id],
          target: { _tag: "role", role: "archive" },
        });
        const archive = (yield* client["mailboxes.list"]()).find((m) => m.role === "archive");
        if (archive === undefined) throw new Error("no archive");
        yield* client["mailboxes.open"]({ mailboxId: archive.id });
        const archiveScope = { _tag: "mailbox" as const, mailboxId: archive.id };
        const archived = yield* firstMessage(client, archiveScope, "Plans");
        expect(yield* client["replyLater.list"]()).toHaveLength(1);
        yield* client["mail.send"]({
          draft: draft(account.id, {
            subject: "Re: Plans",
            replyToMessageId: original.id,
            replyHeaders: { messageIdHeader: "<a@example.com>", references: [] },
          }),
        });
        expect(fake.sent[0]?.raw).toContain("In-Reply-To: <a@example.com>");
        expect(fake.folders.get("Archive")?.messages[0]?.header.flags.answered).toBe(true);
        const updated = yield* firstMessage(client, archiveScope, "Plans");
        expect(updated.id).toBe(archived.id);
        expect(updated.flags.answered).toBe(true);
        expect(yield* client["replyLater.list"]()).toEqual([]);
      }),
    );
  });

  it.live("threads with the reply headers when the original was deleted permanently", () => {
    const fake = new FakeMailServer();
    fake.addFolder("Trash", "trash");
    fake.deliver("INBOX", "Plans", { messageId: "<a@example.com>" });
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const { account, scope } = yield* setup(client);
        const original = yield* firstMessage(client, scope, "Plans");
        yield* client["messages.delete"]({ messageIds: [original.id] });
        const trash = (yield* client["mailboxes.list"]()).find((m) => m.role === "trash");
        if (trash === undefined) throw new Error("no trash");
        yield* client["mailboxes.open"]({ mailboxId: trash.id });
        const trashed = yield* firstMessage(
          client,
          { _tag: "mailbox", mailboxId: trash.id },
          "Plans",
        );
        yield* client["messages.delete"]({ messageIds: [trashed.id] });
        yield* client["mail.send"]({
          draft: draft(account.id, {
            subject: "Re: Plans",
            replyToMessageId: original.id,
            replyHeaders: { messageIdHeader: "<a@example.com>", references: ["<r@example.com>"] },
          }),
        });
        const raw = fake.sent[0]?.raw ?? "";
        expect(raw).toContain("In-Reply-To: <a@example.com>");
        expect(raw).toContain("References: <r@example.com> <a@example.com>");
      }),
    );
  });

  it.live("fails as before when the original is gone and the reply has no headers", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Plans", { messageId: "<a@example.com>" });
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const { account, scope } = yield* setup(client);
        const original = yield* firstMessage(client, scope, "Plans");
        yield* client["messages.move"]({
          messageIds: [original.id],
          target: { _tag: "role", role: "archive" },
        });
        const error = yield* client["mail.send"]({
          draft: draft(account.id, { subject: "Re: Plans", replyToMessageId: original.id }),
        }).pipe(Effect.flip);
        expect(error.reason).toBe("notFound");
        expect(error.message).toBe("The message you are replying to is gone");
        expect(fake.sent).toHaveLength(0);
      }),
    );
  });
});

describe("message actions", () => {
  it.live("marks messages unread and flagged on the server and locally", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Read me", { flags: { seen: true } });
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const { scope } = yield* setup(client);
        const message = yield* firstMessage(client, scope, "Read me");
        yield* client["messages.setFlags"]({
          messageIds: [message.id],
          flags: { seen: false, flagged: true },
        });
        expect(fake.folders.get("INBOX")?.messages[0]?.header.flags).toMatchObject({
          seen: false,
          flagged: true,
        });
        const updated = yield* firstMessage(client, scope, "Read me");
        expect(updated.flags).toMatchObject({ seen: false, flagged: true });
        const inbox = (yield* client["mailboxes.list"]()).find((m) => m.role === "inbox");
        expect(inbox?.unread).toBe(1);
      }),
    );
  });

  it.live("archives into the archive folder", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Keep");
    fake.deliver("INBOX", "Done");
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const { scope } = yield* setup(client);
        const message = yield* firstMessage(client, scope, "Done");
        yield* client["messages.move"]({
          messageIds: [message.id],
          target: { _tag: "role", role: "archive" },
        });
        expect(yield* subjects(client, scope)).toEqual(["Keep"]);
        expect(fake.folders.get("Archive")?.messages.map((m) => m.header.subject)).toEqual([
          "Done",
        ]);
        expect(fake.folders.get("INBOX")?.messages.map((m) => m.header.subject)).toEqual(["Keep"]);
      }),
    );
  });

  it.live("fails with a clear message when the folder role is missing", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Spam?");
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const { scope } = yield* setup(client);
        const message = yield* firstMessage(client, scope, "Spam?");
        const error = yield* client["messages.move"]({
          messageIds: [message.id],
          target: { _tag: "role", role: "junk" },
        }).pipe(Effect.flip);
        expect(error.message).toBe("This account has no junk folder");
        expect(yield* subjects(client, scope)).toEqual(["Spam?"]);
      }),
    );
  });

  it.live("deletes to trash, then expunges from trash", () => {
    const fake = new FakeMailServer();
    fake.addFolder("Trash", "trash");
    fake.deliver("INBOX", "Old news");
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const { scope } = yield* setup(client);
        const message = yield* firstMessage(client, scope, "Old news");
        yield* client["messages.delete"]({ messageIds: [message.id] });
        expect(fake.folders.get("Trash")?.messages).toHaveLength(1);
        const trash = (yield* client["mailboxes.list"]()).find((m) => m.role === "trash");
        if (trash === undefined) throw new Error("no trash");
        yield* client["mailboxes.open"]({ mailboxId: trash.id });
        const trashScope = { _tag: "mailbox" as const, mailboxId: trash.id };
        const trashed = yield* firstMessage(client, trashScope, "Old news");
        yield* client["messages.delete"]({ messageIds: [trashed.id] });
        expect(fake.folders.get("Trash")?.messages).toHaveLength(0);
        expect(yield* subjects(client, trashScope)).toEqual([]);
      }),
    );
  });
});
