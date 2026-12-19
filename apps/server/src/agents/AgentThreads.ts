import {
  AgentError,
  automationPause,
  isMessageScope,
  isNewMailRun,
  ruleCovers,
  toolLabel,
  type AgentProviderKind,
  type AgentQuestion,
  type ApprovalDecision,
  type CreateThreadInput,
  type MailRule,
  type QueuedMessage,
  type MessageId,
  type RuleRun,
  type RunOutcome,
  type ThreadDetail,
  type ThreadId,
  type ThreadItem,
  type ThreadItemId,
  type ThreadStatus,
  type QuestionAnswers,
} from "@kinglet/contracts";
import {
  Cause,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  FiberMap,
  Layer,
  Option,
  PubSub,
  Semaphore,
  Stream,
} from "effect";
import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import { ServerConfig } from "../config/ServerConfig.ts";
import { ShutdownSignal } from "../config/ShutdownSignal.ts";
import { MailStore } from "../mail/MailStore.ts";
import { ServerSettingsStore } from "../settings/ServerSettings.ts";
import { AgentEvents } from "./AgentEvents.ts";
import { AgentMcp } from "./AgentMcp.ts";
import type { ApprovalRequest, RuntimeEvent } from "./AgentProvider.ts";
import { AgentProviders } from "./AgentProviders.ts";
import { AgentUsage } from "./AgentUsage.ts";
import { AgentStore, newItemId, now, type StoredThread } from "./AgentStore.ts";
import { accumulateUsage } from "./threadUsage.ts";
import {
  ruleNewMailText,
  runMailPrompt,
  withRuleRun,
  type RunFolder,
  type RunMail,
  type RunMessage,
} from "./rulePrompt.ts";
import {
  conversationHistory,
  messageContext,
  systemPrompt,
  threadTitle,
  withInstructions,
  withWritingStyle,
} from "./prompts.ts";

export interface FailedRun {
  readonly threadId: ThreadId;
  readonly message: string;
}

export interface EndedRun {
  readonly jobId: string;
  readonly threadId: ThreadId;
  readonly outcome: RunOutcome;
}

interface PendingApproval {
  readonly threadId: ThreadId;
  readonly item: Extract<ThreadItem, { _tag: "Approval" }>;
  readonly deferred: Deferred.Deferred<ApprovalDecision>;
}

interface PendingQuestion {
  readonly threadId: ThreadId;
  readonly item: Extract<ThreadItem, { _tag: "Question" }>;
  readonly deferred: Deferred.Deferred<QuestionAnswers | null>;
}

interface ReadyRun {
  readonly run: RuleRun;
  readonly rule: MailRule;
  readonly mail: RunMail;
}

interface Turn {
  readonly text: string;
  readonly run: ReadyRun | null;
  readonly jobId: string | null;
}

interface Skipped {
  readonly _tag: "skipped";
  readonly reason: string;
  readonly ruleGone: boolean;
}

type Prepared = { readonly _tag: "ready"; readonly turn: Turn } | Skipped;

type CheckedRun = { readonly _tag: "ready"; readonly run: ReadyRun } | Skipped;

const ready = (turn: Turn): Prepared => ({ _tag: "ready", turn });

const readyRun = (run: ReadyRun): CheckedRun => ({ _tag: "ready", run });

const skipped = (reason: string, ruleGone = false): Skipped => ({
  _tag: "skipped",
  reason,
  ruleGone,
});

export const TOOL_OUTPUT_MAX = 8_000;

export const clipToolOutput = (output: string) =>
  output.length <= TOOL_OUTPUT_MAX
    ? output
    : `${output.slice(0, TOOL_OUTPUT_MAX)}\n… ${(output.length - TOOL_OUTPUT_MAX).toLocaleString("en-US")} more characters not shown`;

const notFound = () => new AgentError({ reason: "notFound", message: "Thread not found" });

const senderLabel = (from: ReadonlyArray<{ readonly name: string; readonly address: string }>) => {
  const first = from[0];
  if (first === undefined) return "(unknown)";
  return first.name.trim() === "" ? first.address : `${first.name} <${first.address}>`;
};

