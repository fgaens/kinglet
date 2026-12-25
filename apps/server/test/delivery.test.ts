import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { it } from "@effect/vitest";
import type { AccountId, DeliveryHold, IsoDateTime, MailRule, MessageId } from "@kinglet/contracts";
import { Effect, Option, Schedule } from "effect";
import { SqlClient } from "effect/sql";
import { describe, expect } from "vitest";
import { AgentStore } from "../src/agents/AgentStore.ts";
import { MailArrivals, type Arrival } from "../src/mail/MailArrivals.ts";
import { MailEvents } from "../src/mail/MailEvents.ts";
import { MailStore } from "../src/mail/MailStore.ts";
import { MailSync } from "../src/mail/MailSync.ts";
import { MailDelivery } from "../src/notifications/MailDelivery.ts";
import {
  type DeliveryAgent,
  type DeliveryHarness,
  type DeliveryServices,
  askApproval,
  deliveryAgent,
  emailsOf,
  jane,
  john,
  news,
  newsletters,
  runIdsOf,
  settle,
  shop,
  withDelivery,
} from "./support/delivery.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, input } from "./support/mailClient.ts";
import { call, connect } from "./support/mcpClient.ts";
import { makeTempHome } from "./support/testApp.ts";

type AlertStep = readonly ["NewMail" | "AlertWithdrawn", MessageId];

const alertSequence = (received: DeliveryHarness["received"]) =>
  received.flatMap((notification): ReadonlyArray<AlertStep> =>
    notification._tag === "NewMail"
      ? notification.messages.map((message) => ["NewMail", message.messageId] as const)
      : notification._tag === "AlertWithdrawn"
        ? notification.messageIds.map((messageId) => ["AlertWithdrawn", messageId] as const)
        : [],
  );

const withdrawn = (received: DeliveryHarness["received"]) =>
  alertSequence(received).flatMap(([tag, messageId]) =>
    tag === "AlertWithdrawn" ? [messageId] : [],
  );

const movedOf = (arrival: Arrival) => ({
  id: arrival.messageId!,
  mailboxId: arrival.mailboxId,
  messageIdHeader: arrival.messageIdHeader,
});

