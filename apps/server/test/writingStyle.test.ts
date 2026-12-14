import { it } from "@effect/vitest";
import { ASSISTANT_WRITING_STYLE_MAX, type WritingStyleError } from "@kinglet/contracts";
import { Effect, Exit, type Scope } from "effect";
import { describe, expect } from "vitest";
import { systemPrompt, withInstructions, withWritingStyle } from "../src/agents/prompts.ts";
import { replyDraftSystemPrompt } from "../src/agents/replyDraftPrompt.ts";
import { triageSystemPrompt } from "../src/agents/triagePrompt.ts";
import {
  STYLE_SAMPLE_MAX,
  cleanStyle,
  ownText,
  toSample,
  writingStylePrompt,
  writingStyleSystemPrompt,
} from "../src/agents/writingStylePrompt.ts";
import { FakeAgent, reply, type Script } from "./support/FakeAgent.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, inboxScope, input, makeClient, type Client } from "./support/mailClient.ts";
import { makeTestApp } from "./support/testApp.ts";

const styleBlock = (text: string) => `<writing_style>\n${text}\n</writing_style>`;

describe("ownText", () => {
  it("keeps the text before a reply header and drops quoted lines", () => {
    const text = [
      "Hi Bob,",
      "",
      "> an inline quote",
      "Friday works for me.",
      "",
      "On 1 Jan 2026, Bob Stone <bob@example.com> wrote:",
      "> Lunch on Friday?",
    ].join("\r\n");
    expect(ownText(text)).toBe("Hi Bob,\n\nFriday works for me.");
  });

  it("stops at wrapped, Dutch, Outlook and forwarded headers and at the signature", () => {
    expect(
      ownText("Fine.\nOn Mon, 1 Jan 2026 at 10:00, Bob Stone\n<bob@example.com> wrote:\nx"),
    ).toBe("Fine.");
    expect(
      ownText("Prima.\nOp ma 1 jan 2026 om 10:00 schreef Bob Stone <bob@example.com>:\nx"),
    ).toBe("Prima.");
    expect(ownText("Ok.\nFrom: Bob Stone <bob@example.com>\nSent: Monday\nx")).toBe("Ok.");
    expect(ownText("See below.\n-----Original Message-----\nx")).toBe("See below.");
    expect(ownText("Thanks,\nJane\n-- \nJane Doe\nExample Ltd")).toBe("Thanks,\nJane");
  });

  it("keeps a line that only looks like a header", () => {
    expect(ownText("From: Monday I am away.\nBack on Friday.")).toBe(
      "From: Monday I am away.\nBack on Friday.",
    );
  });
});

describe("style samples and answers", () => {
  const to = [{ name: "Bob Stone", address: "bob@example.com" }];

  it("skips short texts and cuts long ones", () => {
    expect(
      toSample({ to, subject: "Re: Lunch", text: "Ok.\nOn 1 Jan 2026, Bob wrote:\n> x" }),
    ).toBeNull();
    const long = toSample({ to, subject: "Plan", text: "word ".repeat(400) });
    expect(long?.text.length).toBe(STYLE_SAMPLE_MAX);
  });

  it("puts recipients and subject in the prompt", () => {
    const prompt = writingStylePrompt([{ to, subject: 'The "big" plan', text: "Hi Bob" }]);
    expect(prompt).toContain(
      `<email to="bob@example.com" subject="The 'big' plan">\nHi Bob\n</email>`,
    );
  });

  it("unwraps a fenced answer and cuts at a line within the limit", () => {
    expect(cleanStyle("```markdown\n- Short\n- Dutch\n```")).toBe("- Short\n- Dutch");
    const long = cleanStyle(Array.from({ length: 300 }, () => "- ten chars").join("\n"));
    expect(long.length).toBeLessThanOrEqual(ASSISTANT_WRITING_STYLE_MAX);
    expect(long.endsWith("- ten chars")).toBe(true);
  });
});