const make = Effect.gen(function* () {
  const store = yield* AgentStore;
  const providers = yield* AgentProviders;
  const events = yield* AgentEvents;
  const mail = yield* MailStore;
  const config = yield* ServerConfig;
  const mcp = yield* AgentMcp;
  const usage = yield* AgentUsage;
  const settings = yield* ServerSettingsStore;
  const running = yield* FiberMap.make<ThreadId>();
  const shutdown = { closing: false };
  const signal = yield* ShutdownSignal;
  const failedRuns = yield* PubSub.unbounded<FailedRun>();
  const endedRuns = yield* PubSub.unbounded<EndedRun>();
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      shutdown.closing = true;
    }),
  );
  const approvals = new Map<ThreadItemId, PendingApproval>();
  const questions = new Map<ThreadItemId, PendingQuestion>();
  const streamingText = new Map<ThreadItemId, string>();

  const workspace = NodePath.join(config.homeDir, "agent-workspace");
  yield* Effect.sync(() => NodeFs.mkdirSync(workspace, { recursive: true, mode: 0o700 }));
  const interrupted = [...(yield* store.recoverInterrupted)];

  const changed = (threadId: ThreadId) => events.publish({ _tag: "ThreadChanged", threadId });

  const requireThread = (threadId: ThreadId) =>
    store
      .getThread(threadId)
      .pipe(
        Effect.flatMap(
          Option.match({ onNone: () => Effect.fail(notFound()), onSome: Effect.succeed }),
        ),
      );

  const providerStatuses = Effect.forEach(providers.all, (adapter) => adapter.status, {
    concurrency: "unbounded",
  });

  const requireAvailable = (kind: CreateThreadInput["provider"]) =>
    Effect.gen(function* () {
      const status = yield* providers.forKind(kind).status;
      if (!status.installed || !status.authenticated) {
        return yield* new AgentError({
          reason: "unavailable",
          message: status.message ?? `${status.label} is not available`,
        });
      }
    });

  const put = (threadId: ThreadId, item: ThreadItem) =>
    store.putItem(threadId, item).pipe(Effect.andThen(changed(threadId)));

  const requestApproval = (threadId: ThreadId) => (request: ApprovalRequest) =>
    Effect.gen(function* () {
      const item = {
        _tag: "Approval" as const,
        id: newItemId(),
        toolName: request.toolName,
        detail: request.detail,
        status: "pending" as const,
        createdAt: now(),
      };
      const deferred = yield* Deferred.make<ApprovalDecision>();
      approvals.set(item.id, { threadId, item, deferred });
      yield* put(threadId, item);
      yield* store.setStatus(threadId, { _tag: "awaitingApproval" });
      yield* events.publish({ _tag: "ThreadsChanged" });
      const decision = yield* Deferred.await(deferred).pipe(
        Effect.ensuring(Effect.sync(() => approvals.delete(item.id))),
      );
      yield* put(threadId, { ...item, status: decision === "approve" ? "approved" : "declined" });
      yield* resumeRunning(threadId, "awaitingApproval");
      return decision;
    });

  const approve = (threadId: ThreadId, request: ApprovalRequest) =>
    Effect.gen(function* () {
      const stored = yield* requireThread(threadId);
      if (stored.thread.mode === "full-access") return "approve" as const;
      return yield* requestApproval(threadId)(request);
    });

  const resumeRunning = (threadId: ThreadId, waiting: "awaitingApproval" | "awaitingAnswer") =>
    Effect.gen(function* () {
      const current = yield* store.getThread(threadId);
      if (Option.isSome(current) && current.value.thread.status._tag === waiting) {
        yield* store.setStatus(threadId, { _tag: "running" });
        yield* events.publish({ _tag: "ThreadsChanged" });
      }
    });

  const ask = (threadId: ThreadId, asked: ReadonlyArray<AgentQuestion>) =>
    Effect.gen(function* () {
      yield* requireThread(threadId);
      const item = {
        _tag: "Question" as const,
        id: newItemId(),
        questions: asked,
        status: "pending" as const,
        answers: null,
        createdAt: now(),
      };
      const deferred = yield* Deferred.make<QuestionAnswers | null>();
      questions.set(item.id, { threadId, item, deferred });
      yield* put(threadId, item);
      yield* store.setStatus(threadId, { _tag: "awaitingAnswer" });
      yield* events.publish({ _tag: "ThreadsChanged" });
      const answers = yield* Deferred.await(deferred).pipe(
        Effect.ensuring(Effect.sync(() => questions.delete(item.id))),
      );
      yield* put(threadId, {
        ...item,
        status: answers === null ? "skipped" : "answered",
        answers,
      });
      yield* resumeRunning(threadId, "awaitingAnswer");
      return answers;
    });

  const turnLock = Semaphore.makeUnsafe(1);

  const busy = (stored: StoredThread) => {
    const tag = stored.thread.status._tag;
    return tag === "running" || tag === "awaitingApproval" || tag === "awaitingAnswer";
  };

  const userMessage = (turn: Turn): ThreadItem => ({
    _tag: "UserMessage",
    id: newItemId(),
    text: turn.text,
    ...(turn.run === null ? {} : { run: turn.run.run }),
    ...(turn.jobId === null ? {} : { jobId: turn.jobId }),
    createdAt: now(),
  });

  const recordUserMessage = (threadId: ThreadId, turn: Turn) =>
    store.putItem(threadId, userMessage(turn));

  const runEnded = (threadId: ThreadId, jobId: string, outcome: RunOutcome) =>
    PubSub.publish(endedRuns, { jobId, threadId, outcome }).pipe(Effect.asVoid);

  const endRun = (
    threadId: ThreadId,
    outcome: "succeeded" | "failed" | "cancelled",
    turn: Turn | null,
  ) =>
    Effect.gen(function* () {
      if (turn !== null && turn.jobId === null) return;
      const last = (yield* store.listItems(threadId)).findLast(
        (item) => item._tag === "UserMessage",
      );
      if (last?._tag !== "UserMessage" || last.jobId === undefined || last.outcome !== undefined)
        return;
      if (turn !== null && last.jobId !== turn.jobId) return;
      yield* store.putItem(threadId, { ...last, outcome });
      yield* runEnded(threadId, last.jobId, outcome);
    });

  const usable = (status: { readonly installed: boolean; readonly authenticated: boolean }) =>
    status.installed && status.authenticated;

  const pausedFor = (provider: AgentProviderKind) =>
    usage.snapshot.pipe(
      Effect.map((snapshot) =>
        automationPause(
          snapshot.find((entry) => entry.provider === provider)?.windows ?? [],
          new Date(),
        ),
      ),
    );

  const runMessages = (rule: MailRule, messageIds: ReadonlyArray<MessageId>) =>
    Effect.gen(function* () {
      const order = new Map(messageIds.map((id, index) => [id, index] as const));
      const found = (yield* mail.getMessages(messageIds)).toSorted(
        (a, b) => (order.get(a.summary.id) ?? 0) - (order.get(b.summary.id) ?? 0),
      );
      if (found.length === 0) return skipped("its messages are gone");
      const messages: Array<RunMessage> = [];
      for (const message of found) {
        const account = yield* mail.getAccount(message.summary.accountId);
        if (Option.isNone(account)) return skipped("its messages are gone");
        if (!ruleCovers(rule, account.value.id))
          return skipped(`${rule.name} no longer covers ${account.value.email}`);
        messages.push({
          id: message.summary.id,
          from: senderLabel(message.summary.from),
          subject: message.summary.subject,
          date: message.summary.date,
          accountEmail: account.value.email,
        });
      }
      return messages;
    });

  const runSenders = (scope: RuleRun["scope"]) =>
    isMessageScope(scope)
      ? mail.sendersAmong(scope.messageIds)
      : mail.sendersIn(scope.mailboxIds, new Date(scope.since).toISOString());

  const checkRun = (run: RuleRun) =>
    Effect.gen(function* () {
      const rule = (yield* settings.get).assistant.rules.find((entry) => entry.id === run.ruleId);
      if (rule === undefined) return skipped("the rule was deleted", true);
      if (isMessageScope(run.scope)) {
        const messages = yield* runMessages(rule, run.scope.messageIds);
        if (!Array.isArray(messages)) return messages;
        return readyRun({ run, rule, mail: { _tag: "messages", messages } });
      }
      const folders: Array<RunFolder> = [];
      for (const mailboxId of run.scope.mailboxIds) {
        const mailbox = yield* mail.getMailbox(mailboxId);
        const account = Option.isNone(mailbox)
          ? Option.none()
          : yield* mail.getAccount(mailbox.value.accountId);
        if (Option.isNone(mailbox) || Option.isNone(account))
          return skipped("one of its folders no longer exists");
        if (!ruleCovers(rule, account.value.id))
          return skipped(`${rule.name} no longer covers ${account.value.email}`);
        folders.push({
          id: mailbox.value.id,
          name: mailbox.value.name,
          accountName: account.value.displayName,
          accountEmail: account.value.email,
        });
      }
      return readyRun({
        run,
        rule,
        mail: { _tag: "folders", folders, since: run.scope.since },
      });
    });

  const prepare = (message: {
    readonly text: string;
    readonly run?: RuleRun | undefined;
    readonly jobId?: string | undefined;
  }) =>
    Effect.gen(function* () {
      const { text, run } = message;
      const jobId = message.jobId ?? null;
      if (run === undefined) return ready({ text, run: null, jobId });
      const checked = yield* checkRun(run);
      return checked._tag === "skipped" ? checked : ready({ text, run: checked.run, jobId });
    });

  const skip = (threadId: ThreadId, message: QueuedMessage, skipped: Skipped) =>
    Effect.gen(function* () {
      yield* store.putItem(threadId, {
        _tag: "Notice",
        id: newItemId(),
        level: "info",
        text: `"${message.text}" did not start: ${skipped.reason}.`,
        ...(message.jobId === undefined ? {} : { jobId: message.jobId, outcome: "skipped" }),
        createdAt: now(),
      });
      if (skipped.ruleGone) yield* store.setRule(threadId, null);
      if (message.jobId !== undefined) yield* runEnded(threadId, message.jobId, "skipped");
    });

  const withUsableProvider = (stored: StoredThread) =>
    Effect.gen(function* () {
      const available = (yield* providerStatuses).filter(usable).map((status) => status.kind);
      if (available.includes(stored.thread.provider)) return Option.some(stored);
      const [provider] = available;
      if (provider === undefined) return Option.none<StoredThread>();
      const threadId = stored.thread.id;
      yield* store.setProvider(threadId, provider);
      yield* store.putItem(threadId, {
        _tag: "Notice",
        id: newItemId(),
        level: "info",
        text: `Continued with ${(yield* providers.forKind(provider).status).label}`,
        createdAt: now(),
      });
      return Option.some<StoredThread>({ ...stored, thread: { ...stored.thread, provider } });
    });

  const agentForRun = (threadId: ThreadId) =>
    Effect.gen(function* () {
      const current = yield* store.getThread(threadId);
      if (Option.isNone(current)) return false;
      return Option.isSome(yield* withUsableProvider(current.value));
    });

  const newMailHeld = (threadId: ThreadId) =>
    Effect.gen(function* () {
      const current = yield* store.getThread(threadId);
      if (Option.isNone(current)) return false;
      return (yield* pausedFor(current.value.thread.provider)) !== null;
    });

  const nextQueued = (threadId: ThreadId) =>
    Effect.gen(function* () {
      const queue = yield* store.listQueued(threadId);
      const held = queue.some((entry) => isNewMailRun(entry.run)) && (yield* newMailHeld(threadId));
      return Option.fromNullishOr(
        held ? queue.find((entry) => !isNewMailRun(entry.run)) : queue[0],
      );
    });

  const takeNextUnlocked = (threadId: ThreadId, ended: ThreadStatus) =>
    Effect.gen(function* () {
      while (true) {
        const head = yield* nextQueued(threadId);
        if (Option.isNone(head)) {
          yield* store.setStatus(threadId, ended);
          return Option.none<Turn>();
        }
        const prepared = yield* prepare(head.value);
        if (
          prepared._tag === "ready" &&
          prepared.turn.run !== null &&
          !(yield* agentForRun(threadId))
        ) {
          yield* store.setStatus(threadId, ended);
          return Option.none<Turn>();
        }
        if (prepared._tag === "skipped") {
          if (Option.isNone(yield* store.unqueue(threadId, head.value.id))) continue;
          yield* skip(threadId, head.value, prepared);
          continue;
        }
        if (!(yield* store.takeQueued(threadId, head.value.id, userMessage(prepared.turn))))
          continue;
        return Option.some(prepared.turn);
      }
    });

  const takeNext = (threadId: ThreadId, ended: ThreadStatus) =>
    turnLock.withPermits(1)(takeNextUnlocked(threadId, ended));

  const release = (threadId: ThreadId, notice: string) =>
    Effect.gen(function* () {
      const current = yield* store.getThread(threadId);
      if (Option.isNone(current) || !busy(current.value)) return;
      yield* store.putItem(threadId, {
        _tag: "Notice",
        id: newItemId(),
        level: "info",
        text: notice,
        createdAt: now(),
      });
      yield* endRun(threadId, "cancelled", null);
      yield* store.setStatus(threadId, { _tag: "idle" });
      yield* changed(threadId);
      yield* events.publish({ _tag: "ThreadsChanged" });
    });

  const runTurns = (stored: StoredThread, turn: Turn, prompt: string): Effect.Effect<void> =>
    Effect.gen(function* () {
      const threadId = stored.thread.id;
      const next = yield* runTurn(stored, turn, prompt);
      if (Option.isNone(next)) return;
      const following = yield* Effect.gen(function* () {
        const fresh = yield* store.getThread(threadId);
        if (Option.isNone(fresh)) return Option.none();
        const current = yield* freshFor(fresh.value, next.value);
        const items = yield* store.listItems(threadId);
        const nextPrompt = yield* promptFor(current, next.value, items.slice(0, -1));
        return Option.some({ stored: current, prompt: nextPrompt });
      }).pipe(
        Effect.onExit((exit) =>
          Exit.isFailure(exit) && !cutOffByShutdown(next.value)
            ? release(threadId, "Stopped")
            : Effect.void,
        ),
      );
      if (Option.isNone(following)) return;
      yield* runTurns(following.value.stored, next.value, following.value.prompt);
    });

  const cutOffByShutdown = (turn: Turn) =>
    (shutdown.closing || signal.received()) && turn.run !== null;

  const declineInRun = (threadId: ThreadId) => (request: ApprovalRequest) =>
    put(threadId, {
      _tag: "Notice",
      id: newItemId(),
      level: "info",
      text: `Declined ${toolLabel(request.toolName)}: a rule run cannot ask for approval.`,
      createdAt: now(),
    }).pipe(Effect.as<ApprovalDecision>("decline"));

  const runTurn = (stored: StoredThread, turn: Turn, prompt: string) =>
    Effect.scoped(
      Effect.gen(function* () {
        const threadId = stored.thread.id;
        const adapter = providers.forKind(stored.thread.provider);
        const messageItems = new Map<string, Extract<ThreadItem, { _tag: "AssistantMessage" }>>();
        const toolItems = new Map<string, Extract<ThreadItem, { _tag: "ToolCall" }>>();

        const assistantItem = (messageId: string) =>
          Effect.gen(function* () {
            const existing = messageItems.get(messageId);
            if (existing !== undefined) return existing;
            const item = {
              _tag: "AssistantMessage" as const,
              id: newItemId(),
              text: "",
              streaming: true,
              createdAt: now(),
            };
            messageItems.set(messageId, item);
            streamingText.set(item.id, "");
            yield* put(threadId, item);
            return item;
          });

        const handle = (event: RuntimeEvent): Effect.Effect<void> =>
          Effect.gen(function* () {
            switch (event._tag) {
              case "SessionStarted":
                return yield* store.setProviderSession(threadId, event.sessionId);
              case "TextDelta": {
                const item = yield* assistantItem(event.messageId);
                streamingText.set(item.id, (streamingText.get(item.id) ?? "") + event.text);
                return yield* events.publish({
                  _tag: "TextDelta",
                  threadId,
                  itemId: item.id,
                  text: event.text,
                });
              }
              case "MessageCompleted": {
                const item = yield* assistantItem(event.messageId);
                streamingText.delete(item.id);
                const done = { ...item, text: event.text, streaming: false };
                messageItems.set(event.messageId, done);
                return yield* put(threadId, done);
              }
              case "ToolStarted": {
                const item = {
                  _tag: "ToolCall" as const,
                  id: newItemId(),
                  name: event.name,
                  input: event.input,
                  status: "running" as const,
                  output: null,
                  createdAt: now(),
                };
                toolItems.set(event.callId, item);
                return yield* put(threadId, item);
              }
              case "ToolCompleted": {
                const item = toolItems.get(event.callId);
                if (item === undefined) return;
                const done = {
                  ...item,
                  status: event.failed ? ("failed" as const) : ("completed" as const),
                  output: event.output === null ? null : clipToolOutput(event.output),
                };
                toolItems.set(event.callId, done);
                return yield* put(threadId, done);
              }
              case "UsageUpdated":
                return yield* usage.update(stored.thread.provider, event.windows);
              case "TurnCompleted": {
                if (event.usage === null) return;
                const current = yield* store.getThread(threadId);
                const sessionId = Option.match(current, {
                  onNone: () => null,
                  onSome: (value) => value.providerSessionId,
                });
                const state = yield* store.getUsageState(threadId);
                yield* store.setUsageState(
                  threadId,
                  accumulateUsage(state, sessionId, event.usage),
                );
                return yield* events.publish({ _tag: "ThreadsChanged" });
              }
              case "Error":
                return yield* put(threadId, {
                  _tag: "Notice",
                  id: newItemId(),
                  level: "error",
                  text: event.message,
                  createdAt: now(),
                });
            }
          });

        const finishOpenItems = Effect.gen(function* () {
          for (const [messageId, item] of messageItems) {
            if (!item.streaming) continue;
            const text = streamingText.get(item.id) ?? item.text;
            streamingText.delete(item.id);
            messageItems.set(messageId, { ...item, text, streaming: false });
            yield* store.putItem(threadId, { ...item, text, streaming: false });
          }
          for (const item of toolItems.values()) {
            if (item.status === "running")
              yield* store.putItem(threadId, { ...item, status: "failed" });
          }
          for (const pending of approvals.values()) {
            if (pending.threadId !== threadId) continue;
            yield* store.putItem(threadId, { ...pending.item, status: "declined" });
            yield* Deferred.succeed(pending.deferred, "decline");
          }
          for (const pending of questions.values()) {
            if (pending.threadId !== threadId) continue;
            yield* store.putItem(threadId, { ...pending.item, status: "skipped" });
            yield* Deferred.succeed(pending.deferred, null);
          }
        });

        const settle = (status: ThreadStatus) =>
          Effect.gen(function* () {
            yield* finishOpenItems;
            yield* store.setStatus(threadId, status);
            yield* changed(threadId);
            yield* events.publish({ _tag: "ThreadsChanged" });
          });

        const moveOn = (ended: ThreadStatus) =>
          Effect.gen(function* () {
            yield* finishOpenItems;
            const next = yield* takeNext(threadId, ended);
            yield* changed(threadId);
            yield* events.publish({ _tag: "ThreadsChanged" });
            return next;
          });

        const run = turn.run;
        const mcpEndpoint = yield* mcp.endpointFor(
          threadId,
          run === null
            ? null
            : {
                level: run.rule.level,
                scope: run.run.scope,
                accountIds: run.rule.accountIds,
                senders: new Set(yield* runSenders(run.run.scope)),
                jobId: turn.jobId,
              },
        );
        const { instructions, writingStyle } = (yield* settings.get).assistant;
        const usual = withInstructions(withWritingStyle(systemPrompt, writingStyle), instructions);

        return yield* adapter
          .runTurn({
            text: prompt,
            cwd: workspace,
            mode: stored.thread.mode,
            systemPrompt: run === null ? usual : withRuleRun(usual, run.mail._tag),
            resumeSessionId: stored.providerSessionId,
            mcp: mcpEndpoint,
            requestApproval: run === null ? requestApproval(threadId) : declineInRun(threadId),
          })
          .pipe(
            Stream.runForEach(handle),
            Effect.matchCauseEffect({
              onSuccess: () =>
                endRun(threadId, "succeeded", turn).pipe(Effect.andThen(moveOn({ _tag: "idle" }))),
              onFailure: (cause) => {
                if (Cause.hasInterruptsOnly(cause)) {
                  if (cutOffByShutdown(turn)) return Effect.succeed(Option.none<Turn>());
                  return Effect.gen(function* () {
                    yield* store.putItem(threadId, {
                      _tag: "Notice",
                      id: newItemId(),
                      level: "info",
                      text: "Stopped",
                      createdAt: now(),
                    });
                    yield* endRun(threadId, "cancelled", turn);
                    yield* settle({ _tag: "idle" });
                    return Option.none<Turn>();
                  });
                }
                if (cutOffByShutdown(turn)) return Effect.succeed(Option.none<Turn>());
                return Effect.gen(function* () {
                  const error = Cause.findErrorOption(cause);
                  const message = Option.match(error, {
                    onNone: () => "The agent stopped unexpectedly",
                    onSome: (value) => value.message,
                  });
                  if (Option.isNone(error)) yield* Effect.logError("Agent turn failed", cause);
                  yield* store.putItem(threadId, {
                    _tag: "Notice",
                    id: newItemId(),
                    level: "error",
                    text: message,
                    createdAt: now(),
                  });
                  yield* endRun(threadId, "failed", turn);
                  if (run !== null) {
                    const next = yield* moveOn({ _tag: "error", message });
                    if (Option.isSome(next))
                      yield* PubSub.publish(failedRuns, { threadId, message });
                    return next;
                  }
                  yield* settle({ _tag: "error", message });
                  return Option.none<Turn>();
                });
              },
            }),
            Effect.onInterrupt(() =>
              cutOffByShutdown(turn)
                ? Effect.void
                : Effect.gen(function* () {
                    yield* store.putItem(threadId, {
                      _tag: "Notice",
                      id: newItemId(),
                      level: "info",
                      text: "Stopped",
                      createdAt: now(),
                    });
                    yield* endRun(threadId, "cancelled", turn);
                    yield* settle({ _tag: "idle" });
                  }),
            ),
          );
      }),
    );

  const contextFor = (stored: StoredThread) =>
    Effect.gen(function* () {
      if (stored.thread.contextMessageId === null) return "";
      const message = yield* mail.getMessage(stored.thread.contextMessageId);
      if (Option.isNone(message)) return "";
      const body = yield* mail.getBody(stored.thread.contextMessageId);
      return messageContext({
        summary: message.value.summary,
        text: Option.match(body, {
          onNone: () => message.value.summary.snippet,
          onSome: (b) => b.text,
        }),
        html: Option.match(body, { onNone: () => null, onSome: (b) => b.html }),
      });
    });

  const promptFor = (stored: StoredThread, turn: Turn, previous: ReadonlyArray<ThreadItem>) =>
    Effect.gen(function* () {
      if (turn.run !== null) {
        return `${conversationHistory(previous)}${runMailPrompt(turn.run.rule, turn.run.mail)}`;
      }
      if (stored.providerSessionId !== null) return turn.text;
      return `${yield* contextFor(stored)}${conversationHistory(previous)}${turn.text}`;
    });

  const freshFor = (stored: StoredThread, turn: Turn) =>
    Effect.gen(function* () {
      if (turn.run === null || stored.providerSessionId === null) return stored;
      yield* store.clearProviderSession(stored.thread.id);
      return { ...stored, providerSessionId: null };
    });

  const startTurn = (
    stored: StoredThread,
    turn: Turn,
    previous: ReadonlyArray<ThreadItem>,
    options: { readonly record: boolean },
  ) =>
    Effect.gen(function* () {
      const threadId = stored.thread.id;
      const finishing = yield* FiberMap.get(running, threadId);
      if (Option.isSome(finishing)) yield* Fiber.await(finishing.value);
      const current = yield* freshFor(stored, turn);
      const prompt = yield* promptFor(current, turn, previous);
      if (options.record) yield* recordUserMessage(threadId, turn);
      yield* store.setStatus(threadId, { _tag: "running" });
      yield* changed(threadId);
      yield* events.publish({ _tag: "ThreadsChanged" });
      yield* FiberMap.run(running, threadId)(runTurns(current, turn, prompt));
    });

  const create = Effect.fn("AgentThreads.create")(function* (input: CreateThreadInput) {
    yield* requireAvailable(input.provider);
    const subject =
      input.contextMessageId === null
        ? null
        : Option.match(yield* mail.getMessage(input.contextMessageId), {
            onNone: () => null,
            onSome: (message) => message.summary.subject || "(no subject)",
          });
    const thread = yield* store.insertThread({
      provider: input.provider,
      mode: input.mode,
      title: threadTitle(input.text, subject),
      contextMessageId: input.contextMessageId,
    });
    yield* startTurn(
      { thread, providerSessionId: null },
      { text: input.text, run: null, jobId: null },
      [],
      { record: true },
    );
    return Option.getOrElse(
      Option.map(yield* store.getThread(thread.id), (s) => s.thread),
      () => thread,
    );
  });

  const queueChanged = (threadId: ThreadId) =>
    Effect.gen(function* () {
      yield* changed(threadId);
      yield* events.publish({ _tag: "ThreadsChanged" });
    });

  const send = Effect.fn("AgentThreads.send")(function* (threadId: ThreadId, text: string) {
    yield* turnLock.withPermits(1)(
      Effect.gen(function* () {
        const stored = yield* requireThread(threadId);
        if (busy(stored)) {
          yield* store.enqueue(threadId, text);
          return yield* queueChanged(threadId);
        }
        yield* requireAvailable(stored.thread.provider);
        yield* startTurn(
          stored,
          { text, run: null, jobId: null },
          yield* store.listItems(threadId),
          {
            record: true,
          },
        );
      }),
    );
  });

  const unqueue = Effect.fn("AgentThreads.unqueue")(function* (
    threadId: ThreadId,
    queuedId: ThreadItemId,
  ) {
    yield* requireThread(threadId);
    const removed = yield* store.unqueue(threadId, queuedId);
    if (Option.isNone(removed)) {
      return yield* new AgentError({ reason: "notFound", message: "This message is not queued" });
    }
    const { jobId, text } = removed.value;
    if (jobId !== undefined) {
      yield* store.putItem(threadId, {
        _tag: "Notice",
        id: newItemId(),
        level: "info",
        text: `"${text}" was removed from the queue.`,
        jobId,
        outcome: "cancelled",
        createdAt: now(),
      });
      yield* runEnded(threadId, jobId, "cancelled");
    }
    yield* queueChanged(threadId);
  });

  const sendQueued = Effect.fn("AgentThreads.sendQueued")(function* (
    threadId: ThreadId,
    queuedId: ThreadItemId,
  ) {
    yield* turnLock.withPermits(1)(
      Effect.gen(function* () {
        const stored = yield* requireThread(threadId);
        if (busy(stored)) {
          return yield* new AgentError({
            reason: "busy",
            message: "The assistant is still answering; queued messages follow its reply",
          });
        }
        yield* requireAvailable(stored.thread.provider);
        const removed = yield* store.unqueue(threadId, queuedId);
        if (Option.isNone(removed)) {
          return yield* new AgentError({
            reason: "notFound",
            message: "This message is not queued",
          });
        }
        const prepared = yield* prepare(removed.value);
        if (prepared._tag === "skipped") {
          yield* skip(threadId, removed.value, prepared);
          return yield* queueChanged(threadId);
        }
        yield* startTurn(stored, prepared.turn, yield* store.listItems(threadId), {
          record: true,
        });
      }),
    );
  });

  const retryLocked = Effect.fn("AgentThreads.retry")(function* (
    threadId: ThreadId,
    provider: AgentProviderKind,
  ) {
    const stored = yield* requireThread(threadId);
    if (busy(stored)) {
      return yield* new AgentError({ reason: "busy", message: "The assistant is still answering" });
    }
    yield* requireAvailable(provider);
    const items = yield* store.listItems(threadId);
    const last = items.findLastIndex((item) => item._tag === "UserMessage");
    const message = items[last];
    if (message === undefined || message._tag !== "UserMessage") {
      return yield* new AgentError({ reason: "notFound", message: "There is nothing to retry" });
    }
    const prepared = yield* prepare(message);
    if (prepared._tag === "skipped") {
      return yield* new AgentError({
        reason: "notFound",
        message: `This run cannot be repeated: ${prepared.reason}`,
      });
    }
    if (message.outcome !== undefined) {
      const { outcome: _ended, ...again } = message;
      yield* store.putItem(threadId, again);
    }
    let current = stored;
    if (provider !== stored.thread.provider) {
      yield* store.setProvider(threadId, provider);
      current = yield* requireThread(threadId);
      const label = (yield* providers.forKind(provider).status).label;
      yield* store.putItem(threadId, {
        _tag: "Notice",
        id: newItemId(),
        level: "info",
        text: `Continued with ${label}`,
        createdAt: now(),
      });
    } else if (stored.thread.status._tag === "error" && stored.providerSessionId !== null) {
      yield* store.clearProviderSession(threadId);
      current = { ...stored, providerSessionId: null };
    }
    yield* startTurn(current, prepared.turn, items.slice(0, last), { record: false });
  });

  const retry = (threadId: ThreadId, provider: AgentProviderKind) =>
    turnLock.withPermits(1)(retryLocked(threadId, provider));

  const startQueuedUnlocked = (threadId: ThreadId, options: { readonly newMailOnly: boolean }) =>
    Effect.gen(function* () {
      const found = yield* store.getThread(threadId);
      if (Option.isNone(found) || busy(found.value)) return;
      const head = yield* store.peekQueued(threadId);
      if (Option.isNone(head)) return;
      if (options.newMailOnly && !isNewMailRun(head.value.run)) return;
      if (options.newMailOnly && (yield* newMailHeld(threadId))) return;
      const next = yield* takeNextUnlocked(threadId, found.value.thread.status);
      if (Option.isNone(next)) return yield* queueChanged(threadId);
      const items = yield* store.listItems(threadId);
      yield* startTurn(yield* requireThread(threadId), next.value, items.slice(0, -1), {
        record: false,
      });
    });

  const startQueued = (threadId: ThreadId, options: { readonly newMailOnly: boolean }) =>
    turnLock.withPermits(1)(startQueuedUnlocked(threadId, options));

  const resumeHeld = Effect.fn("AgentThreads.resumeHeld")(function* () {
    for (const stored of yield* store.ruleThreads) {
      yield* startQueued(stored.thread.id, { newMailOnly: true });
    }
  });

  const repeatable = (run: RuleRun, text: string) =>
    Effect.gen(function* () {
      if (!isMessageScope(run.scope)) return Option.some({ run, text });
      const kept: Array<{ readonly id: MessageId; readonly subject: string }> = [];
      for (const message of yield* mail.getMessages(run.scope.messageIds)) {
        const mailbox = yield* mail.getMailbox(message.summary.mailboxId);
        if (Option.isNone(mailbox) || mailbox.value.role === "trash") continue;
        kept.push({ id: message.summary.id, subject: message.summary.subject });
      }
      const order = new Map(run.scope.messageIds.map((id, index) => [id, index] as const));
      const sorted = kept.toSorted((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
      if (sorted.length === 0) return Option.none();
      return Option.some({
        run: { ruleId: run.ruleId, scope: { messageIds: sorted.map((message) => message.id) } },
        text: ruleNewMailText(sorted),
      });
    });

  const resumeInterrupted = Effect.fn("AgentThreads.resumeInterrupted")(function* () {
    const resumed: Array<ThreadId> = [];
    for (const threadId of interrupted.splice(0)) {
      const stored = yield* store.getThread(threadId);
      if (Option.isNone(stored) || stored.value.thread.ruleId === null) continue;
      const last = (yield* store.listItems(threadId)).findLast(
        (item) => item._tag === "UserMessage",
      );
      if (
        last !== undefined &&
        last._tag === "UserMessage" &&
        last.run !== undefined &&
        last.outcome === undefined
      ) {
        const again = yield* repeatable(last.run, last.text);
        yield* store.putItem(threadId, {
          _tag: "Notice",
          id: newItemId(),
          level: "info",
          text: Option.isSome(again)
            ? "Kinglet was closed during this run, so it starts again."
            : `"${last.text}" did not start again: its messages are gone.`,
          ...(Option.isNone(again) && last.jobId !== undefined
            ? { jobId: last.jobId, outcome: "skipped" as const }
            : {}),
          createdAt: now(),
        });
        if (Option.isSome(again))
          yield* store.enqueueFirst(threadId, again.value.text, again.value.run, last.jobId);
        else if (last.jobId !== undefined) yield* runEnded(threadId, last.jobId, "skipped");
        yield* changed(threadId);
      }
      resumed.push(threadId);
    }
    if (resumed.length > 0) yield* events.publish({ _tag: "ThreadsChanged" });
    return resumed;
  });

  const ruleThreadFor = (rule: MailRule) =>
    Effect.gen(function* () {
      const found = yield* store.findRuleThread(rule.id);
      if (Option.isSome(found)) {
        if (found.value.thread.title !== rule.name)
          yield* store.setRule(found.value.thread.id, rule.id, rule.name);
        return Option.some(found.value);
      }
      const [provider] = (yield* providerStatuses).filter(usable).map((status) => status.kind);
      if (provider === undefined) return Option.none<StoredThread>();
      const thread = yield* store.insertThread({
        provider,
        mode: "approval-required",
        title: rule.name,
        contextMessageId: null,
        ruleId: rule.id,
      });
      return Option.some<StoredThread>({ thread, providerSessionId: null });
    });

  const noAgentForRules = () =>
    new AgentError({ reason: "unavailable", message: "Sign in to Claude or Codex to run rules" });

  const startRun = Effect.fn("AgentThreads.startRun")(function* (input: {
    readonly run: RuleRun;
    readonly text: string;
  }) {
    return yield* turnLock.withPermits(1)(
      Effect.gen(function* () {
        const { run, text } = input;
        const checked = yield* checkRun(run);
        if (checked._tag === "skipped") {
          return yield* new AgentError({
            reason: "notFound",
            message: `This run cannot start: ${checked.reason}`,
          });
        }
        const found = yield* ruleThreadFor(checked.run.rule);
        if (Option.isNone(found)) return yield* noAgentForRules();
        const threadId = found.value.thread.id;
        if (busy(found.value) || isNewMailRun(run)) {
          yield* store.enqueue(threadId, text, run);
          if (isNewMailRun(run)) yield* startQueuedUnlocked(threadId, { newMailOnly: true });
          yield* queueChanged(threadId);
          return threadId;
        }
        const stored = yield* withUsableProvider(found.value);
        if (Option.isNone(stored)) return yield* noAgentForRules();
        yield* startTurn(
          stored.value,
          { text, run: checked.run, jobId: null },
          yield* store.listItems(threadId),
          {
            record: true,
          },
        );
        return threadId;
      }),
    );
  });

  const syncRules = Effect.fn("AgentThreads.syncRules")(function* (rules: ReadonlyArray<MailRule>) {
    let touched = false;
    for (const stored of yield* store.ruleThreads) {
      const rule = rules.find((entry) => entry.id === stored.thread.ruleId);
      if (rule === undefined) {
        yield* store.setRule(stored.thread.id, null);
        touched = true;
      } else if (rule.name !== stored.thread.title) {
        yield* store.setRule(stored.thread.id, rule.id, rule.name);
        touched = true;
      }
    }
    if (touched) yield* events.publish({ _tag: "ThreadsChanged" });
  });

  const interrupt = Effect.fn("AgentThreads.interrupt")(function* (threadId: ThreadId) {
    yield* requireThread(threadId);
    yield* FiberMap.remove(running, threadId);
    yield* release(threadId, "Stopped");
  });

  const respond = Effect.fn("AgentThreads.respond")(function* (
    threadId: ThreadId,
    approvalId: ThreadItemId,
    decision: ApprovalDecision,
  ) {
    const pending = approvals.get(approvalId);
    if (pending === undefined || pending.threadId !== threadId) {
      return yield* new AgentError({
        reason: "notFound",
        message: "This request is no longer waiting",
      });
    }
    yield* Deferred.succeed(pending.deferred, decision);
  });

  const answer = Effect.fn("AgentThreads.answer")(function* (
    threadId: ThreadId,
    questionId: ThreadItemId,
    answers: QuestionAnswers | null,
  ) {
    const pending = questions.get(questionId);
    if (pending === undefined || pending.threadId !== threadId) {
      return yield* new AgentError({
        reason: "notFound",
        message: "This question is no longer waiting",
      });
    }
    if (answers !== null) {
      const asked = pending.item.questions;
      const valid =
        answers.length === asked.length &&
        answers.every((answer, index) => asked[index]?.multiSelect === true || answer.length === 1);
      if (!valid) {
        return yield* new AgentError({
          reason: "provider",
          message: "Answer every question once, or several times only where allowed",
        });
      }
    }
    yield* Deferred.succeed(pending.deferred, answers);
  });

  const remove = Effect.fn("AgentThreads.delete")(function* (threadId: ThreadId) {
    yield* requireThread(threadId);
    yield* FiberMap.remove(running, threadId);
    yield* store.deleteThread(threadId);
    yield* events.publish({ _tag: "ThreadsChanged" });
  });

  const get = Effect.fn("AgentThreads.get")(function* (threadId: ThreadId) {
    const stored = yield* requireThread(threadId);
    const items = (yield* store.listItems(threadId)).map((item) => {
      if (item._tag !== "AssistantMessage" || !item.streaming) return item;
      return { ...item, text: streamingText.get(item.id) ?? item.text };
    });
    const detail: ThreadDetail = { thread: stored.thread, items };
    return detail;
  });

  return {
    providerStatuses,
    list: store.listThreads,
    create,
    send,
    retry,
    unqueue,
    sendQueued,
    interrupt,
    respond,
    approve,
    ask,
    answer,
    startRun,
    startQueued,
    queueChanged,
    resumeHeld,
    resumeInterrupted,
    syncRules,
    failedRuns: Stream.fromPubSub(failedRuns),
    runEnded: Stream.fromPubSub(endedRuns),
    delete: remove,
    get,
  };
});

export class AgentThreads extends Context.Service<AgentThreads, Effect.Success<typeof make>>()(
  "kinglet/agents/AgentThreads",
) {
  static readonly layer = Layer.effect(AgentThreads, make);
}