describe("the first experiment", () => {
  it.live(
    "never announces a newsletter its rule archives while it waits behind another run",
    () => {
      const agent = deliveryAgent({
        "News 1": { rule: newsletters.id },
        "This week in news": { rule: newsletters.id },
      });
      agent.gateRuns = true;
      return withDelivery(agent, (harness) =>
        Effect.gen(function* () {
          yield* harness.saveRules([newsletters]);
          const [first] = yield* harness.arrive([["News 1", { from: news }]]);
          const run = yield* harness.runTurn(1);
          expect(runIdsOf(run)).toEqual([first]);
          const [weekly] = yield* harness.arrive([["This week in news", { from: news }]]);
          const queued = yield* harness.arrivalWhen(weekly!, (entry) => entry.processing === "job");
          expect(queued).toMatchObject({ releasedAt: null, alert: "pending" });
          const thread = yield* harness.ruleThread(newsletters);
          expect(thread.queued.map((entry) => entry.jobId)).toEqual([queued.jobId]);

          yield* harness.archiveInRun(run);
          yield* agent.finishRun(1);
          const second = yield* harness.runTurn(2);
          expect(runIdsOf(second)).toEqual([weekly]);
          yield* harness.archiveInRun(second);
          yield* agent.finishRun(2);
          const done = yield* harness.arrivalWhen(weekly!, (entry) => entry.processing === "done");
          expect(done).toMatchObject({
            jobOutcome: "succeeded",
            releaseReason: "processed",
            alert: "quiet",
            quietReason: "moved",
            movedByJob: true,
          });
          yield* settle;
          expect(harness.announced()).toEqual([]);
        }),
      );
    },
    20_000,
  );

  it.live(
    "never lists the waiting newsletter in the Inbox or counts it as unread",
    () => {
      const agent = deliveryAgent({
        "News 1": { rule: newsletters.id },
        "This week in news": { rule: newsletters.id },
      });
      agent.gateRuns = true;
      return withDelivery(agent, (harness) =>
        Effect.gen(function* () {
          yield* harness.saveRules([newsletters]);
          const seen = new Set<string>();
          const counts = new Set<number>();
          const all = { _tag: "allInboxes" } as const;
          yield* Effect.gen(function* () {
            for (const message of (yield* harness.client["messages.list"]({
              scope: all,
              limit: 50,
            })).messages)
              seen.add(message.subject);
            const inbox = (yield* harness.client["mailboxes.list"]()).find(
              (mailbox) => mailbox.role === "inbox",
            );
            if (inbox !== undefined) counts.add(inbox.unread);
          }).pipe(Effect.orDie, Effect.repeat(Schedule.spaced("20 millis")), Effect.forkScoped);
          yield* harness.arrive([["News 1", { from: news }]]);
          const run = yield* harness.runTurn(1);
          const [weekly] = yield* harness.arrive([["This week in news", { from: news }]]);
          yield* harness.arrivalWhen(weekly!, (entry) => entry.processing === "job");
          const waiting = yield* harness.client["messages.list"]({ scope: all, limit: 50 });
          expect(waiting.pending?.count).toBe(2);
          yield* harness.archiveInRun(run);
          yield* agent.finishRun(1);
          const second = yield* harness.runTurn(2);
          yield* harness.archiveInRun(second);
          yield* agent.finishRun(2);
          yield* harness.arrivalWhen(weekly!, (entry) => entry.processing === "done");
          yield* settle;
          expect([...seen]).toEqual(["Already there"]);
          expect([...counts]).toEqual([1]);
          const after = yield* harness.client["messages.list"]({ scope: all, limit: 50 });
          expect(after.pending).toEqual({ count: 0, until: null, hold: null });
        }),
      );
    },
    20_000,
  );

  it.live(
    "shows no Sorting badge on the waiting newsletter and badges it only through Show",
    () => {
      const agent = deliveryAgent({
        "News 1": { rule: newsletters.id },
        "This week in news": { rule: newsletters.id },
      });
      agent.gateRuns = true;
      return withDelivery(agent, (harness) =>
        Effect.gen(function* () {
          yield* harness.saveRules([newsletters]);
          const all = { _tag: "allInboxes" } as const;
          yield* harness.arrive([["News 1", { from: news }]]);
          const run = yield* harness.runTurn(1);
          const [weekly] = yield* harness.arrive([["This week in news", { from: news }]]);
          yield* harness.arrivalWhen(weekly!, (entry) => entry.processing === "job");
          const hidden = yield* harness.client["messages.list"]({ scope: all, limit: 50 });
          expect(hidden.sorting).toEqual([]);
          expect(hidden.pending?.hold).toBe("busy");
          const shown = yield* harness.client["messages.list"]({
            scope: all,
            limit: 50,
            pending: "show",
          });
          expect(shown.sorting?.find((entry) => entry.messageId === weekly)).toEqual({
            messageId: weekly,
            hold: "busy",
          });
          yield* harness.archiveInRun(run);
          yield* agent.finishRun(1);
          const second = yield* harness.runTurn(2);
          yield* harness.archiveInRun(second);
          yield* agent.finishRun(2);
          yield* harness.arrivalWhen(weekly!, (entry) => entry.processing === "done");
          const after = yield* harness.client["messages.list"]({
            scope: all,
            limit: 50,
            pending: "show",
          });
          expect(after.sorting).toEqual([]);
          expect(after.messages.map((message) => message.subject)).toEqual(["Already there"]);
        }),
      );
    },
    20_000,
  );

  it.live(
    "releases a second message of the same sync without waiting for the rule",
    () => {
      const agent = deliveryAgent({
        "News 1": { rule: newsletters.id },
        "This week in news": { rule: newsletters.id },
        "Lunch on Friday?": { category: "reply" },
      });
      agent.gateRuns = true;
      return withDelivery(agent, (harness) =>
        Effect.gen(function* () {
          yield* harness.saveRules([newsletters]);
          yield* harness.arrive([["News 1", { from: news }]]);
          yield* harness.runTurn(1);
          const [weekly, lunch] = yield* harness.arrive([
            ["This week in news", { from: news }],
            ["Lunch on Friday?", { from: jane }],
          ]);
          const released = yield* harness.arrivalWhen(lunch!, (entry) => entry.alert !== "pending");
          expect(released).toMatchObject({
            processing: "done",
            releaseReason: "processed",
            alert: "announce",
          });
          yield* eventually(
            Effect.sync(() =>
              harness.announced().includes("Lunch on Friday?") ? true : undefined,
            ),
          );
          expect(yield* harness.arrivalOf(weekly!)).toMatchObject({
            processing: "job",
            releasedAt: null,
            alert: "pending",
          });
          expect(harness.announced()).toEqual(["Lunch on Friday?"]);
          yield* agent.finishRun(1);
          yield* agent.finishRun(2);
        }),
      );
    },
    20_000,
  );

  it.live(
    "keeps the run of a crash after rule selection and decides its alert once",
    () => {
      const home = makeTempHome();
      const fake = new FakeMailServer();
      fake.deliver("INBOX", "Already there", { from: jane });
      const agent = deliveryAgent({ "This week in news": { rule: newsletters.id } });
      return Effect.gen(function* () {
        const id = yield* withDelivery(
          agent,
          (harness) =>
            Effect.gen(function* () {
              yield* harness.saveRules([newsletters]);
              agent.gateRuns = true;
              const [weekly] = yield* harness.arrive([["This week in news", { from: news }]]);
              yield* harness.runTurn(1);
              yield* harness.arrivalWhen(weekly!, (entry) => entry.processing === "job");
              return weekly!;
            }),
          { fake, home },
        );
        yield* withDelivery(
          agent,
          (harness) =>
            Effect.gen(function* () {
              const again = yield* harness.runTurn(2);
              expect(runIdsOf(again)).toEqual([id]);
              expect(yield* harness.arrivalOf(id)).toMatchObject({
                processing: "job",
                releasedAt: null,
              });
              yield* harness.archiveInRun(again);
              yield* agent.finishRun(2);
              const done = yield* harness.arrivalWhen(id, (entry) => entry.processing === "done");
              expect(done).toMatchObject({ jobOutcome: "succeeded", quietReason: "moved" });
              yield* settle;
              expect(harness.announced()).toEqual([]);
            }),
          { fake, home, setup: false },
        );
      });
    },
    20_000,
  );

  it.live(
    "stays quiet about a message another mail app moved while it waited",
    () => {
      const agent = deliveryAgent({
        "News 1": { rule: newsletters.id },
        "This week in news": { rule: newsletters.id },
      });
      agent.gateRuns = true;
      return withDelivery(agent, (harness) =>
        Effect.gen(function* () {
          yield* harness.saveRules([newsletters]);
          yield* harness.arrive([["News 1", { from: news }]]);
          const run = yield* harness.runTurn(1);
          const [weekly] = yield* harness.arrive([["This week in news", { from: news }]]);
          yield* harness.arrivalWhen(weekly!, (entry) => entry.processing === "job");
          const inbox = harness.fake.folders.get("INBOX")!;
          const index = inbox.messages.findIndex(
            (message) => message.header.subject === "This week in news",
          );
          const [moved] = inbox.messages.splice(index, 1);
          const archive = harness.fake.folders.get("Archive")!;
          const uid = archive.nextUid++;
          archive.messages.push({ ...moved!, uid, header: { ...moved!.header, uid } });
          harness.fake.signal();
          yield* harness.archiveInRun(run);
          yield* agent.finishRun(1);
          const done = yield* harness.arrivalWhen(weekly!, (entry) => entry.processing === "done");
          expect(done).toMatchObject({
            jobOutcome: "skipped",
            releaseReason: "processed",
            alert: "quiet",
            quietReason: "moved",
            movedByJob: false,
          });
          yield* settle;
          expect(harness.announced()).toEqual([]);
        }),
      );
    },
    20_000,
  );

  it.live(
    "announces at the deadline once and stays quiet about the late result",
    () => {
      const agent = deliveryAgent({ "This week in news": { rule: newsletters.id } });
      agent.gateTriage = true;
      agent.gateRuns = true;
      return withDelivery(
        agent,
        (harness) =>
          Effect.gen(function* () {
            yield* harness.saveRules([newsletters]);
            const [weekly] = yield* harness.arrive([["This week in news", { from: news }]]);
            const released = yield* harness.arrivalWhen(
              weekly!,
              (entry) => entry.releasedAt !== null,
            );
            expect(released).toMatchObject({
              processing: "waiting",
              releaseReason: "deadline",
              hold: "busy",
              alert: "announce",
            });
            yield* harness.announcedNow(["This week in news"]);
            const changes = () =>
              harness.events.filter((event) => event._tag === "DeliveryChanged").length;
            const before = changes();

            yield* agent.openTriage(1);
            const run = yield* harness.runTurn(1);
            yield* harness.archiveInRun(run);
            yield* agent.finishRun(1);
            const done = yield* harness.arrivalWhen(
              weekly!,
              (entry) => entry.processing === "done",
            );
            expect(done).toMatchObject({
              jobOutcome: "succeeded",
              releaseReason: "deadline",
              alert: "announce",
              movedByJob: true,
            });
            expect(done.processedAt).not.toBeNull();
            yield* settle;
            expect(harness.announced()).toEqual(["This week in news"]);
            expect(alertSequence(harness.received)).toEqual([
              ["NewMail", weekly],
              ["AlertWithdrawn", weekly],
            ]);
            expect(changes()).toBe(before + 1);
          }),
        { app: { deliveryDeadline: "1500 millis" } },
      );
    },
    20_000,
  );

  it.live(
    "releases a message whose run the user stopped and does not start the run again",
    () => {
      const agent = deliveryAgent({ "This week in news": { rule: newsletters.id } });
      agent.gateRuns = true;
      return withDelivery(agent, (harness) =>
        Effect.gen(function* () {
          yield* harness.saveRules([newsletters]);
          const [weekly] = yield* harness.arrive([["This week in news", { from: news }]]);
          yield* harness.runTurn(1);
          const thread = yield* harness.ruleThread(newsletters);
          yield* harness.client["threads.interrupt"]({ threadId: thread.id });
          const done = yield* harness.arrivalWhen(weekly!, (entry) => entry.processing === "done");
          expect(done).toMatchObject({
            jobOutcome: "cancelled",
            releaseReason: "processed",
            alert: "announce",
          });
          yield* settle;
          expect(harness.announced()).toEqual(["This week in news"]);
          expect(agent.runTurns()).toHaveLength(1);
        }),
      );
    },
    20_000,
  );
});

