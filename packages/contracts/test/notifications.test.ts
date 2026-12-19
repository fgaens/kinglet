import { describe, expect, it } from "vitest";
import type { AccountId, MessageId, ThreadId } from "../src/ids.ts";
import { notificationContent, type NewMailItem } from "../src/notifications.ts";

const mail = (
  n: number,
  from: string,
  subject: string,
  reason: string | null = null,
): NewMailItem => ({
  messageId: `m${n}` as MessageId,
  accountId: "a1" as AccountId,
  from,
  subject,
  reason,
});

describe("notificationContent", () => {
  it("shows one notification per message up to three", () => {
    expect(
      notificationContent({
        _tag: "NewMail",
        messages: [mail(1, "Jane Doe", "Lunch"), mail(2, "John Roe", "")],
      }),
    ).toEqual([
      {
        tag: "message:m1",
        title: "Jane Doe",
        body: "Lunch",
        target: { _tag: "message", messageId: "m1" },
      },
      {
        tag: "message:m2",
        title: "John Roe",
        body: "(no subject)",
        target: { _tag: "message", messageId: "m2" },
      },
    ]);
  });

  it("adds the triage reason on a second line", () => {
    expect(
      notificationContent({
        _tag: "NewMail",
        messages: [mail(1, "Jane Doe", "Lunch", "Asks when you are free")],
      })[0]?.body,
    ).toBe("Lunch\nAsks when you are free");
  });

  it("collapses more than three messages", () => {
    const messages = [1, 2, 3, 4, 5].map((n) => mail(n, `Sender ${n}`, "Hi"));
    expect(notificationContent({ _tag: "NewMail", messages })).toEqual([
      {
        tag: "new-mail",
        title: "5 new messages",
        body: "Sender 1, Sender 2, Sender 3",
        target: { _tag: "inbox" },
      },
    ]);
  });

  it("describes assistant attention", () => {
    const base = {
      _tag: "ThreadAttention",
      threadId: "t1" as ThreadId,
      title: "Summarize unread",
      provider: "claude",
      message: null,
    } as const;
    expect(
      (["finished", "approval", "question", "failed"] as const).map(
        (reason) => notificationContent({ ...base, reason })[0]?.body,
      ),
    ).toEqual([
      "Claude replied",
      "Claude needs your approval",
      "Claude has a question",
      "Claude failed",
    ]);
    expect(
      notificationContent({
        ...base,
        provider: "codex",
        reason: "failed",
        message: "Rate limited",
      })[0],
    ).toEqual({
      tag: "thread:t1",
      title: "Summarize unread",
      body: "Codex failed: Rate limited",
      target: { _tag: "thread", threadId: "t1" },
    });
  });

  it("shows nothing for a withdrawn alert", () => {
    expect(
      notificationContent({ _tag: "AlertWithdrawn", messageIds: ["m1" as MessageId] }),
    ).toEqual([]);
  });
});
