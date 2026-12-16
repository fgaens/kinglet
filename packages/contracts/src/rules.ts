import { Effect } from "effect";
import * as Schema from "effect/Schema";
import { AccessLevel } from "./agentAccess.ts";
import { IsoDateTime } from "./baseSchemas.ts";
import { AccountId, MailboxId, MessageId, ThreadId } from "./ids.ts";

export const MAIL_RULE_LIMIT = 20;
export const MAIL_RULE_NAME_MAX = 80;
export const MAIL_RULE_PROMPT_MAX = 2000;
export const RULE_RUN_FOLDER_MAX = 20;
export const RULE_RUN_MESSAGE_MAX = 40;

export const MailRuleId = Schema.String.pipe(Schema.brand("MailRuleId"));
export type MailRuleId = typeof MailRuleId.Type;

export const MailRule = Schema.Struct({
  id: MailRuleId,
  name: Schema.String.check(
    Schema.isTrimmed(),
    Schema.isMinLength(1),
    Schema.isMaxLength(MAIL_RULE_NAME_MAX),
  ),
  prompt: Schema.String.check(
    Schema.isTrimmed(),
    Schema.isMinLength(1),
    Schema.isMaxLength(MAIL_RULE_PROMPT_MAX),
  ),
  accountIds: Schema.Array(AccountId),
  level: AccessLevel,
  onNewMail: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
});
export type MailRule = typeof MailRule.Type;

export const ruleNameKey = (name: string) => name.trim().toLocaleLowerCase();

export const ruleListProblem = (rules: ReadonlyArray<Pick<MailRule, "id" | "name">>) => {
  if (rules.length > MAIL_RULE_LIMIT) return `Kinglet keeps at most ${MAIL_RULE_LIMIT} rules`;
  const names = new Set<string>();
  const ids = new Set<string>();
  for (const rule of rules) {
    if (ids.has(rule.id)) return "Two rules have the same id";
    ids.add(rule.id);
    const key = ruleNameKey(rule.name);
    if (names.has(key)) return `Another rule is already called "${rule.name.trim()}"`;
    names.add(key);
  }
  return null;
};

export const MailRules = Schema.Array(MailRule).check(
  Schema.makeFilter((rules) => {
    const problem = ruleListProblem(rules);
    return problem === null ? undefined : problem;
  }),
);

export const coveredAccounts = <A extends { readonly id: AccountId }>(
  rule: Pick<MailRule, "accountIds">,
  accounts: ReadonlyArray<A>,
) =>
  rule.accountIds.length === 0
    ? accounts
    : accounts.filter((account) => rule.accountIds.includes(account.id));

export const ruleCovers = (rule: Pick<MailRule, "accountIds">, accountId: AccountId) =>
  rule.accountIds.length === 0 || rule.accountIds.includes(accountId);

export const ruleAccountsLabel = (
  rule: Pick<MailRule, "accountIds">,
  accounts: ReadonlyArray<{
    readonly id: AccountId;
    readonly email: string;
    readonly displayName: string;
  }>,
) => {
  if (rule.accountIds.length === 0) return "All accounts";
  const covered = coveredAccounts(rule, accounts);
  if (covered.length === 0) return "No accounts";
  return covered.map((account) => account.displayName || account.email).join(", ");
};

export const RULE_LEVEL_HINTS: Record<AccessLevel, string> = {
  read: "Searches and reads mail and reports what it found. Changes nothing.",
  triage:
    "Also marks, flags, archives and moves mail except to Trash, screens senders and manages Reply Later and Waiting.",
  cleanup: "Also moves mail to Trash and unsubscribes from mailing lists with a one-click request.",
};

export const RULE_NEVER_SENDS =
  "A rule never sends mail or asks you anything: it leaves mail to answer in Reply Later or Waiting, and you send it.";

export const RuleFolderScope = Schema.Struct({
  mailboxIds: Schema.Array(MailboxId).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(RULE_RUN_FOLDER_MAX),
    Schema.isUnique(),
  ),
  since: IsoDateTime.check(
    Schema.makeFilter((value) => !Number.isNaN(Date.parse(value)) || "Expected a date"),
  ),
});
export type RuleFolderScope = typeof RuleFolderScope.Type;

export const RuleMessageScope = Schema.Struct({
  messageIds: Schema.Array(MessageId).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(RULE_RUN_MESSAGE_MAX),
    Schema.isUnique(),
  ),
});
export type RuleMessageScope = typeof RuleMessageScope.Type;

export const RuleScope = Schema.Union([RuleFolderScope, RuleMessageScope]);
export type RuleScope = typeof RuleScope.Type;

export const isMessageScope = (scope: RuleScope): scope is RuleMessageScope =>
  "messageIds" in scope;

export const RuleRun = Schema.Struct({
  ruleId: MailRuleId,
  scope: RuleScope,
});
export type RuleRun = typeof RuleRun.Type;

export const isNewMailRun = (run: RuleRun | undefined) =>
  run !== undefined && isMessageScope(run.scope);

export const RuleRunResult = Schema.Struct({ threadId: ThreadId });
export type RuleRunResult = typeof RuleRunResult.Type;

export class RuleError extends Schema.TaggedError<RuleError>()("RuleError", {
  reason: Schema.Literals(["notFound", "notCovered", "unavailable", "loading"]),
  message: Schema.String,
}) {}

export const formatRunDate = (since: string) =>
  new Date(since).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
