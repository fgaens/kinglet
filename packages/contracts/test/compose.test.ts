import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { Draft } from "../src/compose.ts";
import type { AccountId, MessageId } from "../src/ids.ts";

const accountId = "acc-1" as AccountId;
const messageId = "msg-1" as MessageId;

const older: Draft = {
  accountId,
  to: [{ name: "Bob", address: "bob@example.com" }],
  cc: [],
  bcc: [],
  subject: "Re: Plans",
  text: "Noon works",
  replyToMessageId: messageId,
};

const reply: Draft = {
  ...older,
  replyHeaders: { messageIdHeader: "<a@example.com>", references: ["<r@example.com>"] },
};

const roundTrip = (value: Draft) => {
  const json = Schema.encodeSync(Schema.fromJsonString(Draft))(value);
  return Schema.decodeUnknownSync(Schema.fromJsonString(Draft))(json);
};

describe("Draft", () => {
  it("round-trips the reply headers", () => {
    expect(roundTrip(reply)).toEqual(reply);
  });

  it("round-trips reply headers of an original without a Message-ID", () => {
    const value = { ...reply, replyHeaders: { messageIdHeader: null, references: [] } };
    expect(roundTrip(value)).toEqual(value);
  });

  it("still decodes a draft without reply headers", () => {
    const decoded = Schema.decodeUnknownSync(Draft)(older);
    expect(decoded).toEqual(older);
    expect("replyHeaders" in decoded).toBe(false);
  });
});
