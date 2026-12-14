import { it } from "@effect/vitest";
import { UnsubscribeError, type MessageId } from "@kinglet/contracts";
import { Effect, Layer } from "effect";
import { describe, expect } from "vitest";
import { parseMessage } from "../src/mail/parseMessage.ts";
import { parseUnsubscribe } from "../src/mail/unsubscribe.ts";
import {
  checkUrl,
  isPublicAddress,
  UnsubscribeTransport,
} from "../src/mail/UnsubscribeTransport.ts";
import { FakeMailServer, rawMessage } from "./support/FakeMailServer.ts";
import { eventually, inboxScope, input, makeClient, type Client } from "./support/mailClient.ts";
import { makeTestApp } from "./support/testApp.ts";

const ONE_CLICK = "List-Unsubscribe-Post: List-Unsubscribe=One-Click";
const news = { name: "Weekly News", address: "news@example.org" };

describe("parseUnsubscribe", () => {
  it("prefers one-click, then mail, then a link", () => {
    expect(
      parseUnsubscribe(
        "<mailto:leave@news.example.com>, <https://news.example.com/u/42>",
        "List-Unsubscribe=One-Click",
      ),
    ).toEqual({ method: "oneClick", url: "https://news.example.com/u/42" });
    expect(
      parseUnsubscribe("<https://news.example.com/u/42>, <mailto:leave@news.example.com>", null),
    ).toEqual({
      method: "mail",
      address: "leave@news.example.com",
      subject: "unsubscribe",
      body: "unsubscribe",
    });
    expect(parseUnsubscribe("<https://news.example.com/u/42>", null)).toEqual({
      method: "link",
      url: "https://news.example.com/u/42",
    });
  });

  it("reads the subject and body of a mailto and keeps them on one line", () => {
    expect(
      parseUnsubscribe(
        "<mailto:leave%2B42@news.example.com?subject=stop%20it%0D%0ABcc%3A%20x&body=please>",
        null,
      ),
    ).toEqual({
      method: "mail",
      address: "leave+42@news.example.com",
      subject: "stop it Bcc: x",
      body: "please",
    });
  });

  it("keeps equals signs and question marks inside mailto values", () => {
    expect(
      parseUnsubscribe("<mailto:leave@news.example.com?subject=stop?&body=token=abc==>", null),
    ).toEqual({
      method: "mail",
      address: "leave@news.example.com",
      subject: "stop?",
      body: "token=abc==",
    });
  });

  it("ignores http links, credentials in links and broken entries", () => {
    expect(parseUnsubscribe(null, "List-Unsubscribe=One-Click")).toBeNull();
    expect(parseUnsubscribe("<http://news.example.com/u/42>", null)).toBeNull();
    expect(parseUnsubscribe("<https://user:pass@news.example.com/u>", null)).toBeNull();
    expect(parseUnsubscribe("<mailto:not an address>", null)).toBeNull();
    expect(parseUnsubscribe("https://news.example.com/u/42", null)).toBeNull();
    expect(parseUnsubscribe("<javascript:alert(1)>", null)).toBeNull();
  });

  it("reads folded headers from a message source", async () => {
    const source = rawMessage(
      "Weekly",
      "Hello",
      "news@example.org",
      [],
      [
        "List-Unsubscribe: <mailto:leave@news.example.com>,\r\n <https://news.example.com/u/42?x=1>",
        ONE_CLICK,
      ],
    );
    const parsed = await parseMessage(new TextEncoder().encode(source));
    expect(parsed.body.unsubscribe).toEqual({
      method: "oneClick",
      url: "https://news.example.com/u/42?x=1",
    });
    const plain = await parseMessage(new TextEncoder().encode(rawMessage("Hi", "Hello")));
    expect(plain.body.unsubscribe).toBeNull();
  });
});