const arrivalsNow = Effect.gen(function* () {
  return yield* (yield* MailArrivals).list();
});

describe("arrival records", () => {
  it.live("records new mail once and nothing of the first sync", () => {
    const fake = new FakeMailServer();
    for (let n = 0; n < 3; n++) fake.deliver("INBOX", `Before ${n}`, { from: jane });
    return withDelivery(
      deliveryAgent(),
      (harness) =>
        Effect.gen(function* () {
          expect(yield* arrivalsNow).toEqual([]);
          const [lunch] = yield* harness.arrive([["Lunch on Friday?", { from: jane }]]);
          const arrival = yield* harness.arrivalOf(lunch!);
          expect(arrival).toMatchObject({
            accountId: harness.accountId,
            mailboxId: harness.inboxId,
            uid: 4,
            messageIdHeader: "<4@example.com>",
            processing: "done",
            releaseReason: "immediate",
          });
          yield* harness.client["accounts.syncNow"]({ accountId: harness.accountId });
          yield* settle;
          expect(yield* arrivalsNow).toHaveLength(1);
          yield* harness.announcedNow(["Lunch on Friday?"]);
        }),
      { fake },
    );
  });

  it.live("records the first message into an empty inbox", () => {
    const fake = new FakeMailServer();
    return withDelivery(
      deliveryAgent(),
      (harness) =>
        Effect.gen(function* () {
          const [lunch] = yield* harness.arrive([["Lunch on Friday?", { from: jane }]]);
          expect(yield* harness.arrivalOf(lunch!)).toMatchObject({ uid: 1 });
          yield* harness.announcedNow(["Lunch on Friday?"]);
        }),
      { fake },
    );
  });

  it.live("records nothing for older history loaded for the user or a rule", () => {
    const fake = new FakeMailServer();
    for (let n = 0; n < 520; n++)
      fake.deliver("INBOX", `Old ${n}`, { from: jane, flags: { seen: n % 2 === 0 } });
    return withDelivery(
      deliveryAgent(),
      (harness) =>
        Effect.gen(function* () {
          const store = yield* MailStore;
          const sync = yield* MailSync;
          expect((yield* store.uidBounds(harness.inboxId)).min).toBe(21);
          yield* harness.client["messages.loadOlder"]({
            scope: { _tag: "mailbox", mailboxId: harness.inboxId },
          });
          yield* eventually(
            store
              .uidBounds(harness.inboxId)
              .pipe(Effect.map((bounds) => (bounds.min === 1 ? true : undefined))),
          );
          fake.deliver("INBOX", "Lunch on Friday?", { from: jane, date: new Date() });
          yield* sync.loadBackTo(harness.inboxId, "2020-01-01T00:00:00.000Z" as IsoDateTime);
          const arrivals = yield* arrivalsNow;
          expect(arrivals.map((arrival) => arrival.uid)).toEqual([521]);
          yield* settle;
          expect(harness.announced()).toEqual(["Lunch on Friday?"]);
        }),
      { fake },
    );
  });

  it.live(
    "releases pending arrivals of a rebuilt inbox quietly and records none of its mail",
    () => {
      const agent = deliveryAgent({ "This week in news": { rule: newsletters.id } });
      agent.gateTriage = true;
      return withDelivery(agent, (harness) =>
        Effect.gen(function* () {
          yield* harness.saveRules([newsletters]);
          const [weekly] = yield* harness.arrive([["This week in news", { from: news }]]);
          yield* harness.arrivalWhen(weekly!, (entry) => entry.processing === "waiting");
          harness.fake.folders.set("INBOX", {
            path: "INBOX",
            role: "inbox",
            uidValidity: "2",
            nextUid: 1,
            messages: [],
          });
          harness.fake.deliver("INBOX", "Restored", { from: jane, date: new Date() });
          yield* harness.client["accounts.syncNow"]({ accountId: harness.accountId });
          const reset = yield* harness.arrivalWhen(weekly!, (entry) => entry.releasedAt !== null);
          expect(reset).toMatchObject({
            releaseReason: "reset",
            alert: "quiet",
            quietReason: "reset",
          });
          yield* harness.idOf("Restored");
          expect(yield* arrivalsNow).toHaveLength(1);
          yield* agent.openTriage(1);
          yield* settle;
          expect(harness.announced()).toEqual([]);
        }),
      );
    },
    20_000,
  );

  it.live(
    "records mail moved back into the Inbox again and releases it as handled",
    () => {
      const agent = deliveryAgent({ "Lunch on Friday?": { category: "reply" } });
      return withDelivery(agent, (harness) =>
        Effect.gen(function* () {
          yield* harness.saveRules([newsletters]);
          const [lunch] = yield* harness.arrive([["Lunch on Friday?", { from: jane }]]);
          yield* harness.arrivalWhen(lunch!, (entry) => entry.processing === "done");
          expect(agent.triageTurns()).toHaveLength(1);
          const inbox = harness.fake.folders.get("INBOX")!;
          const index = inbox.messages.findIndex(
            (message) => message.header.subject === "Lunch on Friday?",
          );
          const [moved] = inbox.messages.splice(index, 1);
          const uid = inbox.nextUid++;
          inbox.messages.push({ ...moved!, uid, header: { ...moved!.header, uid } });
          harness.fake.signal();
          const arrivals = yield* MailArrivals;
          const back = yield* eventually(
            arrivals.list().pipe(
              Effect.map((all) => {
                const found = all.find((arrival) => arrival.uid === uid);
                return found?.processing === "done" ? found : undefined;
              }),
            ),
          );
          expect(back).toMatchObject({
            releaseReason: "processed",
            messageIdHeader: moved!.header.messageId,
          });
          yield* settle;
          expect(agent.triageTurns()).toHaveLength(1);
          expect(yield* arrivalsNow).toHaveLength(2);
        }),
      );
    },
    20_000,
  );

  it.live("keeps records of moved mail and removes them with their account", () => {
    return withDelivery(deliveryAgent(), (harness) =>
      Effect.gen(function* () {
        const [lunch] = yield* harness.arrive([["Lunch on Friday?", { from: jane }]]);
        yield* harness.arrivalOf(lunch!);
        yield* harness.client["messages.move"]({
          messageIds: [lunch!],
          target: { _tag: "role", role: "archive" },
        });
        expect(yield* arrivalsNow).toMatchObject([{ messageId: lunch }]);
        yield* harness.client["accounts.remove"]({ accountId: harness.accountId });
        expect(yield* arrivalsNow).toEqual([]);
      }),
    );
  });

  it.live(
    "lets only unread mail wait, and only while automatic triage is on with a covering rule or Smart",
    () => {
      const agent = deliveryAgent();
      agent.gateTriage = true;
      const elsewhere: MailRule = { ...newsletters, accountIds: ["other-account" as AccountId] };
      return withDelivery(agent, (harness) =>
        Effect.gen(function* () {
          const { client } = harness;
          const inserted = (subject: string, flags?: { readonly seen: boolean }) =>
            Effect.gen(function* () {
              const [id] = yield* harness.arrive([
                [subject, { from: jane, ...(flags === undefined ? {} : { flags }) }],
              ]);
              return yield* harness.arrivalOf(id!);
            });
          yield* client["settings.update"]({
            patch: { assistant: { rules: [newsletters] } },
          });
          expect((yield* inserted("Triage off")).releaseReason).toBe("immediate");
          yield* harness.saveRules([elsewhere]);
          expect((yield* inserted("Not covered, imbox")).releaseReason).toBe("immediate");
          yield* client["settings.update"]({ patch: { notifications: { newMail: "smart" } } });
          expect(yield* inserted("Smart")).toMatchObject({
            processing: "waiting",
            releasedAt: null,
          });
          yield* client["settings.update"]({ patch: { notifications: { newMail: "imbox" } } });
          yield* harness.saveRules([newsletters]);
          expect(yield* inserted("Covered")).toMatchObject({
            processing: "waiting",
            releasedAt: null,
          });
          expect(yield* inserted("Covered but read", { seen: true })).toMatchObject({
            processing: "done",
            releaseReason: "immediate",
          });
        }),
      );
    },
    20_000,
  );
});

