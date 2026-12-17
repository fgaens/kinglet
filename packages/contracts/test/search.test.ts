import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { MessageListResult, MessageListScope, canSearchServer, searchWords } from "../src/mail.ts";

const decodeScope = Schema.decodeUnknownSync(MessageListScope);
const decodeResult = Schema.decodeUnknownSync(MessageListResult);

describe("search scope", () => {
  it("decodes a search with its place and filters", () => {
    const scope = decodeScope({
      _tag: "search",
      query: "invoice a|b",
      accountId: "a1",
      mailboxId: null,
      unread: true,
      attachments: false,
    });
    expect(scope).toEqual({
      _tag: "search",
      query: "invoice a|b",
      accountId: "a1",
      mailboxId: null,
      unread: true,
      attachments: false,
    });
  });

  it("rejects a search without its filters", () => {
    expect(() => decodeScope({ _tag: "search", query: "invoice" })).toThrow();
  });
});

describe("message list result", () => {
  it("decodes the state of the server search", () => {
    const result = decodeResult({
      messages: [],
      hasMoreLocal: false,
      hasMoreRemote: false,
      search: {
        status: "done",
        hasMore: true,
        failed: [{ accountId: "a1", email: "jane@example.com", message: "Unreachable" }],
      },
    });
    expect(result.search?.status).toBe("done");
    expect(result.search?.failed[0]?.email).toBe("jane@example.com");
  });

  it("still decodes a result without it", () => {
    const result = decodeResult({ messages: [], hasMoreLocal: true, hasMoreRemote: false });
    expect(result).toEqual({ messages: [], hasMoreLocal: true, hasMoreRemote: false });
    expect("search" in result).toBe(false);
  });
});

describe("searchWords", () => {
  it("splits on any whitespace", () => {
    expect(searchWords("  jane \t invoice\n")).toEqual(["jane", "invoice"]);
    expect(searchWords("   ")).toEqual([]);
  });

  it("allows the mail server from two characters", () => {
    expect(canSearchServer(" a ")).toBe(false);
    expect(canSearchServer("ab")).toBe(true);
    expect(canSearchServer("a b")).toBe(true);
  });
});
