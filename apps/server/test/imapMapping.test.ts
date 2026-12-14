import type { FetchMessageObject } from "imapflow";
import { describe, expect, it } from "vitest";
import { toHeader, uidRanges } from "../src/mail/imap/ImapAdapter.ts";
import { BODY_BATCH_BYTES, BODY_BATCH_COUNT, bodyBatches } from "../src/mail/MailSync.ts";
import { makeSnippet } from "../src/mail/parseMessage.ts";
import type { MessageId } from "@kinglet/contracts";

const fetched = (envelopeDate: Date | undefined, internalDate: Date | string | undefined) =>
  ({
    uid: 7,
    seq: 1,
    envelope: envelopeDate === undefined ? {} : { date: envelopeDate },
    ...(internalDate === undefined ? {} : { internalDate }),
  }) as unknown as FetchMessageObject;

describe("toHeader", () => {
  it("falls back to the arrival date when the Date header cannot be read", () => {
    const header = toHeader(fetched(new Date("nonsense"), "2026-03-04T05:06:07.000Z"));
    expect(header.date.toISOString()).toBe("2026-03-04T05:06:07.000Z");
  });

  it("never yields an invalid date", () => {
    const header = toHeader(fetched(new Date("nonsense"), new Date("also nonsense")));
    expect(header.date.toISOString()).toBe("1970-01-01T00:00:00.000Z");
  });
});

describe("uidRanges", () => {
  it("splits long uid lists into bounded commands", () => {
    const uids = Array.from({ length: 1201 }, (_, index) => index + 1);
    const ranges = uidRanges(uids);
    expect(ranges.map((range) => range.split(",").length)).toEqual([500, 500, 201]);
    expect(uidRanges([])).toEqual([]);
  });
});

describe("bodyBatches", () => {
  const request = (uid: number, size: number) => ({ id: `m${uid}` as MessageId, uid, size });

  it("caps a batch by message count", () => {
    const batches = bodyBatches(
      Array.from({ length: BODY_BATCH_COUNT + 3 }, (_, index) => request(index, 10)),
    );
    expect(batches.map((batch) => batch.length)).toEqual([BODY_BATCH_COUNT, 3]);
  });

  it("caps a batch by size and fetches an oversized message alone", () => {
    const half = BODY_BATCH_BYTES / 2;
    const batches = bodyBatches([
      request(1, half),
      request(2, half),
      request(3, BODY_BATCH_BYTES * 2),
      request(4, 10),
    ]);
    expect(batches.map((batch) => batch.map((message) => message.uid))).toEqual([[1, 2], [3], [4]]);
  });
});

describe("makeSnippet", () => {
  it("stays fast on markup that never closes", () => {
    const started = performance.now();
    expect(makeSnippet(null, "<".repeat(1_000_000))).toBe("");
    expect(makeSnippet(null, "<style".repeat(200_000))).toBe("");
    expect(makeSnippet(null, `${"<style>a</style>".repeat(100_000)}tail`)).toBe("tail");
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("drops hidden elements and keeps visible text", () => {
    expect(
      makeSnippet(
        null,
        "<html><head><title>T</title><style>a{}</style></head><body><p>Hello</p><script>x<1</script>World</body></html>",
      ),
    ).toBe("Hello World");
  });
});
