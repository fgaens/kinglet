import { Option, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { QueuedMessage, ThreadItem } from "../src/agents.ts";
import type { AccountId, MailboxId } from "../src/ids.ts";
import {
  MAIL_RULE_LIMIT,
  MAIL_RULE_NAME_MAX,
  MAIL_RULE_PROMPT_MAX,
  RULE_RUN_MESSAGE_MAX,
  RuleFolderScope,
  RuleScope,
  isMessageScope,
  coveredAccounts,
  ruleAccountsLabel,
  ruleCovers,
  ruleListProblem,
  type MailRule,
  type MailRuleId,
} from "../src/rules.ts";
import {
  DEFAULT_SERVER_SETTINGS,
  ServerSettings,
  ServerSettingsPatch,
  applySettingsPatch,
} from "../src/settings.ts";

const rule = (name: string, overrides: Partial<MailRule> = {}): MailRule => ({
  id: `rule-${name.toLowerCase()}` as MailRuleId,
  name,
  prompt: "Move newsletters to Trash.",
  accountIds: [],
  level: "cleanup",
  onNewMail: false,
  ...overrides,
});

const decodePatch = Schema.decodeUnknownOption(ServerSettingsPatch);
const rulesPatch = (rules: ReadonlyArray<unknown>) => ({ assistant: { rules } });

const icloud = { id: "icloud" as AccountId, email: "jane@example.com", displayName: "iCloud" };
const gmail = { id: "gmail" as AccountId, email: "jane.doe@example.com", displayName: "" };

describe("rules setting", () => {
  it("is an empty list by default", () => {
    expect(DEFAULT_SERVER_SETTINGS.assistant.rules).toEqual([]);
  });

  it("saves a rule and keeps the other assistant settings", () => {
    const before = applySettingsPatch(DEFAULT_SERVER_SETTINGS, {
      assistant: { instructions: "Answer in Dutch.", writingStyle: "- Short", autoTriage: true },
    });
    const next = applySettingsPatch(before, { assistant: { rules: [rule("Newsletters")] } });
    expect(next.assistant).toEqual({
      instructions: "Answer in Dutch.",
      writingStyle: "- Short",
      autoTriage: true,
      autoDraft: false,
      rules: [rule("Newsletters")],
    });
    expect(applySettingsPatch(next, { assistant: { autoDraft: true } }).assistant.rules).toEqual([
      rule("Newsletters"),
    ]);
  });

  it("replaces the whole list with a patch", () => {
    const two = applySettingsPatch(DEFAULT_SERVER_SETTINGS, {
      assistant: { rules: [rule("Newsletters"), rule("Requests")] },
    });
    const one = applySettingsPatch(two, { assistant: { rules: [rule("Requests")] } });
    expect(one.assistant.rules.map((entry) => entry.name)).toEqual(["Requests"]);
  });

  it("refuses a second rule with the same name, ignoring case", () => {
    expect(decodePatch(rulesPatch([rule("Newsletters"), rule("Requests")]))._tag).toBe("Some");
    expect(
      decodePatch(
        rulesPatch([rule("Newsletters"), rule("newsletters", { id: "other" as MailRuleId })]),
      )._tag,
    ).toBe("None");
    expect(
      ruleListProblem([rule("Newsletters"), rule("NEWSLETTERS", { id: "x" as MailRuleId })]),
    ).toBe('Another rule is already called "NEWSLETTERS"');
  });

  it("refuses the whole list when one rule breaks a limit", () => {
    const valid = rule("Newsletters");
    const withOne = (broken: Partial<MailRule>) =>
      decodePatch(rulesPatch([valid, rule("Requests", broken)]))._tag;
    expect(withOne({ name: "" })).toBe("None");
    expect(withOne({ name: " Requests" })).toBe("None");
    expect(withOne({ name: "a".repeat(MAIL_RULE_NAME_MAX) })).toBe("Some");
    expect(withOne({ name: "a".repeat(MAIL_RULE_NAME_MAX + 1) })).toBe("None");
    expect(withOne({ prompt: "" })).toBe("None");
    expect(withOne({ prompt: "a".repeat(MAIL_RULE_PROMPT_MAX) })).toBe("Some");
    expect(withOne({ prompt: "a".repeat(MAIL_RULE_PROMPT_MAX + 1) })).toBe("None");
    expect(withOne({ level: "send" as MailRule["level"] })).toBe("None");
    const many = Array.from({ length: MAIL_RULE_LIMIT + 1 }, (_, index) =>
      rule(`Rule ${index}`, { id: `rule-${index}` as MailRuleId }),
    );
    expect(decodePatch(rulesPatch(many.slice(0, MAIL_RULE_LIMIT)))._tag).toBe("Some");
    expect(decodePatch(rulesPatch(many))._tag).toBe("None");
  });

  it("reads a stored list and an older file without rules", () => {
    const decode = Schema.decodeUnknownSync(ServerSettings);
    expect(decode({ assistant: { autoTriage: true } }).assistant.rules).toEqual([]);
    expect(decode({ assistant: { rules: [rule("Newsletters")] } }).assistant.rules).toEqual([
      rule("Newsletters"),
    ]);
  });

  it("keeps rules saved before they could run on new mail off", () => {
    const { onNewMail: _, ...stored } = rule("Newsletters");
    const decode = Schema.decodeUnknownSync(ServerSettings);
    expect(decode({ assistant: { rules: [stored] } }).assistant.rules).toEqual([
      rule("Newsletters"),
    ]);
    expect(
      Option.getOrThrow(decodePatch(rulesPatch([stored]))).assistant?.rules?.[0]?.onNewMail,
    ).toBe(false);
    const on = rule("Newsletters", { onNewMail: true });
    expect(decode({ assistant: { rules: [on] } }).assistant.rules).toEqual([on]);
  });
});

describe("rule accounts", () => {
  it("covers every account with an empty list", () => {
    const all = rule("Newsletters");
    expect(ruleCovers(all, gmail.id)).toBe(true);
    expect(coveredAccounts(all, [icloud, gmail])).toEqual([icloud, gmail]);
    expect(ruleAccountsLabel(all, [icloud, gmail])).toBe("All accounts");
  });

  it("covers only the chosen accounts and ignores removed ones", () => {
    const some = rule("Newsletters", { accountIds: [icloud.id, "removed" as AccountId] });
    expect(ruleCovers(some, icloud.id)).toBe(true);
    expect(ruleCovers(some, gmail.id)).toBe(false);
    expect(ruleAccountsLabel(some, [icloud, gmail])).toBe("iCloud");
  });

  it("covers no account when all of its accounts were removed", () => {
    const orphan = rule("Newsletters", { accountIds: [gmail.id] });
    expect(coveredAccounts(orphan, [icloud])).toEqual([]);
    expect(ruleCovers(orphan, icloud.id)).toBe(false);
    expect(ruleAccountsLabel(orphan, [icloud])).toBe("No accounts");
  });
});

describe("rule runs", () => {
  const scope = { mailboxIds: ["archive" as MailboxId], since: "2026-01-01T00:00:00.000Z" };

  it("needs one to twenty distinct folders", () => {
    const decode = Schema.decodeUnknownOption(RuleFolderScope);
    expect(decode(scope)._tag).toBe("Some");
    expect(decode({ ...scope, mailboxIds: [] })._tag).toBe("None");
    expect(decode({ ...scope, mailboxIds: ["a", "a"] })._tag).toBe("None");
    expect(
      decode({ ...scope, mailboxIds: Array.from({ length: 21 }, (_, i) => `m${i}`) })._tag,
    ).toBe("None");
  });

  it("decodes stored messages and queues with and without a run", () => {
    const item = Schema.decodeUnknownSync(Schema.fromJsonString(ThreadItem));
    const queued = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(QueuedMessage)));
    const at = "2026-12-16T09:00:00.000Z";
    const plain = { _tag: "UserMessage", id: "i1", text: "Hi", createdAt: at };
    expect(item(JSON.stringify(plain))).toEqual(plain);
    const run = { ruleId: "rule-newsletters", scope };
    expect(item(JSON.stringify({ ...plain, run }))).toEqual({ ...plain, run });
    expect(queued(JSON.stringify([{ id: "q1", text: "Later", createdAt: at }]))).toEqual([
      { id: "q1", text: "Later", createdAt: at },
    ]);
    expect(queued(JSON.stringify([{ id: "q1", text: "Run", run, createdAt: at }]))).toEqual([
      { id: "q1", text: "Run", run, createdAt: at },
    ]);
  });

  it("decodes a run on a list of new messages", () => {
    const decode = Schema.decodeUnknownOption(RuleScope);
    const messages = { messageIds: ["m1", "m2"] };
    expect(decode(messages)).toEqual(Option.some(messages));
    expect(isMessageScope(Option.getOrThrow(decode(messages)))).toBe(true);
    expect(isMessageScope(Option.getOrThrow(decode(scope)))).toBe(false);
    expect(decode({ messageIds: [] })._tag).toBe("None");
    expect(decode({ messageIds: ["m1", "m1"] })._tag).toBe("None");
    expect(
      decode({
        messageIds: Array.from({ length: RULE_RUN_MESSAGE_MAX + 1 }, (_, i) => `m${i}`),
      })._tag,
    ).toBe("None");
    const item = Schema.decodeUnknownSync(Schema.fromJsonString(ThreadItem));
    const run = { ruleId: "rule-newsletters", scope: messages };
    const message = {
      _tag: "UserMessage",
      id: "i2",
      text: "Run on new mail",
      run,
      createdAt: "2026-12-16T09:00:00.000Z",
    };
    expect(item(JSON.stringify(message))).toEqual(message);
  });
});
