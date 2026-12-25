import { it } from "@effect/vitest";
import type { DeliveryHold } from "@kinglet/contracts";
import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import { describe, expect } from "vitest";
import { AgentStore } from "../src/agents/AgentStore.ts";
import {
  type DeliveryAgent,
  type DeliveryHarness,
  type DeliveryServices,
  askApproval,
  deliveryAgent,
  jane,
  john,
  news,
  newsletters,
  withDelivery,
} from "./support/delivery.ts";
import { eventually } from "./support/mailClient.ts";

describe("deadline", () => {
  it.live(
    "releases at the deadline while the agent, the lock, the semaphore and the rule thread are blocked",
    () => {
      const agent = deliveryAgent({ "First issue": { rule: newsletters.id } });
      agent.gateRuns = true;
      return withDelivery(
        agent,
        (harness) =>
          Effect.gen(function* () {
            yield* harness.saveRules([newsletters]);
            const [first] = yield* harness.arrive([["First issue", { from: news }]]);
            yield* harness.runTurn(1);
            yield* harness.arrivalWhen(first!, (entry) => entry.processing === "job");
            agent.gateTriage = true;
            const [blocker] = yield* harness.arrive([["Blocker", { from: john }]]);
            yield* eventually(
              Effect.sync(() => (agent.triageTurns().length === 2 ? true : undefined)),
            );
            const [lunch] = yield* harness.arrive([["Lunch on Friday?", { from: jane }]]);
            const stored = yield* harness.arrivalOf(lunch!);
            expect(stored.releasedAt).toBeNull();
            const released = yield* harness.arrivalWhen(
              lunch!,
              (entry) => entry.releasedAt !== null,
            );
            expect(released).toMatchObject({
              processing: "waiting",
              releaseReason: "deadline",
              hold: "busy",
            });
            expect(Date.parse(released.releasedAt!)).toBeGreaterThanOrEqual(
              Date.parse(stored.deadlineAt),
            );
            yield* harness.announcedNow(["Lunch on Friday?", "Blocker"]);
            expect(yield* harness.arrivalOf(blocker!)).toMatchObject({
              releaseReason: "deadline",
            });
            expect(agent.triageTurns()).toHaveLength(2);
            yield* agent.openTriage(2);
            yield* agent.finishRun(1);
          }),
        { app: { deliveryDeadline: "2 seconds" } },
      );
    },
    20_000,
  );

  const heldBy = (
    expected: DeliveryHold,
    prepare: (agent: DeliveryAgent) => void,
    act: (harness: DeliveryHarness) => Effect.Effect<void, unknown, DeliveryServices> = () =>
      Effect.void,
    detail?: string,
  ) =>
    it.live(
      `releases with the ${expected} hold`,
      () => {
        const agent = deliveryAgent({
          "First issue": { rule: newsletters.id },
          "This week in news": { rule: newsletters.id },
        });
        prepare(agent);
        return withDelivery(
          agent,
          (harness) =>
            Effect.gen(function* () {
              yield* harness.saveRules([newsletters]);
              yield* act(harness);
              const [weekly] = yield* harness.arrive([["This week in news", { from: news }]]);
              const status = yield* eventually(
                harness.client["messages.list"]({ scope: { _tag: "allInboxes" }, limit: 50 }).pipe(
                  Effect.map((list) =>
                    list.pending?.hold === expected ? list.pending : undefined,
                  ),
                ),
              );
              expect(status).toMatchObject({ count: 1, hold: expected });
              if (detail !== undefined) expect(status.detail).toBe(detail);
              const released = yield* harness.arrivalWhen(
                weekly!,
                (entry) => entry.releasedAt !== null,
              );
              expect(released).toMatchObject({ releaseReason: "deadline", hold: expected });
              yield* harness.announcedNow(["This week in news"]);
              const after = yield* harness.client["messages.list"]({
                scope: { _tag: "allInboxes" },
                limit: 50,
              });
              expect(after.pending?.count).toBe(0);
              if (released.processing !== "done")
                expect(after.sorting).toEqual([{ messageId: weekly, hold: expected }]);
            }),
          { app: { deliveryDeadline: "4 seconds" } },
        );
      },
      20_000,
    );

  heldBy("noAgent", (agent) => {
    agent.agent.installed = false;
  });

  heldBy(
    "usageLimit",
    (agent) => {
      agent.agent.usageProbe = Effect.succeed({
        plan: "max",
        windows: [
          {
            id: "seven_day",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 95,
            resetsAt: null,
            windowDurationMins: null,
          },
        ],
        unavailable: null,
      });
    },
    (harness) => harness.client["usage.refresh"]().pipe(Effect.asVoid),
    "Weekly limit is 95% used",
  );

  heldBy("agentError", (agent) => {
    agent.failTriage = true;
  });

  heldBy(
    "approval",
    (agent) => {
      agent.other = askApproval;
    },
    (harness) =>
      Effect.gen(function* () {
        const [first] = yield* harness.arrive([["First issue", { from: news }]]);
        yield* harness.arrivalWhen(first!, (entry) => entry.jobOutcome === "succeeded");
        const thread = yield* harness.ruleThread(newsletters);
        yield* harness.client["threads.send"]({ threadId: thread.id, text: "Archive it" });
        yield* eventually(
          harness
            .detail(thread)
            .pipe(
              Effect.map((detail) =>
                detail.thread.status._tag === "awaitingApproval" ? true : undefined,
              ),
            ),
        );
      }).pipe(Effect.orDie),
    "Newsletters",
  );

  heldBy("busy", (agent) => {
    agent.gateRuns = true;
  });

  it.live(
    "expires a job after 24 hours and leaves its queued run in place",
    () => {
      const agent = deliveryAgent({
        "First issue": { rule: newsletters.id },
        "Second issue": { rule: newsletters.id },
      });
      agent.gateRuns = true;
      return withDelivery(agent, (harness) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const agents = yield* AgentStore;
          yield* harness.saveRules([newsletters]);
          yield* harness.arrive([["First issue", { from: news }]]);
          yield* harness.runTurn(1);
          const [second] = yield* harness.arrive([["Second issue", { from: news }]]);
          const queued = yield* harness.arrivalWhen(second!, (entry) => entry.processing === "job");
          const old = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
          yield* sql`
            UPDATE mail_arrivals SET stored_at = ${old}, deadline_at = ${old}
            WHERE id = ${queued.id}
          `;
          yield* harness.arrive([["Lunch on Friday?", { from: jane }]]);
          const expired = yield* harness.arrivalWhen(
            second!,
            (entry) => entry.processing === "done",
          );
          expect(expired).toMatchObject({ jobOutcome: "expired", releaseReason: "deadline" });
          expect(expired.processedAt).toBeNull();
          const thread = yield* agents.getThread(queued.threadId!);
          expect(Option.getOrThrow(thread).thread.queued.map((entry) => entry.jobId)).toContain(
            queued.jobId,
          );
          yield* agent.finishRun(1);
          yield* harness.runTurn(2);
          yield* agent.finishRun(2);
        }),
      );
    },
    20_000,
  );
});

describe("deadline worker", () => {
  it.live(
    "keeps releasing after a failed round",
    () => {
      const agent = deliveryAgent();
      agent.gateTriage = true;
      return withDelivery(
        agent,
        (harness) =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            yield* harness.saveRules([newsletters]);
            yield* harness.arrive([["Blocker", { from: john }]]);
            yield* eventually(
              Effect.sync(() => (agent.triageTurns().length === 1 ? true : undefined)),
            );
            const [lunch] = yield* harness.arrive([["Lunch on Friday?", { from: jane }]]);
            const stored = yield* harness.arrivalOf(lunch!);
            yield* sql`ALTER TABLE mail_arrivals RENAME TO mail_arrivals_away`;
            yield* Effect.sleep(Math.max(0, Date.parse(stored.deadlineAt) - Date.now()) + 1_000);
            yield* sql`ALTER TABLE mail_arrivals_away RENAME TO mail_arrivals`;
            expect(
              yield* harness.arrivalWhen(lunch!, (entry) => entry.releasedAt !== null),
            ).toMatchObject({ releaseReason: "deadline" });
            yield* agent.openTriage(1);
          }),
        { app: { deliveryDeadline: "2 seconds", retryAfter: "200 millis" } },
      );
    },
    20_000,
  );
});
