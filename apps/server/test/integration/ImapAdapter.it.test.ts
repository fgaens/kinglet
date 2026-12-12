import { Effect, Fiber, Redacted, Stream } from "effect";
import { ImapFlow } from "imapflow";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ImapAdapter } from "../../src/mail/imap/ImapAdapter.ts";
import type { ConnectTarget } from "../../src/mail/MailProvider.ts";
import { parseMessage } from "../../src/mail/parseMessage.ts";
import { rawMessage } from "../support/FakeMailServer.ts";
import { integrationEnabled, startGreenMail, type GreenMail } from "./greenmail.ts";

describe.skipIf(!integrationEnabled)("ImapAdapter against GreenMail", () => {
  let server: GreenMail;

  beforeAll(async () => {
    server = await startGreenMail(["jane:secret@example.com"]);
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

  const append = async (subject: string) => {
    const client = new ImapFlow({
      host: "127.0.0.1",
      port: server.imapPort,
      secure: false,
      doSTARTTLS: false,
      auth: { user: "jane", pass: "secret" },
      logger: false,
    });
    await client.connect();
    await client.append("INBOX", rawMessage(subject, `Body of ${subject}`));
    await client.logout();
  };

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
});
