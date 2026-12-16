import {
  RuleError,
  ruleCovers,
  type IsoDateTime,
  type MailRuleId,
  type MessageId,
  type RuleFolderScope,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Option, Stream } from "effect";
import { MailStore } from "../mail/MailStore.ts";
import { MailSync } from "../mail/MailSync.ts";
import { ServerSettingsStore } from "../settings/ServerSettings.ts";
import { AgentThreads } from "./AgentThreads.ts";
import { ruleNewMailText, ruleRunText, type RunFolder } from "./rulePrompt.ts";

const make = Effect.gen(function* () {
  const settings = yield* ServerSettingsStore;
  const store = yield* MailStore;
  const sync = yield* MailSync;
  const threads = yield* AgentThreads;

  const changes = yield* settings.subscribe;
  yield* threads.syncRules((yield* settings.get).assistant.rules);
  yield* changes.pipe(
    Stream.runForEach((next) => threads.syncRules(next.assistant.rules)),
    Effect.forkScoped,
  );
  const resumed = yield* threads.resumeInterrupted();
  yield* Effect.forEach(
    resumed,
    (threadId) =>
      threads
        .startQueued(threadId, { newMailOnly: false })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not start a queued rule run", cause),
          ),
        ),
    { discard: true },
  ).pipe(Effect.forkScoped);

  const folderOf = Effect.fn("MailRules.folderOf")(function* (
    mailboxId: RuleFolderScope["mailboxIds"][number],
  ) {
    const mailbox = yield* store.getMailbox(mailboxId);
    if (Option.isNone(mailbox))
      return yield* new RuleError({
        reason: "notFound",
        message: "A chosen folder no longer exists",
      });
    const account = yield* store.getAccount(mailbox.value.accountId);
    if (Option.isNone(account))
      return yield* new RuleError({
        reason: "notFound",
        message: "A chosen folder no longer exists",
      });
    const folder: RunFolder = {
      id: mailbox.value.id,
      name: mailbox.value.role === "inbox" ? "Inbox" : mailbox.value.name,
      accountName: account.value.displayName,
      accountEmail: account.value.email,
    };
    return { folder, accountId: account.value.id };
  });

  const run = Effect.fn("MailRules.run")(function* (ruleId: MailRuleId, input: RuleFolderScope) {
    const rule = (yield* settings.get).assistant.rules.find((entry) => entry.id === ruleId);
    if (rule === undefined)
      return yield* new RuleError({ reason: "notFound", message: "This rule no longer exists" });
    const scope: RuleFolderScope = {
      mailboxIds: input.mailboxIds,
      since: new Date(input.since).toISOString() as IsoDateTime,
    };
    const folders: Array<RunFolder> = [];
    for (const mailboxId of scope.mailboxIds) {
      const { folder, accountId } = yield* folderOf(mailboxId);
      if (!ruleCovers(rule, accountId)) {
        return yield* new RuleError({
          reason: "notCovered",
          message: `${rule.name} does not cover ${folder.accountEmail}. Choose folders of the accounts it covers, or edit the rule.`,
        });
      }
      folders.push(folder);
    }
    const statuses = yield* threads.providerStatuses;
    if (!statuses.some((status) => status.installed && status.authenticated)) {
      return yield* new RuleError({
        reason: "unavailable",
        message: "Sign in to Claude or Codex to run rules",
      });
    }
    for (const folder of folders) {
      yield* sync.loadBackTo(folder.id, scope.since).pipe(
        Effect.mapError(
          (error) =>
            new RuleError({
              reason: "loading",
              message: `Could not load ${folder.name} of ${folder.accountEmail}: ${error.message}`,
            }),
        ),
      );
    }
    const threadId = yield* threads
      .startRun({ run: { ruleId, scope }, text: ruleRunText(folders, scope.since) })
      .pipe(
        Effect.mapError(
          (error) =>
            new RuleError({
              reason: error.reason === "unavailable" ? "unavailable" : "notFound",
              message: error.message,
            }),
        ),
      );
    return { threadId };
  });

  const runOnNewMail = Effect.fn("MailRules.runOnNewMail")(function* (
    ruleId: MailRuleId,
    messageIds: ReadonlyArray<MessageId>,
  ) {
    const rule = (yield* settings.get).assistant.rules.find((entry) => entry.id === ruleId);
    if (rule === undefined || !rule.onNewMail || messageIds.length === 0) return;
    const order = new Map(messageIds.map((id, index) => [id, index] as const));
    const messages = (yield* store.getMessages(messageIds))
      .map((message) => message.summary)
      .toSorted((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    if (messages.length === 0) return;
    yield* threads.startRun({
      run: { ruleId, scope: { messageIds: messages.map((message) => message.id) } },
      text: ruleNewMailText(messages),
    });
  });

  return { run, runOnNewMail, resumeHeld: threads.resumeHeld() };
});

export class MailRules extends Context.Service<MailRules, Effect.Success<typeof make>>()(
  "kinglet/agents/MailRules",
) {
  static readonly layer = Layer.effect(MailRules, make);
}
