import { Effect, Fiber, Redacted, Stream } from "effect";
import { ImapFlow } from "imapflow";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildMime } from "../../src/mail/compose/buildMime.ts";
import { ImapAdapter } from "../../src/mail/imap/ImapAdapter.ts";
import type { ConnectTarget } from "../../src/mail/MailProvider.ts";
import { parseMessage } from "../../src/mail/parseMessage.ts";
import { rawMessage } from "../support/FakeMailServer.ts";
import { integrationEnabled, startGreenMail, type GreenMail } from "./greenmail.ts";

describe.skipIf(!integrationEnabled)("ImapAdapter against GreenMail", () => {
  let server: GreenMail;

  beforeAll(async () => {
    server = await startGreenMail(["jane:secret@example.com", "bob:secret@example.com"]);
  }, 60_000);

  afterAll(() => server?.stop());

  const target = (password = "secret"): ConnectTarget => ({
    config: {
      imap: { host: "127.0.0.1", port: server.imapPort, security: "none" },
      smtp: { host: "127.0.0.1", port: server.smtpPort, security: "none" },
      username: "jane",
    },
    credentials: { _tag: "password", password: Redacted.make(password) },
  });

  const withClient = async <A>(user: string, run: (client: ImapFlow) => Promise<A>) => {
    const client = new ImapFlow({
      host: "127.0.0.1",
      port: server.imapPort,
      secure: false,
      doSTARTTLS: false,
      auth: { user, pass: "secret" },
      logger: false,
    });
    await client.connect();
    try {
      return await run(client);
    } finally {
      await client.logout();
    }
  };

  const append = (subject: string) =>
    withClient("jane", async (client) => {
      await client.append("INBOX", rawMessage(subject, `Body of ${subject}`));
    });

  it("classifies a rejected password as auth", async () => {
    const exit = await Effect.runPromiseExit(Effect.scoped(ImapAdapter.connect(target("wrong"))));
    expect(exit._tag).toBe("Failure");
    if (exit._tag === "Failure") expect(JSON.stringify(exit.cause)).toContain('"auth"');
  });

  it("lists folders, fetches headers, flags and sources", async () => {
    await append("Alpha");
    await append("Beta");
    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* ImapAdapter.connect(target());
          const folders = yield* connection.listFolders;
          const state = yield* connection.folderState("INBOX");
          const newest = yield* connection.fetchNewest("INBOX", 500);
          const first = newest[0];
          if (first === undefined) throw new Error("no messages");
          yield* connection.setFlags("INBOX", [first.uid], { add: ["seen", "flagged"] });
          const flags = yield* connection.fetchFlags("INBOX", 1);
          const sources = yield* connection.fetchSource("INBOX", [first.uid]);
          const older = yield* connection.fetchOlder("INBOX", newest[1]?.uid ?? 0, 10);
          return { folders, state, newest, flags, sources, older, firstUid: first.uid };
        }),
      ),
    );
    expect(result.folders.find((folder) => folder.path === "INBOX")?.role).toBe("inbox");
    expect(result.state.exists).toBe(2);
    expect(result.newest.map((header) => header.subject)).toEqual(["Alpha", "Beta"]);
    expect(result.newest[0]?.from[0]?.address).toBe("sender@example.com");
    expect(result.flags.find((entry) => entry.uid === result.firstUid)?.flags).toMatchObject({
      seen: true,
      flagged: true,
    });
    expect(result.older.map((header) => header.subject)).toEqual(["Alpha"]);
    const source = result.sources.get(result.firstUid);
    if (source === undefined) throw new Error("no source");
    const parsed = await parseMessage(source);
    expect(parsed.body.text?.trim()).toBe("Body of Alpha");
  });

  it("finds the mail since a date with one search and fetches its headers", async () => {
    const dated = (subject: string, date: Date) =>
      rawMessage(subject, `Body of ${subject}`).replace(
        "Date: Tue, 01 Dec 2026 10:00:00 +0000",
        `Date: ${date.toUTCString()}`,
      );
    await withClient("jane", async (client) => {
      await client.mailboxCreate("Dated");
      for (const [subject, date] of [
        ["Last year", new Date(Date.UTC(2025, 5, 1, 9))],
        ["This March", new Date(Date.UTC(2026, 2, 3, 9))],
        ["This April", new Date(Date.UTC(2026, 3, 3, 9))],
      ] as const) {
        await client.append("Dated", dated(subject, date), [], date);
      }
    });
    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* ImapAdapter.connect(target());
          const all = yield* connection.fetchNewest("Dated", 10);
          const since = yield* connection.searchSince("Dated", new Date(Date.UTC(2026, 0, 1)));
          const headers = yield* connection.fetchHeaders("Dated", since);
          return { all, since, headers };
        }),
      ),
    );
    const uidOf = (subject: string) => result.all.find((header) => header.subject === subject)?.uid;
    expect([...result.since].toSorted((a, b) => a - b)).toEqual([
      uidOf("This March"),
      uidOf("This April"),
    ]);
    expect(result.headers.map((header) => header.subject).toSorted()).toEqual([
      "This April",
      "This March",
    ]);
  });

  it("searches per word, with accents and for unread mail only", async () => {
    await withClient("jane", async (client) => {
      await client.mailboxCreate("Search");
      await client.append("Search", rawMessage("Lunch menu", "Invoice for lunch at the café"));
      await client.append("Search", rawMessage("Invoice 42", "Payment due Friday"), ["\\Seen"]);
      await client.append("Search", rawMessage("Rental agreement", "Signed copy attached"));
    });
    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* ImapAdapter.connect(target());
          const subjectsOf = (uids: ReadonlyArray<number>) =>
            connection
              .fetchHeaders("Search", uids)
              .pipe(Effect.map((headers) => headers.map((header) => header.subject)));
          const twoWords = yield* connection.search("Search", ["invoice", "payment"], false);
          const anyOrder = yield* connection.search("Search", ["friday", "invoice"], false);
          const accented = yield* connection.search("Search", ["café"], false);
          const unread = yield* connection.search("Search", ["invoice"], true);
          const none = yield* connection.search("Search", ["invoice", "rental"], false);
          return {
            twoWords: yield* subjectsOf(twoWords),
            anyOrder: yield* subjectsOf(anyOrder),
            accented: yield* subjectsOf(accented),
            unread: yield* subjectsOf(unread),
            none,
          };
        }),
      ),
    );
    expect(result.twoWords).toEqual(["Invoice 42"]);
    expect(result.anyOrder).toEqual(["Invoice 42"]);
    expect(result.accented).toEqual(["Lunch menu"]);
    expect(result.unread).toEqual(["Lunch menu"]);
    expect(result.none).toEqual([]);
  });

  it("signals new inbox mail over IDLE", async () => {
    const fiber = Effect.runFork(
      ImapAdapter.watchInbox(target()).pipe(Stream.take(1), Stream.runDrain),
    );
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await append("Gamma");
    const exit = await Effect.runPromise(
      Fiber.await(fiber).pipe(Effect.timeout("20 seconds"), Effect.exit),
    );
    expect(exit._tag).toBe("Success");
  }, 30_000);

  it("sends over SMTP, saves to Sent, moves and expunges", async () => {
    await withClient("jane", async (client) => {
      await client.mailboxCreate("Sent");
      await client.mailboxCreate("Archive");
    });
    const mime = await buildMime({
      from: { name: "Jane", address: "jane@example.com" },
      to: [{ name: "Bob", address: "bob@example.com" }],
      cc: [],
      bcc: [],
      subject: "Lunch?",
      text: "Noon?",
      html: "<p>Noon?</p>",
      inReplyTo: null,
      references: [],
    });
    await Effect.runPromise(ImapAdapter.send(target(), mime.envelope, mime.raw));
    const bobSubjects = await withClient("bob", async (client) => {
      const lock = await client.getMailboxLock("INBOX");
      try {
        const subjects: Array<string> = [];
        for await (const message of client.fetch("1:*", { envelope: true })) {
          subjects.push(message.envelope?.subject ?? "");
        }
        return subjects;
      } finally {
        lock.release();
      }
    });
    expect(bobSubjects).toContain("Lunch?");

    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* ImapAdapter.connect(target());
          yield* connection.append("Sent", mime.raw, ["seen"]);
          const sent = yield* connection.fetchNewest("Sent", 10);
          const inSent = yield* connection.hasMessageId("Sent", mime.messageIdHeader);
          const notInSent = yield* connection.hasMessageId("Sent", "<missing@example.com>");
          const inbox = yield* connection.fetchNewest("INBOX", 10);
          const first = inbox[0];
          if (first === undefined) throw new Error("empty inbox");
          yield* connection.move("INBOX", [first.uid], "Archive");
          const archived = yield* connection.fetchNewest("Archive", 10);
          const inboxAfter = yield* connection.fetchNewest("INBOX", 10);
          yield* connection.expunge(
            "Archive",
            archived.map((header) => header.uid),
          );
          const archiveAfter = yield* connection.fetchNewest("Archive", 10);
          return {
            sent,
            inSent,
            notInSent,
            inbox,
            archived,
            inboxAfter,
            archiveAfter,
            moved: first.subject,
          };
        }),
      ),
    );
    expect(result.sent[0]?.messageId).toBe(mime.messageIdHeader);
    expect(result.sent[0]?.flags.seen).toBe(true);
    expect(result.inSent).toBe(true);
    expect(result.notInSent).toBe(false);
    expect(result.archived.map((header) => header.subject)).toEqual([result.moved]);
    expect(result.inboxAfter).toHaveLength(result.inbox.length - 1);
    expect(result.archiveAfter).toHaveLength(0);
  });

  it("creates a folder and moves mail into it", async () => {
    await append("Screen me");
    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* ImapAdapter.connect(target());
          yield* connection.createFolder("Screened Out");
          const folders = yield* connection.listFolders;
          const inbox = yield* connection.fetchNewest("INBOX", 50);
          const message = inbox.find((header) => header.subject === "Screen me");
          if (message === undefined) throw new Error("message missing");
          yield* connection.move("INBOX", [message.uid], "Screened Out");
          const moved = yield* connection.fetchNewest("Screened Out", 10);
          return { folders, moved };
        }),
      ),
    );
    expect(result.folders.find((folder) => folder.path === "Screened Out")?.role).toBe("other");
    expect(result.moved.map((header) => header.subject)).toEqual(["Screen me"]);
  });

  it("classifies a rejected SMTP login as auth", async () => {
    const mime = await buildMime({
      from: { name: "", address: "jane@example.com" },
      to: [{ name: "", address: "bob@example.com" }],
      cc: [],
      bcc: [],
      subject: "Nope",
      text: "",
      html: "",
      inReplyTo: null,
      references: [],
    });
    const exit = await Effect.runPromiseExit(
      ImapAdapter.send(target("wrong"), mime.envelope, mime.raw),
    );
    expect(exit._tag).toBe("Failure");
    if (exit._tag === "Failure") expect(JSON.stringify(exit.cause)).toContain('"auth"');
  });
});
