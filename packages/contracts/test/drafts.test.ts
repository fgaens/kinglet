import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import type { IsoDateTime } from "../src/baseSchemas.ts";
import {
  DraftContent,
  DraftError,
  DraftSaveInput,
  DraftSaved,
  DraftSendError,
  DraftSendResult,
  DraftSummary,
  SavedDraft,
  draftMode,
  draftPreview,
} from "../src/drafts.ts";
import { DraftId, type AccountId, type MessageId } from "../src/ids.ts";
import { MailEvent } from "../src/mail.ts";

const id = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b" as DraftId;
const other = "0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d" as DraftId;
const at = "2026-12-19T14:32:05.000Z" as IsoDateTime;

const content: DraftContent = {
  accountId: "acc-1" as AccountId,
  to: "Bob Smith <bob@example.com>, carol@",
  cc: "",
  bcc: "",
  subject: "Re: Lunch on Friday?",
  text: "Friday works\n\nOn Tue, 01 Dec 2026 10:00:00 GMT, Bob Smith <bob@example.com> wrote:\n> Lunch?",
  replyToMessageId: "msg-1" as MessageId,
  replyHeaders: { messageIdHeader: "<lunch@example.com>", references: [] },
  followUpDays: 3,
};

const copy = { of: other, reason: "changed", on: "Home Mac", at } as const;

const roundTrip = <S extends Schema.Codec<unknown, unknown>>(schema: S, value: S["Type"]) => {
  const codec = Schema.fromJsonString(schema as Schema.Codec<S["Type"], unknown>);
  return Schema.decodeUnknownSync(codec)(Schema.encodeSync(codec)(value));
};

describe("draft schemas", () => {
  it("round-trips the content, a saved draft and the save answer", () => {
    expect(roundTrip(DraftContent, content)).toEqual(content);
    const saved: SavedDraft = {
      ...content,
      id,
      version: 3,
      updatedAt: at,
      updatedOn: "Jane's iPhone",
      copy,
      sendUncertain: true,
    };
    expect(roundTrip(SavedDraft, saved)).toEqual(saved);
    const answer: DraftSaved = { id, version: 1, updatedAt: at, copy: null };
    expect(roundTrip(DraftSaved, answer)).toEqual(answer);
    expect(roundTrip(DraftSaved, { ...answer, copy })).toEqual({ ...answer, copy });
  });

  it("round-trips a summary, a save request and a send result", () => {
    const summary: DraftSummary = {
      id,
      version: 2,
      accountId: content.accountId,
      to: content.to,
      subject: content.subject,
      preview: "Friday works",
      mode: "reply",
      replyTo: { messageId: "msg-1" as MessageId, messageIdHeader: "<lunch@example.com>" },
      updatedAt: at,
      updatedOn: "Jane's iPhone",
      copy: null,
      sendUncertain: false,
    };
    expect(roundTrip(DraftSummary, summary)).toEqual(summary);
    const input: DraftSaveInput = { id, baseVersion: 0, content };
    expect(roundTrip(DraftSaveInput, input)).toEqual(input);
    const sent: DraftSendResult = {
      id,
      result: { messageIdHeader: "<sent@example.com>", rejected: [] },
    };
    expect(roundTrip(DraftSendResult, sent)).toEqual(sent);
  });

  it("refuses a negative base version", () => {
    expect(() =>
      Schema.decodeUnknownSync(DraftSaveInput)({ id, baseVersion: -1, content }),
    ).toThrow();
  });

  it("round-trips the errors", () => {
    const error = new DraftError({ reason: "tooLarge", message: "too long" });
    const decoded = roundTrip(DraftError, error);
    expect(decoded).toBeInstanceOf(DraftError);
    expect(decoded.reason).toBe("tooLarge");
    const failed = new DraftSendError({
      reason: "uncertain",
      message: "Check Sent",
      invalid: [],
      saved: { id, version: 4, updatedAt: at, copy: null },
    });
    const back = roundTrip(DraftSendError, failed);
    expect(back).toBeInstanceOf(DraftSendError);
    expect(back.saved.version).toBe(4);
  });

  it("carries DraftsChanged on the mail events, with null once the draft ended", () => {
    for (const version of [3, null]) {
      const event: MailEvent = { _tag: "DraftsChanged", id, version };
      expect(roundTrip(MailEvent, event)).toEqual(event);
    }
  });
});

describe("DraftId", () => {
  it("accepts the UUID a client makes", () => {
    const made = crypto.randomUUID();
    expect(Schema.decodeUnknownSync(DraftId)(made)).toBe(made);
  });

  it("refuses anything else", () => {
    for (const value of ["", "draft-1", "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4", "../../etc"]) {
      expect(() => Schema.decodeUnknownSync(DraftId)(value)).toThrow();
    }
  });
});

describe("draftPreview", () => {
  it("stops at the first quoted line and drops its attribution", () => {
    expect(draftPreview(content.text)).toBe("Friday works");
  });

  it("joins the user's own lines and stops before a forwarded message", () => {
    const text =
      "Have a look.\n\nThanks!\n\n---------- Forwarded message ----------\nFrom: Bob\n\nBody";
    expect(draftPreview(text)).toBe("Have a look. Thanks!");
  });

  it("keeps a quote marker inside a line and cuts at 120 characters", () => {
    expect(draftPreview("a > b")).toBe("a > b");
    expect(draftPreview("x".repeat(200))).toHaveLength(120);
  });

  it("is empty when the text starts with the quote", () => {
    expect(draftPreview("> only a quote\n> more")).toBe("");
  });
});

describe("draftMode", () => {
  it("tells replies, forwards and new messages apart", () => {
    expect(draftMode(content)).toBe("reply");
    expect(draftMode({ replyToMessageId: null, subject: "Fwd: Lunch" })).toBe("forward");
    expect(draftMode({ replyToMessageId: null, subject: "Lunch" })).toBe("new");
  });
});