describe("unsubscribe transport guard", () => {
  it("only calls public addresses", () => {
    for (const address of [
      "127.0.0.1",
      "10.0.0.5",
      "172.16.3.4",
      "192.168.1.10",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "::",
      "fe80::1",
      "fd00::1",
      "::ffff:127.0.0.1",
      "::ffff:10.0.0.5",
      "not-an-ip",
    ]) {
      expect(isPublicAddress(address), address).toBe(false);
    }
    for (const address of ["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"]) {
      expect(isPublicAddress(address), address).toBe(true);
    }
  });

  it("refuses non-https and literal local addresses before connecting", () => {
    expect(checkUrl("https://news.example.com/u")).toBeInstanceOf(URL);
    for (const url of [
      "http://news.example.com/u",
      "https://127.0.0.1/u",
      "https://[::1]/u",
      "https://192.168.1.10:8443/u",
      "nonsense",
    ]) {
      const result = checkUrl(url);
      expect(result, url).toBeInstanceOf(UnsubscribeError);
    }
  });

  it.live("refuses a local address without sending anything", () =>
    Effect.gen(function* () {
      const transport = yield* UnsubscribeTransport;
      const error = yield* transport.post("https://127.0.0.1:1/u").pipe(Effect.flip);
      expect(error.reason).toBe("refused");
      const named = yield* transport.post("https://localhost:1/u").pipe(Effect.flip);
      expect(named.reason).toBe("refused");
    }).pipe(Effect.provide(UnsubscribeTransport.layer)),
  );
});

interface Posts {
  readonly urls: Array<string>;
  failure: UnsubscribeError | null;
}

const withUnsubscribe = <A, E>(
  fake: FakeMailServer,
  body: (client: Client, posts: Posts) => Effect.Effect<A, E>,
) => {
  const posts: Posts = { urls: [], failure: null };
  const transport = Layer.succeed(
    UnsubscribeTransport,
    UnsubscribeTransport.of({
      post: (url) =>
        Effect.suspend(() => {
          posts.urls.push(url);
          return posts.failure === null ? Effect.void : Effect.fail(posts.failure);
        }),
    }),
  );
  return Effect.gen(function* () {
    const client = yield* makeClient;
    yield* client["accounts.addImap"](input);
    return yield* body(client, posts);
  }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake, unsubscribe: transport })));
};

const idOf = (client: Client, subject: string) =>
  Effect.gen(function* () {
    const scope = yield* inboxScope(client);
    return yield* eventually(
      client["messages.list"]({ scope, limit: 20 }).pipe(
        Effect.map((result) => result.messages.find((message) => message.subject === subject)?.id),
      ),
    );
  });

