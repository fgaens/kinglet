import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import type { IsoDateTime } from "../src/baseSchemas.ts";
import {
  DeliveryHealth,
  DeliveryHold,
  MessageLocation,
  PendingDelivery,
  SortingMessage,
} from "../src/delivery.ts";
import { EnvironmentHealth } from "../src/environment.ts";
import type { AccountId, MailboxId, MessageId } from "../src/ids.ts";
import { MailEvent, MessageListInput, MessageListResult } from "../src/mail.ts";
import { KingletRpcs } from "../src/rpc.ts";
import { RPC_ACCESS, rpcAccess } from "../src/rpcAccess.ts";

const roundTrip = <S extends Schema.Codec<unknown, unknown>>(schema: S, value: unknown) => {
  const json = Schema.fromJsonString(schema as Schema.Codec<S["Type"], unknown>);
  const encoded = Schema.encodeSync(json)(value as never);
  return Schema.decodeUnknownSync(json)(encoded);
};

const at = "2026-12-19T14:32:00.000Z" as IsoDateTime;
const lunch = "m-lunch" as MessageId;
const archive = "archive-1" as MailboxId;

describe("delivery contracts", () => {
  it("knows exactly the five holds", () => {
    expect(DeliveryHold.literals).toEqual([
      "noAgent",
      "usageLimit",
      "agentError",
      "approval",
      "busy",
    ]);
  });

  it("round-trips the list input with and without the pending mode", () => {
    const scope = { _tag: "mailbox" as const, mailboxId: "inbox-1" as MailboxId };
    for (const value of [
      { scope, limit: 50 },
      { scope, limit: 50, pending: "hide" },
      { scope: { _tag: "allInboxes" }, limit: 100, pending: "show" },
    ])
      expect(roundTrip(MessageListInput, value)).toEqual(value);
    expect(() => roundTrip(MessageListInput, { scope, limit: 50, pending: "all" })).toThrow();
  });

  it("round-trips a list result with pending and sorting", () => {
    const pending: PendingDelivery = { count: 2, until: at, hold: "usageLimit" };
    const sorting: ReadonlyArray<SortingMessage> = [
      { messageId: lunch, hold: null },
      { messageId: "m-news" as MessageId, hold: "approval" },
    ];
    const value = { messages: [], hasMoreLocal: false, hasMoreRemote: false, pending, sorting };
    expect(roundTrip(MessageListResult, value)).toEqual(value);
    const bare = { messages: [], hasMoreLocal: false, hasMoreRemote: false };
    expect(roundTrip(MessageListResult, bare)).toEqual(bare);
    expect(roundTrip(PendingDelivery, { count: 0, until: null, hold: null })).toEqual({
      count: 0,
      until: null,
      hold: null,
    });
    const paused = { count: 1, until: at, hold: "usageLimit", detail: "Weekly limit is 92% used" };
    expect(roundTrip(PendingDelivery, paused)).toEqual(paused);
  });

  it("round-trips DeliveryChanged as a mail event", () => {
    const event = { _tag: "DeliveryChanged", accountId: "a1" as AccountId };
    expect(roundTrip(MailEvent, event)).toEqual(event);
  });

  it("round-trips every message location", () => {
    for (const value of [
      { _tag: "found", messageId: lunch },
      {
        _tag: "moved",
        messageId: lunch,
        mailboxId: archive,
        mailboxName: "Archive",
        by: "Newsletters",
      },
      { _tag: "moved", messageId: lunch, mailboxId: archive, mailboxName: "Archive", by: null },
      { _tag: "gone" },
    ])
      expect(roundTrip(MessageLocation, value)).toEqual(value);
  });

  it("round-trips delivery health inside the environment health", () => {
    const delivery: DeliveryHealth = {
      pending: 2,
      sorting: 1,
      lastProcessedAt: at,
      week: { arrivals: 40, waited: 30, byDeadline: 3, movedAfterAlert: 1, medianSeconds: 12.5 },
    };
    expect(roundTrip(DeliveryHealth, delivery)).toEqual(delivery);
    const health = {
      status: "ok",
      autoTriage: true,
      accounts: [],
      agents: [],
      automation: { state: { _tag: "idle" }, lastTriageAt: null },
      delivery: {
        ...delivery,
        lastProcessedAt: null,
        week: { ...delivery.week, medianSeconds: null },
      },
    };
    expect(roundTrip(EnvironmentHealth, health)).toEqual(health);
  });

  it("round-trips the Paper Trail bundles request with and without pending mail", () => {
    const bundles = KingletRpcs.requests.get("senders.bundles");
    if (bundles === undefined) throw new Error("missing senders.bundles");
    for (const value of [
      { destination: "paperTrail" },
      { destination: "paperTrail", pending: "show" },
    ])
      expect(roundTrip(bundles.payloadSchema, value)).toEqual(value);
  });

  it("offers messages.locate to every device with the mail permission", () => {
    expect(KingletRpcs.requests.has("messages.locate")).toBe(true);
    expect(RPC_ACCESS["messages.locate"]).toBe("mail");
    expect(rpcAccess("messages.locate")).toBe("mail");
  });
});
