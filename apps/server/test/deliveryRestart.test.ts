import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { it } from "@effect/vitest";
import { Effect } from "effect";
import { describe, expect } from "vitest";
import { MailArrivals } from "../src/mail/MailArrivals.ts";
import {
  type DeliveryAgent,
  type DeliveryHarness,
  type DeliveryServices,
  deliveryAgent,
  jane,
  news,
  newsletters,
  runIdsOf,
  settle,
  withDelivery,
} from "./support/delivery.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { makeTempHome } from "./support/testApp.ts";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const whileStopped = (
  home: string,
  statements: ReadonlyArray<readonly [string, ...Array<string>]>,
) => {
  const db = new DatabaseSync(join(home, "userdata", "kinglet.sqlite"));
  try {
    for (const [statement, ...values] of statements) db.prepare(statement).run(...values);
  } finally {
    db.close();
  }
};

const restarted = <A, B, E1, E2>(options: {
  readonly before: DeliveryAgent;
  readonly after: DeliveryAgent;
  readonly first: (harness: DeliveryHarness) => Effect.Effect<A, E1, DeliveryServices>;
  readonly stopped: (home: string, value: A, fake: FakeMailServer) => void;
  readonly second: (harness: DeliveryHarness, value: A) => Effect.Effect<B, E2, DeliveryServices>;
}) => {
  const home = makeTempHome();
  const fake = new FakeMailServer();
  fake.deliver("INBOX", "Already there", { from: jane });
  return Effect.gen(function* () {
    const value = yield* withDelivery(options.before, options.first, { fake, home });
    options.stopped(home, value, fake);
    return yield* withDelivery(options.after, (harness) => options.second(harness, value), {
      fake,
      home,
      setup: false,
    });
  });
};

const opened = (agent: DeliveryAgent) =>
  Effect.gen(function* () {
    for (let n = 1; n <= 5; n++) yield* agent.openTriage(n);
  });