describe("withWritingStyle", () => {
  it("keeps the prompt without a style and puts the style before the instructions", () => {
    expect(withWritingStyle("Base.", " \n")).toBe("Base.");
    const prompt = withInstructions(withWritingStyle("Base.", "- Short"), "Be brief.");
    expect(prompt.startsWith("Base.\n\n")).toBe(true);
    expect(prompt.indexOf(styleBlock("- Short"))).toBeGreaterThan(0);
    expect(prompt.indexOf("<user_instructions>")).toBeGreaterThan(
      prompt.indexOf("</writing_style>"),
    );
  });
});

const own = (n: number) =>
  `Hi Bob,\n\nThis is my own answer number ${n}, short and to the point.\n\nJane`;

const withApp = <A, E>(
  fake: FakeMailServer,
  agent: FakeAgent,
  body: (client: Client) => Effect.Effect<A, E, Scope.Scope>,
) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    yield* client["accounts.addImap"](input);
    return yield* body(client);
  }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake, agents: [agent.adapter] })));

const sentFolder = (client: Client) =>
  eventually(
    client["mailboxes.list"]().pipe(
      Effect.map((mailboxes) => mailboxes.find((mailbox) => mailbox.role === "sent")),
    ),
  );

const failure = <A>(exit: Exit.Exit<A, WritingStyleError>) =>
  Exit.isFailure(exit) && exit.cause.reasons[0]?._tag === "Fail"
    ? exit.cause.reasons[0].error
    : undefined;

describe("writingStyle.learn", () => {
  it.live("asks for a style from the user's own sent text and stores nothing", () => {
    const fake = new FakeMailServer();
    fake.deliver("Sent", "Re: Lunch", { body: own(1) });
    fake.deliver("Sent", "Re: Report", {
      body: `${own(2)}\n\nOn 1 Jan 2026, Bob Stone <bob@example.com> wrote:\n> The quoted original`,
    });
    fake.deliver("Sent", "Ok", { body: "Ok." });
    fake.deliver("INBOX", "Not mine", {
      body: "Somebody else wrote this long enough message to me.",
    });
    const claude = new FakeAgent(
      "claude",
      reply("s", "- Writes short mails\n- Signs off with Jane"),
    );
    return withApp(fake, claude, (client) =>
      Effect.gen(function* () {
        const sent = yield* sentFolder(client);
        const result = yield* client["writingStyle.learn"]({ provider: "claude" });
        expect(result).toEqual({
          style: "- Writes short mails\n- Signs off with Jane",
          samples: 2,
        });
        const turn = claude.turns[0];
        expect(turn?.mcp).toBeNull();
        expect(turn?.systemPrompt).toBe(writingStyleSystemPrompt);
        expect(turn?.text).toContain("own answer number 1");
        expect(turn?.text).toContain("own answer number 2");
        expect(turn?.text).not.toContain("The quoted original");
        expect(turn?.text).not.toContain("Somebody else");
        expect(turn?.text).not.toContain("Ok.");
        expect((yield* client["settings.get"]()).assistant.writingStyle).toBe("");
        const listed = yield* client["messages.list"]({
          scope: { _tag: "mailbox", mailboxId: sent.id },
          limit: 10,
        });
        expect(listed.messages).toEqual([]);
        expect(fake.seenFlagsSet).toEqual([]);
      }),
    );
  });

  it.live("fails without a turn when there is nothing to learn from", () => {
    const fake = new FakeMailServer();
    fake.deliver("Sent", "Ok", { body: "Ok." });
    const claude = new FakeAgent("claude", reply("s", "- Anything"));
    return withApp(fake, claude, (client) =>
      Effect.gen(function* () {
        yield* sentFolder(client);
        const exit = yield* Effect.exit(client["writingStyle.learn"]({ provider: "claude" }));
        expect(failure(exit)).toMatchObject({ reason: "noSamples" });
        expect(claude.turns).toHaveLength(0);
      }),
    );
  });

  it.live("reports an unavailable agent and an empty answer", () => {
    const fake = new FakeMailServer();
    fake.deliver("Sent", "Re: Lunch", { body: own(1) });
    const claude = new FakeAgent("claude", reply("s", "  "));
    return withApp(fake, claude, (client) =>
      Effect.gen(function* () {
        yield* sentFolder(client);
        const empty = yield* Effect.exit(client["writingStyle.learn"]({ provider: "claude" }));
        expect(failure(empty)).toMatchObject({ reason: "invalidAnswer" });
        claude.authenticated = false;
        const unavailable = yield* Effect.exit(
          client["writingStyle.learn"]({ provider: "claude" }),
        );
        expect(failure(unavailable)).toMatchObject({
          reason: "unavailable",
          message: "Sign in first",
        });
        expect(claude.turns).toHaveLength(1);
      }),
    );
  });

  it.live("reports the mail error when Sent cannot be read", () => {
    const fake = new FakeMailServer();
    fake.deliver("Sent", "Re: Lunch", { body: own(1) });
    const claude = new FakeAgent("claude", reply("s", "- Anything"));
    return withApp(fake, claude, (client) =>
      Effect.gen(function* () {
        yield* sentFolder(client);
        fake.failSource = true;
        const exit = yield* Effect.exit(client["writingStyle.learn"]({ provider: "claude" }));
        expect(failure(exit)).toMatchObject({ reason: "failed", message: "Could not fetch" });
        expect(claude.turns).toHaveLength(0);
      }),
    );
  });
});