describe("unsubscribing", () => {
  it.live("sends the one-click request and remembers when", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Weekly digest", {
      from: news,
      headers: ["List-Unsubscribe: <https://news.example.org/u/42>", ONE_CLICK],
    });
    fake.deliver("INBOX", "Monthly digest", {
      from: news,
      headers: ["List-Unsubscribe: <https://news.example.org/u/43>", ONE_CLICK],
    });
    return withUnsubscribe(fake, (client, posts) =>
      Effect.gen(function* () {
        const id = yield* idOf(client, "Weekly digest");
        const before = yield* client["messages.get"]({ messageId: id });
        expect(before.unsubscribe).toEqual({
          method: "oneClick",
          target: "news.example.org",
          requestedAt: null,
        });
        const result = yield* client["messages.unsubscribe"]({ messageId: id });
        expect(result.method).toBe("oneClick");
        expect(posts.urls).toEqual(["https://news.example.org/u/42"]);
        const after = yield* client["messages.get"]({ messageId: id });
        expect(after.unsubscribe?.requestedAt).toBe(result.requestedAt);
        const other = yield* client["messages.get"]({
          messageId: yield* idOf(client, "Monthly digest"),
        });
        expect(other.unsubscribe?.requestedAt).toBe(result.requestedAt);
        expect(fake.sent).toHaveLength(0);
      }),
    );
  });

  it.live("sends the unsubscribe email from the receiving account", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Offers", {
      from: news,
      headers: [
        "List-Unsubscribe: <https://news.example.org/u/42>, <mailto:leave@news.example.org?subject=stop>",
      ],
    });
    return withUnsubscribe(fake, (client, posts) =>
      Effect.gen(function* () {
        const id = yield* idOf(client, "Offers");
        const detail = yield* client["messages.get"]({ messageId: id });
        expect(detail.unsubscribe).toMatchObject({
          method: "mail",
          target: "leave@news.example.org",
        });
        const result = yield* client["messages.unsubscribe"]({ messageId: id });
        expect(result.method).toBe("mail");
        expect(posts.urls).toEqual([]);
        expect(fake.sent).toHaveLength(1);
        expect(fake.sent[0]?.envelope.from).toBe("jane@example.com");
        expect(fake.sent[0]?.envelope.to).toEqual(["leave@news.example.org"]);
        expect(fake.sent[0]?.raw).toMatch(/^Subject: stop$/m);
        expect(fake.sent[0]?.raw).toContain("unsubscribe");
        const known = yield* client["senders.list"]({ query: "leave@news.example.org", limit: 10 });
        expect(known.senders.filter((sender) => sender.decision === "allowed")).toEqual([]);
      }),
    );
  });

  it.live("reports a failing server and records nothing", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Weekly digest", {
      from: news,
      headers: ["List-Unsubscribe: <https://news.example.org/u/42>", ONE_CLICK],
    });
    return withUnsubscribe(fake, (client, posts) =>
      Effect.gen(function* () {
        posts.failure = new UnsubscribeError({
          reason: "failed",
          message: "The sender's server answered 500",
        });
        const id = yield* idOf(client, "Weekly digest");
        expect((yield* client["messages.get"]({ messageId: id })).unsubscribe?.method).toBe(
          "oneClick",
        );
        const error = yield* client["messages.unsubscribe"]({ messageId: id }).pipe(Effect.flip);
        expect(error.message).toBe("The sender's server answered 500");
        const detail = yield* client["messages.get"]({ messageId: id });
        expect(detail.unsubscribe?.requestedAt).toBeNull();
      }),
    );
  });

  it.live("refuses messages without a target and link-only targets", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Lunch?");
    fake.deliver("INBOX", "Catalogue", {
      from: news,
      headers: ["List-Unsubscribe: <https://news.example.org/u/42>"],
    });
    return withUnsubscribe(fake, (client, posts) =>
      Effect.gen(function* () {
        const lunch = yield* idOf(client, "Lunch?");
        expect((yield* client["messages.get"]({ messageId: lunch })).unsubscribe).toBeNull();
        const none = yield* client["messages.unsubscribe"]({ messageId: lunch }).pipe(Effect.flip);
        expect(none.reason).toBe("unavailable");
        const missing = yield* client["messages.unsubscribe"]({
          messageId: "nope" as MessageId,
        }).pipe(Effect.flip);
        expect(missing.reason).toBe("unavailable");
        const catalogue = yield* idOf(client, "Catalogue");
        const detail = yield* client["messages.get"]({ messageId: catalogue });
        expect(detail.unsubscribe).toEqual({
          method: "link",
          target: "https://news.example.org/u/42",
          requestedAt: null,
        });
        const link = yield* client["messages.unsubscribe"]({ messageId: catalogue }).pipe(
          Effect.flip,
        );
        expect(link.reason).toBe("openPage");
        expect(posts.urls).toEqual([]);
        expect(fake.sent).toHaveLength(0);
      }),
    );
  });

  it.live("tells the Screener which message can unsubscribe", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Hello from a person", {
      from: { name: "Sam Poe", address: "sam@example.net" },
    });
    fake.deliver("INBOX", "Catalogue", {
      from: { name: "Shop", address: "shop@example.org" },
      headers: ["List-Unsubscribe: <https://shop.example.org/u>"],
    });
    return withUnsubscribe(fake, (client) =>
      Effect.gen(function* () {
        yield* client["settings.update"]({ patch: { screener: { enabled: true } } });
        fake.deliver("INBOX", "Weekly digest", {
          from: news,
          headers: ["List-Unsubscribe: <https://news.example.org/u/42>", ONE_CLICK],
        });
        fake.deliver("INBOX", "Welcome", { from: news });
        fake.signal();
        const senders = yield* eventually(
          client["screener.senders"]({ decision: "pending" }).pipe(
            Effect.map((list) => {
              const found = list.find((sender) => sender.address === news.address);
              return found !== undefined && found.unsubscribeMessageId !== null ? list : undefined;
            }),
          ),
        );
        const weekly = senders.find((sender) => sender.address === news.address);
        const digest = weekly?.samples.find((sample) => sample.subject === "Weekly digest");
        expect(weekly?.unsubscribeMessageId).toBe(digest?.messageId);
        for (const sender of senders.filter((entry) => entry.address !== news.address)) {
          expect(sender.unsubscribeMessageId, sender.address).toBeNull();
        }
      }),
    );
  });
});