describe("delivery recovery at startup", () => {
  it.live(
    "releases arrivals whose deadline passed while stopped, quiet when stale",
    () => {
      const before = deliveryAgent();
      before.gateTriage = true;
      const after = deliveryAgent();
      after.gateTriage = true;
      return restarted({
        before,
        after,
        first: (harness) =>
          Effect.gen(function* () {
            yield* harness.saveRules([newsletters]);
            const ids = yield* harness.arrive([
              ["Lunch on Friday?", { from: jane }],
              ["Old question", { from: jane }],
            ]);
            yield* Effect.forEach(ids, (id) => harness.arrivalOf(id));
            return ids;
          }),
        stopped: (home, [lunch, old]) =>
          whileStopped(home, [
            [
              "UPDATE mail_arrivals SET deadline_at = ? WHERE message_id = ?",
              minutesAgo(1),
              lunch!,
            ],
            [
              "UPDATE mail_arrivals SET deadline_at = ?, stored_at = ? WHERE message_id = ?",
              minutesAgo(9),
              minutesAgo(10),
              old!,
            ],
          ]),
        second: (harness, [lunch, old]) =>
          Effect.gen(function* () {
            expect(yield* harness.arrivalOf(lunch!)).toMatchObject({
              releaseReason: "deadline",
              hold: "busy",
              alert: "announce",
            });
            expect(yield* harness.arrivalOf(old!)).toMatchObject({
              releaseReason: "deadline",
              alert: "quiet",
              quietReason: "stale",
            });
            yield* opened(after);
          }),
      });
    },
    20_000,
  );

  it.live(
    "waits for a deadline still ahead and lets automation catch up on the waiting arrival",
    () => {
      const before = deliveryAgent();
      before.gateTriage = true;
      const after = deliveryAgent();
      after.gateTriage = true;
      return restarted({
        before,
        after,
        first: (harness) =>
          Effect.gen(function* () {
            yield* harness.saveRules([newsletters]);
            const [lunch] = yield* harness.arrive([["Lunch on Friday?", { from: jane }]]);
            yield* harness.arrivalOf(lunch!);
            return lunch!;
          }),
        stopped: (home, lunch) =>
          whileStopped(home, [
            [
              "UPDATE mail_arrivals SET deadline_at = ? WHERE message_id = ?",
              new Date(Date.now() + 4_000).toISOString(),
              lunch,
            ],
          ]),
        second: (harness, lunch) =>
          Effect.gen(function* () {
            expect(yield* harness.arrivalOf(lunch)).toMatchObject({
              processing: "waiting",
              releasedAt: null,
            });
            const released = yield* harness.arrivalWhen(
              lunch,
              (entry) => entry.releasedAt !== null,
            );
            expect(released).toMatchObject({ releaseReason: "deadline", processing: "waiting" });
            yield* opened(after);
            const done = yield* harness.arrivalWhen(lunch, (entry) => entry.processing === "done");
            expect(done.processedAt).not.toBeNull();
            expect(done.releaseReason).toBe("deadline");
          }),
      });
    },
    20_000,
  );

  it.live(
    "admits a waiting arrival at or below the automation cursor",
    () => {
      const after = deliveryAgent();
      return restarted({
        before: deliveryAgent(),
        after,
        first: (harness) =>
          Effect.gen(function* () {
            yield* harness.saveRules([newsletters]);
            const [lunch] = yield* harness.arrive([["Lunch on Friday?", { from: jane }]]);
            yield* harness.arrivalWhen(lunch!, (entry) => entry.processing === "done");
            return lunch!;
          }),
        stopped: (home, lunch) =>
          whileStopped(home, [
            [
              `UPDATE mail_arrivals SET processing = 'waiting', processed_at = NULL,
                released_at = NULL, release_reason = NULL, alert = 'pending', quiet_reason = NULL
                WHERE message_id = ?`,
              lunch,
            ],
          ]),
        second: (harness, lunch) =>
          Effect.gen(function* () {
            expect(
              yield* harness.arrivalWhen(lunch, (entry) => entry.processing === "done"),
            ).toMatchObject({ releaseReason: "processed" });
            expect(after.triageTurns()).toHaveLength(0);
          }),
      });
    },
    20_000,
  );

  it.live(
    "records an outcome reached before the stop",
    () => {
      const before = deliveryAgent({ "This week in news": { rule: newsletters.id } });
      before.gateRuns = true;
      const after = deliveryAgent();
      return restarted({
        before,
        after,
        first: (harness) =>
          Effect.gen(function* () {
            yield* harness.saveRules([newsletters]);
            const [weekly] = yield* harness.arrive([["This week in news", { from: news }]]);
            const turn = yield* harness.runTurn(1);
            yield* harness.archiveInRun(turn);
            yield* before.finishRun(1);
            yield* harness.arrivalWhen(weekly!, (entry) => entry.processing === "done");
            return weekly!;
          }),
        stopped: (home, weekly) =>
          whileStopped(home, [
            [
              `UPDATE mail_arrivals SET processing = 'job', job_outcome = NULL, processed_at = NULL,
                released_at = NULL, release_reason = NULL, alert = 'pending', quiet_reason = NULL
                WHERE message_id = ?`,
              weekly,
            ],
          ]),
        second: (harness, weekly) =>
          Effect.gen(function* () {
            expect(yield* harness.arrivalOf(weekly)).toMatchObject({
              processing: "done",
              jobOutcome: "succeeded",
              releaseReason: "processed",
              alert: "quiet",
              quietReason: "moved",
            });
            expect(after.runTurns()).toHaveLength(0);
          }),
      });
    },
    20_000,
  );

  it.live(
    "keeps a cut-off run and a queued run as jobs and runs both",
    () => {
      const answers = {
        "First issue": { rule: newsletters.id },
        "Second issue": { rule: newsletters.id },
      };
      const before = deliveryAgent(answers);
      before.gateRuns = true;
      const after = deliveryAgent(answers);
      after.gateRuns = true;
      return restarted({
        before,
        after,
        first: (harness) =>
          Effect.gen(function* () {
            yield* harness.saveRules([newsletters]);
            const [first] = yield* harness.arrive([["First issue", { from: news }]]);
            yield* harness.runTurn(1);
            const [second] = yield* harness.arrive([["Second issue", { from: news }]]);
            const jobs = yield* Effect.forEach([first!, second!], (id) =>
              harness.arrivalWhen(id, (entry) => entry.processing === "job"),
            );
            return jobs;
          }),
        stopped: () => {},
        second: (harness, jobs) =>
          Effect.gen(function* () {
            for (const job of jobs)
              expect(yield* harness.arrivalOf(job.messageId!)).toMatchObject({
                processing: "job",
                jobId: job.jobId,
                releasedAt: null,
              });
            const again = yield* harness.runTurn(1);
            expect(runIdsOf(again)).toEqual([jobs[0]!.messageId]);
            yield* after.finishRun(1);
            const next = yield* harness.runTurn(2);
            expect(runIdsOf(next)).toEqual([jobs[1]!.messageId]);
            yield* after.finishRun(2);
            for (const job of jobs)
              expect(
                yield* harness.arrivalWhen(job.messageId!, (entry) => entry.processing === "done"),
              ).toMatchObject({ jobOutcome: "succeeded" });
          }),
      });
    },
    20_000,
  );

  it.live(
    "ends a job with no queue entry and no run item as unknown",
    () => {
      const before = deliveryAgent({ "This week in news": { rule: newsletters.id } });
      before.gateRuns = true;
      const after = deliveryAgent();
      return restarted({
        before,
        after,
        first: (harness) =>
          Effect.gen(function* () {
            yield* harness.saveRules([newsletters]);
            const [weekly] = yield* harness.arrive([["This week in news", { from: news }]]);
            yield* harness.runTurn(1);
            yield* harness.arrivalWhen(weekly!, (entry) => entry.processing === "job");
            return weekly!;
          }),
        stopped: (home, weekly) =>
          whileStopped(home, [
            ["UPDATE mail_arrivals SET job_id = 'job-lost' WHERE message_id = ?", weekly],
          ]),
        second: (harness, weekly) =>
          Effect.gen(function* () {
            expect(yield* harness.arrivalOf(weekly)).toMatchObject({
              processing: "done",
              jobOutcome: "unknown",
              releaseReason: "processed",
              alert: "announce",
            });
          }),
      });
    },
    20_000,
  );

  it.live(
    "decides a released arrival whose alert is still pending",
    () =>
      restarted({
        before: deliveryAgent(),
        after: deliveryAgent(),
        first: (harness) =>
          Effect.gen(function* () {
            const [lunch] = yield* harness.arrive([["Lunch on Friday?", { from: jane }]]);
            yield* harness.arrivalWhen(lunch!, (entry) => entry.alert !== "pending");
            return lunch!;
          }),
        stopped: (home, lunch) =>
          whileStopped(home, [
            [
              "UPDATE mail_arrivals SET alert = 'pending', quiet_reason = NULL WHERE message_id = ?",
              lunch,
            ],
          ]),
        second: (harness, lunch) =>
          Effect.gen(function* () {
            expect(
              yield* harness.arrivalWhen(lunch, (entry) => entry.alert !== "pending"),
            ).toMatchObject({ alert: "announce", releaseReason: "immediate" });
          }),
      }),
    20_000,
  );

  it.live(
    "prunes final rows older than 30 days and keeps the rest",
    () =>
      restarted({
        before: deliveryAgent(),
        after: deliveryAgent(),
        first: (harness) =>
          Effect.gen(function* () {
            const ids = yield* harness.arrive([
              ["Lunch on Friday?", { from: jane }],
              ["Old question", { from: jane }],
            ]);
            yield* Effect.forEach(ids, (id) =>
              harness.arrivalWhen(id, (entry) => entry.alert !== "pending"),
            );
            return ids;
          }),
        stopped: (home, [, old]) =>
          whileStopped(home, [
            [
              "UPDATE mail_arrivals SET stored_at = ? WHERE message_id = ?",
              minutesAgo(31 * 24 * 60),
              old!,
            ],
          ]),
        second: (_harness, [lunch]) =>
          Effect.gen(function* () {
            const remaining = yield* (yield* MailArrivals).list();
            expect(remaining.map((arrival) => arrival.messageId)).toEqual([lunch]);
          }),
      }),
    20_000,
  );

  it.live(
    "stays quiet about mail that arrived while stopped and announces mail after the first pass",
    () =>
      restarted({
        before: deliveryAgent(),
        after: deliveryAgent(),
        first: () => Effect.void,
        stopped: (_home, _value, fake) => {
          for (const subject of ["Overnight one", "Overnight two", "Overnight three"])
            fake.deliver("INBOX", subject, { from: jane, date: new Date() });
        },
        second: (harness) =>
          Effect.gen(function* () {
            const overnight = yield* Effect.forEach(
              ["Overnight one", "Overnight two", "Overnight three"],
              (subject) => harness.idOf(subject),
            );
            for (const id of overnight)
              expect(
                yield* harness.arrivalWhen(id, (entry) => entry.alert !== "pending"),
              ).toMatchObject({ catchUp: true, alert: "quiet", quietReason: "stale" });
            const [lunch] = yield* harness.arrive([["Lunch on Friday?", { from: jane }]]);
            expect(
              yield* harness.arrivalWhen(lunch!, (entry) => entry.alert !== "pending"),
            ).toMatchObject({ catchUp: false, alert: "announce" });
            yield* harness.announcedNow(["Lunch on Friday?"]);
            yield* settle;
            expect(harness.announced()).toEqual(["Lunch on Friday?"]);
          }),
      }),
    20_000,
  );
});
