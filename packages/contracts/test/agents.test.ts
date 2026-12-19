import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { QueuedMessage, ThreadItem, toolLabel } from "../src/agents.ts";
import { ThreadItemId } from "../src/ids.ts";
import { RuleRun } from "../src/rules.ts";
import { IsoDateTime } from "../src/baseSchemas.ts";

describe("toolLabel", () => {
  it("names Kinglet mail tools for every provider spelling", () => {
    expect(toolLabel("mcp__kinglet__search_messages")).toBe("Search mail");
    expect(toolLabel("mcp__kinglet__ask_user")).toBe("Ask you");
    expect(toolLabel("kinglet.send_email")).toBe("Send email");
    expect(toolLabel("move_messages")).toBe("Move messages");
  });

  it("keeps other tool names", () => {
    expect(toolLabel("Run command")).toBe("Run command");
    expect(toolLabel("mcp__other__search_messages")).toBe("mcp__other__search_messages");
  });
});

const LegacyQueuedMessage = Schema.Struct({
  id: ThreadItemId,
  text: Schema.String,
  run: Schema.optionalKey(RuleRun),
  createdAt: IsoDateTime,
});

const LegacyThreadItem = Schema.Union([
  Schema.TaggedStruct("UserMessage", {
    id: ThreadItemId,
    text: Schema.String,
    run: Schema.optionalKey(RuleRun),
    createdAt: IsoDateTime,
  }),
  Schema.TaggedStruct("Notice", {
    id: ThreadItemId,
    level: Schema.Literals(["info", "error"]),
    text: Schema.String,
    createdAt: IsoDateTime,
  }),
]);

const fromJson = <S extends Schema.Codec<unknown, unknown>>(schema: S) =>
  Schema.decodeUnknownSync(Schema.fromJsonString(schema));

describe("jobs of runs on new mail", () => {
  const at = "2026-12-19T09:00:00.000Z";
  const run = { ruleId: "rule-newsletters", scope: { messageIds: ["m1", "m2"] } };
  const jobId = "7c1d9a52-3e4f-4b6a-9d8e-0f1a2b3c4d5e";
  const queued = { id: "q1", jobId, text: "Run on 2 new messages", run, createdAt: at };
  const message = {
    _tag: "UserMessage",
    id: "i1",
    text: "Run on 2 new messages",
    run,
    jobId,
    outcome: "succeeded",
    createdAt: at,
  };
  const notice = {
    _tag: "Notice",
    id: "i2",
    level: "info",
    text: '"Run on 2 new messages" was removed from the queue.',
    jobId,
    outcome: "cancelled",
    createdAt: at,
  };

  it("round-trips the job id and the outcome", () => {
    const queue = Schema.Array(QueuedMessage);
    expect(fromJson(queue)(JSON.stringify([queued]))).toEqual([queued]);
    expect(Schema.encodeSync(queue)([queued] as never)).toEqual([queued]);
    expect(fromJson(ThreadItem)(JSON.stringify(message))).toEqual(message);
    expect(fromJson(ThreadItem)(JSON.stringify(notice))).toEqual(notice);
    for (const outcome of ["succeeded", "failed", "cancelled"])
      expect(fromJson(ThreadItem)(JSON.stringify({ ...message, outcome }))).toEqual({
        ...message,
        outcome,
      });
    expect(fromJson(ThreadItem)(JSON.stringify({ ...notice, outcome: "skipped" }))).toEqual({
      ...notice,
      outcome: "skipped",
    });
  });

  it("refuses an outcome that does not fit the item", () => {
    expect(() =>
      fromJson(ThreadItem)(JSON.stringify({ ...message, outcome: "skipped" })),
    ).toThrow();
    expect(() => fromJson(ThreadItem)(JSON.stringify({ ...notice, outcome: "failed" }))).toThrow();
  });

  it("still decodes queue JSON and items written without them", () => {
    const { jobId: _queuedJob, ...oldQueued } = queued;
    const { jobId: _messageJob, outcome: _messageOutcome, ...oldMessage } = message;
    const { jobId: _noticeJob, outcome: _noticeOutcome, ...oldNotice } = notice;
    expect(fromJson(Schema.Array(QueuedMessage))(JSON.stringify([oldQueued]))).toEqual([oldQueued]);
    expect(fromJson(ThreadItem)(JSON.stringify(oldMessage))).toEqual(oldMessage);
    expect(fromJson(ThreadItem)(JSON.stringify(oldNotice))).toEqual(oldNotice);
  });

  it("decodes JSON with them on the schemas of an older build", () => {
    const { jobId: _queuedJob, ...oldQueued } = queued;
    const { jobId: _messageJob, outcome: _messageOutcome, ...oldMessage } = message;
    const { jobId: _noticeJob, outcome: _noticeOutcome, ...oldNotice } = notice;
    expect(fromJson(Schema.Array(LegacyQueuedMessage))(JSON.stringify([queued]))).toEqual([
      oldQueued,
    ]);
    expect(fromJson(LegacyThreadItem)(JSON.stringify(message))).toEqual(oldMessage);
    expect(fromJson(LegacyThreadItem)(JSON.stringify(notice))).toEqual(oldNotice);
  });
});