describe("admission", () => {
  it.live(
    "releases mail no automation will move or label at once while a triage turn holds the lock",
    () => {
      const agent = deliveryAgent();
      agent.gateTriage = true;
      return withDelivery(agent, (harness) =>
        Effect.gen(function* () {
          const { client } = harness;
          const store = yield* MailStore;
          const delivery = yield* MailDelivery;
          yield* client["settings.update"]({ patch: { screener: { enabled: true } } });
          yield* client["screener.decide"]({ addresses: [shop.address], decision: "denied" });
          yield* store.markHandled(harness.accountId, ["<handled@example.com>"]);
          yield* harness.saveRules([newsletters]);
          const [blocker] = yield* harness.arrive([["Blocker", { from: john }]]);
          yield* eventually(
            Effect.sync(() => (agent.triageTurns().length === 1 ? true : undefined)),
          );
          const ids = yield* harness.arrive([
            ["Read elsewhere", { from: john, flags: { seen: true } }],
            ["Big sale", { from: shop }],
            ["Ancient", { from: john, date: new Date("2026-01-01T00:00:00.000Z") }],
            ["Handled before", { from: john, messageId: "<handled@example.com>" }],
            ["Keep me", { from: john }],
          ]);
          const released = yield* Effect.forEach(ids.slice(1, 4), (id) =>
            harness.arrivalWhen(id, (entry) => entry.releasedAt !== null),
          );
          for (const arrival of released)
            expect(arrival).toMatchObject({ processing: "done", releaseReason: "processed" });
          expect(yield* harness.arrivalOf(ids[0]!)).toMatchObject({
            processing: "done",
            releaseReason: "immediate",
          });
          expect(yield* harness.arrivalOf(ids[4]!)).toMatchObject({
            processing: "waiting",
            releasedAt: null,
          });
          expect(yield* harness.arrivalOf(blocker!)).toMatchObject({ processing: "waiting" });
          const turns = agent.agent.turns.length;
          const statuses = agent.agent.statusCalls;
          const again = yield* delivery
            .admit(harness.accountId, { hidden: new Set(), denied: new Set() })
            .pipe(Effect.timeout("1 second"));
          expect(again.accounts.size).toBe(0);
          expect(agent.agent.turns.length).toBe(turns);
          expect(agent.agent.statusCalls).toBe(statuses);
          expect(agent.triageTurns()).toHaveLength(1);

          yield* agent.openTriage(1);
          yield* agent.openTriage(2);
          yield* harness.arrivalWhen(ids[4]!, (entry) => entry.processing === "done");
          expect(
            agent.triageTurns().map((turn) => emailsOf(turn).map((email) => email.subject)),
          ).toEqual([["Blocker"], ["Keep me"]]);
        }),
      );
    },
    20_000,
  );

  it.live(
    "releases Smart mail that needs no label and Feed mail without a rule",
    () => {
      const agent = deliveryAgent();
      agent.gateTriage = true;
      return withDelivery(agent, (harness) =>
        Effect.gen(function* () {
          const { client } = harness;
          yield* client["senders.setDestination"]({
            addresses: [news.address],
            destination: "feed",
          });
          yield* client["senders.setNotify"]({ addresses: [shop.address], notify: "always" });
          yield* client["settings.update"]({ patch: { notifications: { newMail: "smart" } } });
          yield* harness.saveRules([]);
          const [lunch, weekly, sale] = yield* harness.arrive([
            ["Lunch on Friday?", { from: jane }],
            ["This week in news", { from: news }],
            ["Big sale", { from: shop }],
          ]);
          for (const id of [weekly!, sale!])
            expect(
              yield* harness.arrivalWhen(id, (entry) => entry.releasedAt !== null),
            ).toMatchObject({ releaseReason: "processed" });
          yield* harness.announcedNow(["Big sale"]);
          expect(yield* harness.arrivalOf(lunch!)).toMatchObject({ processing: "waiting" });
          yield* agent.openTriage(1);
          yield* harness.arrivalWhen(lunch!, (entry) => entry.processing === "done");
        }),
      );
    },
    20_000,
  );
});