const answering: Script = (turn, n) =>
  turn.text.includes("<emails>")
    ? reply(
        "s",
        JSON.stringify(
          [...turn.text.matchAll(/"id": "([^"]+)"/g)].map((match) => ({
            id: match[1],
            category: "read",
            reason: "",
          })),
        ),
      )(turn, n)
    : reply("s", "Fine by me.")(turn, n);

describe("writing style in prompts", () => {
  it.live(
    "reaches reply drafts and conversations, before the instructions, and skips triage",
    () => {
      const fake = new FakeMailServer();
      fake.deliver("INBOX", "Lunch on Friday?");
      const claude = new FakeAgent("claude", answering);
      return withApp(fake, claude, (client) =>
        Effect.gen(function* () {
          const scope = yield* inboxScope(client);
          const [message] = yield* eventually(
            client["messages.list"]({ scope, limit: 10 }).pipe(
              Effect.map((result) => (result.messages.length === 1 ? result.messages : undefined)),
            ),
          );
          const added = yield* client["replyLater.add"]({ messageIds: [message!.id] });
          const draftTurn = (index: number) =>
            Effect.gen(function* () {
              yield* client["replyLater.draft"]({ id: added.ids[0]!, provider: "claude" });
              return yield* eventually(Effect.sync(() => claude.turns[index]));
            });
          expect((yield* draftTurn(0)).systemPrompt).toBe(replyDraftSystemPrompt);

          yield* client["settings.update"]({
            patch: {
              assistant: { writingStyle: "- Signs off with Groeten", instructions: "Be brief." },
            },
          });
          yield* eventually(
            client["replyLater.list"]().pipe(
              Effect.map((list) => (list[0]?.draft?.status === "ready" ? true : undefined)),
            ),
          );
          const styled = (yield* draftTurn(1)).systemPrompt;
          expect(styled).toBe(
            withInstructions(
              withWritingStyle(replyDraftSystemPrompt, "- Signs off with Groeten"),
              "Be brief.",
            ),
          );
          expect(styled.startsWith(replyDraftSystemPrompt)).toBe(true);
          expect(styled).toContain(styleBlock("- Signs off with Groeten"));

          const thread = yield* client["threads.create"]({
            provider: "claude",
            mode: "approval-required",
            contextMessageId: null,
            text: "Draft a note to Bob",
          });
          const conversation = (yield* eventually(Effect.sync(() => claude.turns[2]))).systemPrompt;
          expect(conversation).toBe(
            withInstructions(
              withWritingStyle(systemPrompt, "- Signs off with Groeten"),
              "Be brief.",
            ),
          );
          yield* eventually(
            client["threads.get"]({ threadId: thread.id }).pipe(
              Effect.map((detail) => (detail.thread.status._tag === "running" ? undefined : true)),
              Effect.orDie,
            ),
          );

          yield* client["triage.run"]({ provider: "claude" });
          expect(claude.turns[3]?.systemPrompt).toBe(
            withInstructions(triageSystemPrompt, "Be brief."),
          );
          expect(claude.turns[3]?.systemPrompt).not.toContain("<writing_style>");
        }),
      );
    },
  );
});
