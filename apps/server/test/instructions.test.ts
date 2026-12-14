import { it } from "@effect/vitest";
import { ASSISTANT_INSTRUCTIONS_MAX, type ThreadId } from "@kinglet/contracts";
import { Effect, Exit } from "effect";
import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import { describe, expect } from "vitest";
import { systemPrompt, withInstructions } from "../src/agents/prompts.ts";
import { triageSystemPrompt } from "../src/agents/triagePrompt.ts";
import { FakeAgent, reply, type Script } from "./support/FakeAgent.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, inboxScope, input, makeClient, type Client } from "./support/mailClient.ts";
import { makeTempHome, makeTestApp } from "./support/testApp.ts";

const block = (text: string) => `<user_instructions>\n${text}\n</user_instructions>`;

describe("withInstructions", () => {
  it("keeps the prompt for empty or whitespace instructions", () => {
    expect(withInstructions("Base.", "")).toBe("Base.");
    expect(withInstructions("Base.", " \n\t ")).toBe("Base.");
  });

  it("appends the trimmed instructions after the prompt", () => {
    const prompt = withInstructions("Base.", "  Answer in Dutch.\n");
    expect(prompt.startsWith("Base.\n\n")).toBe(true);
    expect(prompt.endsWith(block("Answer in Dutch."))).toBe(true);
    expect(prompt).toContain("do not replace the rules or the answer format above");
  });
});

const labelAll: Script = (turn) => {
  const sent = [...turn.text.matchAll(/"id": "([^"]+)"/g)].map((match) => match[1]);
  return reply("s", JSON.stringify(sent.map((id) => ({ id, category: "read", reason: "" }))))(
    turn,
    1,
  );
};

const settled = (client: Client, threadId: ThreadId) =>
  eventually(
    client["threads.get"]({ threadId }).pipe(
      Effect.map((detail) => (detail.thread.status._tag === "running" ? undefined : detail)),
      Effect.orDie,
    ),
  );

describe("standing instructions", () => {
  it.live("reach triage turns after the built-in prompt and only when set", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Lunch on Friday?");
    const claude = new FakeAgent("claude", labelAll);
    return Effect.gen(function* () {
      const client = yield* makeClient;
      yield* client["accounts.addImap"](input);
      const scope = yield* inboxScope(client);
      yield* eventually(
        client["messages.list"]({ scope, limit: 10 }).pipe(
          Effect.map((result) => (result.messages.length === 1 ? result : undefined)),
        ),
      );
      yield* client["triage.run"]({ provider: "claude" });
      expect(claude.turns[0]?.systemPrompt).toBe(triageSystemPrompt);

      yield* client["settings.update"]({
        patch: { assistant: { instructions: "Mail from my accountant always needs a reply." } },
      });
      fake.deliver("INBOX", "Your receipt");
      fake.signal();
      yield* eventually(
        client["messages.list"]({ scope, limit: 10 }).pipe(
          Effect.map((result) => (result.messages.length === 2 ? result : undefined)),
        ),
      );
      yield* client["triage.run"]({ provider: "claude" });
      const prompt = claude.turns[1]?.systemPrompt ?? "";
      expect(prompt.startsWith(triageSystemPrompt)).toBe(true);
      expect(prompt.endsWith(block("Mail from my accountant always needs a reply."))).toBe(true);
    }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake, agents: [claude.adapter] })));
  });

  it.live("apply to the next turn of a running conversation", () => {
    const claude = new FakeAgent("claude", reply("session-1", "Hello"));
    return Effect.gen(function* () {
      const client = yield* makeClient;
      const thread = yield* client["threads.create"]({
        provider: "claude",
        mode: "approval-required",
        contextMessageId: null,
        text: "Say hello",
      });
      yield* settled(client, thread.id);
      expect(claude.turns[0]?.systemPrompt).toBe(systemPrompt);

      yield* client["settings.update"]({ patch: { assistant: { instructions: "Be brief." } } });
      yield* client["threads.send"]({ threadId: thread.id, text: "Again" });
      yield* settled(client, thread.id);
      expect(claude.turns[1]?.resumeSessionId).toBe("session-1");
      expect(claude.turns[1]?.systemPrompt).toBe(withInstructions(systemPrompt, "Be brief."));
      expect(claude.turns[1]?.systemPrompt.endsWith(block("Be brief."))).toBe(true);
    }).pipe(
      Effect.scoped,
      Effect.provide(makeTestApp({ fake: new FakeMailServer(), agents: [claude.adapter] })),
    );
  });

  it.live("are stored in the settings file and refused over the limit", () => {
    const home = makeTempHome();
    const file = NodePath.join(home, "userdata", "settings.json");
    const stored = () => JSON.parse(NodeFs.readFileSync(file, "utf8")) as unknown;
    return Effect.gen(function* () {
      const client = yield* makeClient;
      expect((yield* client["settings.get"]()).assistant).toEqual({ instructions: "" });
      const updated = yield* client["settings.update"]({
        patch: { assistant: { instructions: "Answer in Dutch." } },
      });
      expect(updated.assistant).toEqual({ instructions: "Answer in Dutch." });
      expect(stored()).toEqual({ assistant: { instructions: "Answer in Dutch." } });

      const exit = yield* Effect.exit(
        client["settings.update"]({
          patch: { assistant: { instructions: "a".repeat(ASSISTANT_INSTRUCTIONS_MAX + 1) } },
        }),
      );
      expect(Exit.isFailure(exit)).toBe(true);
      expect((yield* client["settings.get"]()).assistant.instructions).toBe("Answer in Dutch.");

      yield* client["settings.update"]({ patch: { assistant: { instructions: "" } } });
      expect(stored()).toEqual({});
    }).pipe(Effect.scoped, Effect.provide(makeTestApp({ home })));
  });
});