describe("commit", () => {
  it.live(
    "moves arrivals to their job or releases them in the commit, reply mail with a queued draft included",
    () => {
      const agent = deliveryAgent({
        "This week in news": { rule: newsletters.id },
        "Can you send the slides?": { category: "reply" },
      });
      agent.gateRuns = true;
      return withDelivery(agent, (harness) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* harness.client["settings.update"]({ patch: { assistant: { autoDraft: true } } });
          yield* harness.saveRules([newsletters]);
          const [weekly, slides] = yield* harness.arrive([
            ["This week in news", { from: news }],
            ["Can you send the slides?", { from: jane }],
          ]);
          const job = yield* harness.arrivalWhen(weekly!, (entry) => entry.processing === "job");
          const reply = yield* harness.arrivalOf(slides!);
          expect(reply).toMatchObject({ processing: "done", releaseReason: "processed" });
          expect(reply.processedAt).toBe(reply.releasedAt);
          expect(job.releasedAt).toBeNull();
          expect(job.jobId).not.toBeNull();
          const rows = yield* sql<{ readonly draft_status: string | null }>`
            SELECT draft_status FROM reply_later WHERE subject = 'Can you send the slides?'
          `;
          expect(rows).toHaveLength(1);
          expect(["pending", "ready"]).toContain(rows[0]!.draft_status);
          yield* harness.announcedNow(["Can you send the slides?"]);
          yield* agent.finishRun(1);
        }),
      );
    },
    20_000,
  );

  it.live(
    "lets the first of admit and commit win and the other change nothing",
    () => {
      const agent = deliveryAgent({
        "First issue": { rule: newsletters.id },
        "Second issue": { rule: newsletters.id },
      });
      agent.gateTriage = true;
      agent.gateRuns = true;
      return withDelivery(agent, (harness) =>
        Effect.gen(function* () {
          const arrivals = yield* MailArrivals;
          yield* harness.saveRules([newsletters]);
          const [first] = yield* harness.arrive([["First issue", { from: news }]]);
          const admitted = yield* harness.arrivalOf(first!);
          yield* arrivals.admit([admitted.id]);
          const before = yield* harness.arrivalOf(first!);
          expect(before).toMatchObject({ processing: "done", releaseReason: "processed" });
          yield* agent.openTriage(1);
          yield* harness.runTurn(1);
          expect(yield* harness.arrivalOf(first!)).toEqual(before);

          const [second] = yield* harness.arrive([["Second issue", { from: news }]]);
          yield* agent.openTriage(2);
          const committed = yield* harness.arrivalWhen(
            second!,
            (entry) => entry.processing === "job",
          );
          const again = yield* arrivals.admit([committed.id]);
          expect(again.accounts.size).toBe(0);
          expect(yield* harness.arrivalOf(second!)).toEqual(committed);
          yield* agent.finishRun(1);
          yield* agent.finishRun(2);
        }),
      );
    },
    20_000,
  );
});

