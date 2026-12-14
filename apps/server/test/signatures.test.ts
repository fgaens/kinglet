import { it } from "@effect/vitest";
import type { AccountId } from "@kinglet/contracts";
import { Effect } from "effect";
import { describe, expect } from "vitest";
import { replyDraftPrompt } from "../src/agents/replyDraftPrompt.ts";
import { FakeAgent, reply } from "./support/FakeAgent.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, inboxScope, input, makeClient } from "./support/mailClient.ts";
import { makeTestApp } from "./support/testApp.ts";

describe("account signature", () => {
  it.live("stores a trimmed signature, clears it and refuses bad input", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const account = yield* client["accounts.addImap"](input);
      expect(account.signature).toBe("");
      yield* client["accounts.setSignature"]({
        accountId: account.id,
        signature: "  Jane Doe\nExample BV\n\n",
      });
      expect((yield* client["accounts.list"]())[0]?.signature).toBe("Jane Doe\nExample BV");

      const long = yield* client["accounts.setSignature"]({
        accountId: account.id,
        signature: "x".repeat(2001),
      }).pipe(Effect.flip);
      expect(long.reason).toBe("invalid");
      expect((yield* client["accounts.list"]())[0]?.signature).toBe("Jane Doe\nExample BV");

      const unknown = yield* client["accounts.setSignature"]({
        accountId: "nope" as AccountId,
        signature: "Jane",
      }).pipe(Effect.flip);
      expect(unknown.reason).toBe("notFound");

      yield* client["accounts.setSignature"]({ accountId: account.id, signature: "   " });
      expect((yield* client["accounts.list"]())[0]?.signature).toBe("");
    }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake: new FakeMailServer() }))),
  );

  it.live("tells the reply draft about the signature", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Lunch on Friday?", { messageId: "<lunch@example.com>" });
    const agent = new FakeAgent("claude", reply("s", "Friday works."));
    return Effect.gen(function* () {
      const client = yield* makeClient;
      const account = yield* client["accounts.addImap"](input);
      const scope = yield* inboxScope(client);
      const messageId = yield* eventually(
        client["messages.list"]({ scope, limit: 10 }).pipe(
          Effect.map((result) => result.messages[0]?.id),
        ),
      );
      const [id] = (yield* client["replyLater.add"]({ messageIds: [messageId] })).ids;
      yield* client["replyLater.draft"]({ id: id!, provider: "claude" });
      yield* eventually(Effect.sync(() => (agent.turns.length === 1 ? true : undefined)));
      expect(agent.turns[0]?.text).not.toContain("<signature>");

      yield* client["accounts.setSignature"]({ accountId: account.id, signature: "Jane Doe" });
      yield* client["replyLater.draft"]({ id: id!, provider: "claude" });
      yield* eventually(Effect.sync(() => (agent.turns.length === 2 ? true : undefined)));
      expect(agent.turns[1]?.text).toContain("<signature>\nJane Doe\n</signature>");
      expect(agent.turns[1]?.text).toContain("do not write a signature");
    }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake, agents: [agent.adapter] })));
  });

  it("adds the prompt line only when there is a signature", () => {
    const base = {
      user: { name: "Jane Doe", address: "jane@example.com" },
      target: {
        summary: {
          subject: "Lunch",
          from: [{ name: "Bob", address: "bob@example.com" }],
          date: "2026-12-02T10:00:00.000Z",
        },
        text: "Does noon work?",
        html: null,
      } as never,
      earlier: [],
    };
    expect(replyDraftPrompt(base)).not.toContain("signature");
    expect(replyDraftPrompt({ ...base, signature: "  " })).not.toContain("signature");
    expect(
      replyDraftPrompt({ ...base, signature: " Jane Doe " }).endsWith(
        "<signature>\nJane Doe\n</signature>",
      ),
    ).toBe(true);
  });
});