describe.concurrent("deadline", () => {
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

const newMailNotices = (received: DeliveryHarness["received"]) =>
  received.flatMap((notification) =>
    notification._tag === "NewMail"
      ? [notification.messages.map((message) => message.subject)]
      : [],
  );

describe("decideAlert", () => {
  it.live(
    "applies its checks in the design's order and announces one grouped NewMail per call",
    () => {
      const agent = deliveryAgent();
      agent.gateTriage = true;
      return withDelivery(agent, (harness) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const arrivals = yield* MailArrivals;
          yield* harness.client["senders.setNotify"]({
            addresses: [shop.address],
            notify: "never",
          });
          yield* harness.saveRules([newsletters]);
          yield* harness.arrive([["Blocker", { from: john }]]);
          yield* eventually(
            Effect.sync(() => (agent.triageTurns().length === 1 ? true : undefined)),
          );
          const copy = "<copy@example.com>";
          const ids = yield* harness.arrive([
            ["Stale and moved", { from: john }],
            ["Moved and read", { from: john }],
            ["Snoozed and read", { from: john }],
            ["Copy one", { from: jane, messageId: copy }],
            ["Read copy", { from: jane, messageId: copy }],
            ["Copy two", { from: jane, messageId: copy }],
            ["Quiet copy", { from: shop, messageId: copy }],
            ["Quiet sender", { from: shop }],
            ["Plain", { from: john }],
          ]);
          const records = yield* Effect.forEach(ids, (id) => harness.arrivalOf(id));
          expect(records.every((record) => record.releasedAt === null)).toBe(true);
          const [archive] = yield* sql<{ readonly id: string }>`
            SELECT id FROM mailboxes WHERE account_id = ${harness.accountId} AND role = 'archive'
          `;
          const at = new Date().toISOString();
          const old = new Date(Date.now() - 10 * 60 * 1000).toISOString();
          yield* sql`UPDATE mail_arrivals SET stored_at = ${old} WHERE id = ${records[0]!.id}`;
          yield* sql`UPDATE messages SET mailbox_id = ${archive!.id} WHERE ${sql.in("id", [ids[0]!, ids[1]!])}`;
          yield* sql`UPDATE messages SET seen = 1 WHERE ${sql.in("id", [ids[1]!, ids[2]!, ids[4]!])}`;
          yield* sql`
            INSERT INTO message_snoozes (message_id, until, created_at)
            VALUES (${ids[2]!}, ${new Date(Date.now() + 86_400_000).toISOString()}, ${at})
          `;
          yield* sql`UPDATE mail_arrivals SET deadline_at = ${at} WHERE ${sql.in(
            "id",
            records.map((record) => record.id),
          )}`;
          yield* arrivals.publish(
            yield* arrivals.releaseAtDeadline(
              records.map((record) => ({ id: record.id, hold: "busy" as const })),
            ),
          );
          const decided = yield* Effect.forEach(ids, (id) => harness.arrivalOf(id));
          expect(decided.map((record) => [record.alert, record.quietReason])).toEqual([
            ["quiet", "stale"],
            ["quiet", "moved"],
            ["quiet", "snoozed"],
            ["announce", null],
            ["quiet", "read"],
            ["quiet", "duplicate"],
            ["quiet", "duplicate"],
            ["quiet", "policy"],
            ["announce", null],
          ]);
          yield* harness.announcedNow(["Plain"]);
          yield* settle;
          expect(newMailNotices(harness.received)).toEqual([["Copy one", "Plain"]]);
          yield* agent.openTriage(1);
        }),
      );
    },
    20_000,
  );

  it.live(
    "announces a message that reached two accounts once",
    () =>
      withDelivery(deliveryAgent(), (harness) =>
        Effect.gen(function* () {
          const arrivals = yield* MailArrivals;
          yield* harness.client["accounts.addImap"]({ ...input, email: "sam@example.com" });
          yield* eventually(
            harness.client["accounts.list"]().pipe(
              Effect.map((accounts) =>
                accounts.length === 2 &&
                accounts.every(
                  (account) =>
                    account.syncStatus._tag === "idle" && account.syncStatus.lastSyncedAt !== null,
                )
                  ? true
                  : undefined,
              ),
            ),
          );
          harness.fake.deliver("INBOX", "Team update", {
            from: jane,
            date: new Date(),
            messageId: "<team@example.com>",
          });
          harness.fake.signal();
          const both = yield* eventually(
            arrivals
              .list()
              .pipe(
                Effect.map((all) =>
                  all.length === 2 && all.every((arrival) => arrival.alert !== "pending")
                    ? all
                    : undefined,
                ),
              ),
          );
          expect(both.map((arrival) => arrival.quietReason).toSorted()).toEqual([
            "duplicate",
            null,
          ]);
          yield* settle;
          expect(harness.announced()).toEqual(["Team update"]);
        }),
      ),
    20_000,
  );

  it.live(
    "asks for Smart labels while automatic triage is off and announces only what needs attention",
    () => {
      const agent = deliveryAgent({
        "Lunch on Friday?": { category: "reply" },
        "Big sale": { category: "promotions" },
      });
      agent.gateTriage = true;
      return withDelivery(agent, (harness) =>
        Effect.gen(function* () {
          yield* harness.client["settings.update"]({
            patch: { notifications: { newMail: "smart" } },
          });
          const [lunch, sale] = yield* harness.arrive([
            ["Lunch on Friday?", { from: jane }],
            ["Big sale", { from: shop }],
          ]);
          const pending = yield* harness.arrivalOf(lunch!);
          expect(pending).toMatchObject({
            processing: "done",
            releaseReason: "immediate",
            alert: "pending",
          });
          yield* eventually(
            Effect.sync(() => (agent.triageTurns().length === 1 ? true : undefined)),
          );
          yield* agent.openTriage(1);
          yield* harness.arrivalWhen(lunch!, (entry) => entry.alert === "announce");
          expect(
            yield* harness.arrivalWhen(sale!, (entry) => entry.alert !== "pending"),
          ).toMatchObject({ alert: "quiet", quietReason: "policy" });
          yield* settle;
          expect(newMailNotices(harness.received)).toEqual([["Lunch on Friday?"]]);
        }),
      );
    },
    20_000,
  );

  it("is the only writer of the alert column", () => {
    const root = fileURLToPath(new URL("../src", import.meta.url));
    const writers = readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts"))
      .flatMap((file) => {
        const text = readFileSync(join(root, file), "utf8");
        return [...text.matchAll(/UPDATE\s+mail_arrivals\s+SET([\s\S]*?)WHERE/g)]
          .filter((match) => /\balert\s*=/.test(match[1]!))
          .map((match) => ({ file, inside: insideDecideAlert(text, match.index) }));
      });
    expect(writers).toEqual([{ file: join("mail", "MailArrivals.ts"), inside: true }]);
  });
});

const insideDecideAlert = (text: string, index: number) => {
  const start = text.indexOf("const decideAlert = ");
  const end = text.indexOf("\n  });\n", start);
  return start !== -1 && index > start && index < end;
};

describe.concurrent("deadline worker", () => {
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

describe.concurrent("DeliveryChanged", () => {
  it.live(
    "follows a deadline release and a late result once each",
    () => {
      const agent = deliveryAgent({ "This week in news": { rule: newsletters.id } });
      agent.gateRuns = true;
      return withDelivery(
        agent,
        (harness) =>
          Effect.gen(function* () {
            const changes = () =>
              harness.events.filter((event) => event._tag === "DeliveryChanged").length;
            yield* harness.saveRules([newsletters]);
            const [weekly] = yield* harness.arrive([["This week in news", { from: news }]]);
            yield* harness.runTurn(1);
            const job = yield* harness.arrivalWhen(weekly!, (entry) => entry.processing === "job");
            const atCommit = changes();
            yield* harness.arrivalWhen(weekly!, (entry) => entry.releasedAt !== null);
            yield* settle;
            expect(changes()).toBe(atCommit + 1);
            yield* agent.finishRun(1);
            yield* harness.arrivalWhen(weekly!, (entry) => entry.processedAt !== null);
            yield* settle;
            expect(changes()).toBe(atCommit + 2);
            expect(job.releasedAt).toBeNull();
          }),
        { app: { deliveryDeadline: "2 seconds" } },
      );
    },
    20_000,
  );

  it.live(
    "does not wake automatic triage",
    () => {
      const agent = deliveryAgent();
      agent.agent.installed = false;
      return withDelivery(agent, (harness) =>
        Effect.gen(function* () {
          const events = yield* MailEvents;
          yield* harness.saveRules([newsletters]);
          const [lunch] = yield* harness.arrive([["Lunch on Friday?", { from: jane }]]);
          const store = yield* MailStore;
          yield* eventually(
            store
              .getBody(lunch!)
              .pipe(Effect.map((body) => (Option.isSome(body) ? true : undefined))),
          );
          yield* eventually(
            harness.client["environment.get"]().pipe(
              Effect.map((environment) =>
                environment.health.automation.state._tag === "held" ? true : undefined,
              ),
            ),
          );
          yield* settle;
          agent.agent.installed = true;
          yield* events.publish({ _tag: "DeliveryChanged", accountId: harness.accountId });
          yield* Effect.sleep("1 second");
          expect(agent.triageTurns()).toHaveLength(0);
          yield* events.publish({
            _tag: "MessagesChanged",
            accountId: harness.accountId,
            mailboxIds: [harness.inboxId],
          });
          yield* eventually(
            Effect.sync(() => (agent.triageTurns().length === 1 ? true : undefined)),
          );
        }),
      );
    },
    20_000,
  );
});

describe("messages.locate", () => {
  it.live(
    "finds a message still in the Inbox and says when it is gone",
    () =>
      withDelivery(deliveryAgent(), (harness) =>
        Effect.gen(function* () {
          const [lunch] = yield* harness.arrive([["Lunch on Friday?", { from: jane }]]);
          expect(yield* harness.client["messages.locate"]({ messageId: lunch! })).toEqual({
            _tag: "found",
            messageId: lunch,
          });
          const inbox = harness.fake.folders.get("INBOX")!;
          inbox.messages = inbox.messages.filter(
            (message) => message.header.subject !== "Lunch on Friday?",
          );
          yield* harness.client["accounts.syncNow"]({ accountId: harness.accountId });
          const store = yield* MailStore;
          yield* eventually(
            store
              .getMessage(lunch!)
              .pipe(Effect.map((message) => (Option.isNone(message) ? true : undefined))),
          );
          expect(yield* harness.client["messages.locate"]({ messageId: lunch! })).toEqual({
            _tag: "gone",
          });
        }),
      ),
    20_000,
  );

  it.live(
    "finds a message the user moved, with no rule name",
    () =>
      withDelivery(deliveryAgent(), (harness) =>
        Effect.gen(function* () {
          const [lunch] = yield* harness.arrive([["Lunch on Friday?", { from: jane }]]);
          yield* harness.client["messages.move"]({
            messageIds: [lunch!],
            target: { _tag: "role", role: "archive" },
          });
          const location = yield* harness.client["messages.locate"]({ messageId: lunch! });
          expect(location).toMatchObject({ _tag: "moved", mailboxName: "Archive", by: null });
          if (location._tag !== "moved") return;
          expect(location.messageId).not.toBe(lunch);
          const moved = yield* (yield* MailStore).getMessage(location.messageId);
          expect(Option.getOrThrow(moved).summary.subject).toBe("Lunch on Friday?");
        }),
      ),
    20_000,
  );

  it.live(
    "names the rule that moved a message after it was announced",
    () => {
      const agent = deliveryAgent({ "This week in news": { rule: newsletters.id } });
      agent.gateTriage = true;
      agent.gateRuns = true;
      return withDelivery(
        agent,
        (harness) =>
          Effect.gen(function* () {
            yield* harness.saveRules([newsletters]);
            const [weekly] = yield* harness.arrive([["This week in news", { from: news }]]);
            yield* harness.announcedNow(["This week in news"]);
            yield* agent.openTriage(1);
            const run = yield* harness.runTurn(1);
            yield* harness.archiveInRun(run);
            yield* agent.finishRun(1);
            yield* harness.arrivalWhen(weekly!, (entry) => entry.processing === "done");
            const location = yield* harness.client["messages.locate"]({ messageId: weekly! });
            expect(location).toMatchObject({
              _tag: "moved",
              mailboxName: "Archive",
              by: "Newsletters",
            });
            expect(harness.announced()).toEqual(["This week in news"]);
          }),
        { app: { deliveryDeadline: "1500 millis" } },
      );
    },
    20_000,
  );
});

describe("withdrawn alerts", () => {
  it.live(
    "sends no alert for a message its rule moves between the decision and the alert",
    () => {
      const agent = deliveryAgent({ "Lunch on Friday?": { category: "reply" } });
      agent.gateTriage = true;
      return withDelivery(agent, (harness) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const arrivals = yield* MailArrivals;
          yield* harness.client["settings.update"]({
            patch: { notifications: { newMail: "smart" } },
          });
          const [lunch] = yield* harness.arrive([["Lunch on Friday?", { from: jane }]]);
          const pending = yield* harness.arrivalWhen(
            lunch!,
            (entry) => entry.releaseReason === "immediate",
          );
          expect(pending.alert).toBe("pending");
          yield* eventually(
            Effect.sync(() => (agent.triageTurns().length === 1 ? true : undefined)),
          );
          yield* sql`UPDATE mail_arrivals SET job_id = 'job-rule' WHERE id = ${pending.id}`;
          const settled = yield* arrivals.decidePending([pending.id], { final: true });
          expect(settled.items.map((entry) => entry.item.subject)).toEqual(["Lunch on Friday?"]);
          yield* arrivals.markMovedByJob("job-rule", [movedOf(pending)]);
          yield* arrivals.publish(settled);
          yield* agent.openTriage(1);
          yield* settle;
          expect(harness.announced()).toEqual([]);
          expect(alertSequence(harness.received).every(([tag]) => tag !== "NewMail")).toBe(true);
          expect(yield* harness.arrivalOf(lunch!)).toMatchObject({
            alert: "announce",
            movedByJob: true,
          });
        }),
      );
    },
    20_000,
  );

  it.live(
    "withdraws nothing for a quiet arrival or for a move by another job",
    () =>
      withDelivery(deliveryAgent(), (harness) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const arrivals = yield* MailArrivals;
          yield* harness.client["senders.setNotify"]({
            addresses: [shop.address],
            notify: "never",
          });
          const [sale, lunch] = yield* harness.arrive([
            ["Big sale", { from: shop }],
            ["Lunch on Friday?", { from: jane }],
          ]);
          const quiet = yield* harness.arrivalWhen(sale!, (entry) => entry.alert !== "pending");
          const announced = yield* harness.arrivalWhen(
            lunch!,
            (entry) => entry.alert !== "pending",
          );
          expect([quiet.alert, announced.alert]).toEqual(["quiet", "announce"]);
          yield* harness.announcedNow(["Lunch on Friday?"]);
          yield* sql`UPDATE mail_arrivals SET job_id = 'job-rule'
            WHERE ${sql.in("id", [quiet.id, announced.id])}`;
          expect(yield* arrivals.markMovedByJob("job-other", [movedOf(announced)])).toEqual([]);
          expect(yield* arrivals.markMovedByJob("job-rule", [movedOf(quiet)])).toEqual([]);
          yield* settle;
          expect(withdrawn(harness.received)).toEqual([]);
          expect((yield* harness.arrivalOf(sale!)).movedByJob).toBe(true);
          expect((yield* harness.arrivalOf(lunch!)).movedByJob).toBe(false);
        }),
      ),
    20_000,
  );

  it.live(
    "withdraws the alert of an arrival found by its Message-ID header",
    () =>
      withDelivery(deliveryAgent(), (harness) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const arrivals = yield* MailArrivals;
          const header = "<lunch-friday@example.com>";
          const [lunch] = yield* harness.arrive([
            ["Lunch on Friday?", { from: jane, messageId: header }],
          ]);
          const announced = yield* harness.arrivalWhen(
            lunch!,
            (entry) => entry.alert === "announce",
          );
          yield* harness.announcedNow(["Lunch on Friday?"]);
          yield* sql`UPDATE mail_arrivals SET job_id = 'job-rule', message_id = 'm-before-resync'
            WHERE id = ${announced.id}`;
          const marked = yield* arrivals.markMovedByJob("job-rule", [
            { id: lunch!, mailboxId: harness.inboxId, messageIdHeader: header },
          ]);
          expect(marked.map((arrival) => arrival.id)).toEqual([announced.id]);
          expect(
            yield* arrivals.markMovedByJob("job-rule", [
              { id: lunch!, mailboxId: harness.inboxId, messageIdHeader: header },
            ]),
          ).toEqual([]);
          yield* settle;
          expect(alertSequence(harness.received)).toEqual([
            ["NewMail", lunch],
            ["AlertWithdrawn", lunch],
          ]);
        }),
      ),
    20_000,
  );

  it.live(
    "withdraws and counts the alert of a sender its rule screens out",
    () => {
      const agent = deliveryAgent({ "This week in news": { rule: newsletters.id } });
      agent.gateTriage = true;
      agent.gateRuns = true;
      return withDelivery(
        agent,
        (harness) =>
          Effect.gen(function* () {
            yield* harness.client["settings.update"]({
              patch: { screener: { enabled: true, moveScreenedOut: true } },
            });
            yield* harness.client["screener.decide"]({
              addresses: [news.address],
              decision: "allowed",
            });
            yield* harness.saveRules([newsletters]);
            const [weekly] = yield* harness.arrive([["This week in news", { from: news }]]);
            yield* harness.arrivalWhen(weekly!, (entry) => entry.alert === "announce");
            yield* harness.announcedNow(["This week in news"]);
            yield* agent.openTriage(1);
            const run = yield* harness.runTurn(1);
            if (run.mcp === null) return yield* Effect.die("no MCP endpoint");
            const mcp = yield* connect(run.mcp);
            const result = yield* call(mcp, "screen_sender", {
              address: news.address,
              decision: "deny",
            });
            expect(result.isError).toBe(false);
            yield* agent.finishRun(1);
            const done = yield* harness.arrivalWhen(
              weekly!,
              (entry) => entry.processing === "done",
            );
            expect(done).toMatchObject({ alert: "announce", movedByJob: true });
            yield* settle;
            expect(withdrawn(harness.received)).toEqual([weekly]);
            const health = yield* harness.client["environment.get"]();
            expect(health.health.delivery.week.movedAfterAlert).toBe(1);
          }).pipe(Effect.scoped, Effect.orDie),
        { app: { deliveryDeadline: "1500 millis" } },
      );
    },
    20_000,
  );
});
