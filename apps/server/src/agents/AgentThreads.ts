import {
  AgentError,
  type AgentProviderKind,
  type AgentQuestion,
  type ApprovalDecision,
  type CreateThreadInput,
  type ThreadDetail,
  type ThreadId,
  type ThreadItem,
  type ThreadItemId,
  type QuestionAnswers,
  type QueuedMessage,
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
  Semaphore,
  Stream,
} from "effect";
import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import { ServerConfig } from "../config/ServerConfig.ts";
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
  conversationHistory,
  messageContext,
  systemPrompt,
  threadTitle,
  withInstructions,
  withWritingStyle,
} from "./prompts.ts";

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

export const TOOL_OUTPUT_MAX = 8_000;

export const clipToolOutput = (output: string) =>
  output.length <= TOOL_OUTPUT_MAX
    ? output
    : `${output.slice(0, TOOL_OUTPUT_MAX)}\n… ${(output.length - TOOL_OUTPUT_MAX).toLocaleString("en-US")} more characters not shown`;

const notFound = () => new AgentError({ reason: "notFound", message: "Thread not found" });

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
  const approvals = new Map<ThreadItemId, PendingApproval>();
  const questions = new Map<ThreadItemId, PendingQuestion>();
  const streamingText = new Map<ThreadItemId, string>();

  const workspace = NodePath.join(config.homeDir, "agent-workspace");
  yield* Effect.sync(() => NodeFs.mkdirSync(workspace, { recursive: true, mode: 0o700 }));
  yield* store.recoverInterrupted;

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

  const recordUserMessage = (threadId: ThreadId, text: string) =>
    store.putItem(threadId, { _tag: "UserMessage", id: newItemId(), text, createdAt: now() });

  const takeNext = (threadId: ThreadId) =>
    turnLock.withPermits(1)(
      Effect.gen(function* () {
        const next = yield* store.popQueued(threadId);
        if (Option.isNone(next)) {
          yield* store.setStatus(threadId, { _tag: "idle" });
        } else {
          yield* recordUserMessage(threadId, next.value.text);
        }
        return next;
      }),
    );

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
      yield* store.setStatus(threadId, { _tag: "idle" });
      yield* changed(threadId);
      yield* events.publish({ _tag: "ThreadsChanged" });
    });

  const runTurns = (stored: StoredThread, prompt: string): Effect.Effect<void> =>
    Effect.gen(function* () {
      const threadId = stored.thread.id;
      const next = yield* runTurn(stored, prompt);
      if (Option.isNone(next)) return;
      const following = yield* Effect.gen(function* () {
        const fresh = yield* store.getThread(threadId);
        if (Option.isNone(fresh)) return Option.none();
        const items = yield* store.listItems(threadId);
        const nextPrompt = yield* promptFor(fresh.value, next.value.text, items.slice(0, -1));
        return Option.some({ stored: fresh.value, prompt: nextPrompt });
      }).pipe(
        Effect.onExit((exit) =>
          Exit.isFailure(exit) ? release(threadId, "Stopped") : Effect.void,
        ),
      );
      if (Option.isNone(following)) return;
      yield* runTurns(following.value.stored, following.value.prompt);
    });

  const runTurn = (stored: StoredThread, prompt: string) =>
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

        const settle = (status: Parameters<typeof store.setStatus>[1]) =>
          Effect.gen(function* () {
            yield* finishOpenItems;
            yield* store.setStatus(threadId, status);
            yield* changed(threadId);
            yield* events.publish({ _tag: "ThreadsChanged" });
          });

        const mcpEndpoint = yield* mcp.endpointFor(threadId);
        const { instructions, writingStyle } = (yield* settings.get).assistant;

        return yield* adapter
          .runTurn({
            text: prompt,
            cwd: workspace,
            mode: stored.thread.mode,
            systemPrompt: withInstructions(
              withWritingStyle(systemPrompt, writingStyle),
              instructions,
            ),
            resumeSessionId: stored.providerSessionId,
            mcp: mcpEndpoint,
            requestApproval: requestApproval(threadId),
          })
          .pipe(
            Stream.runForEach(handle),
            Effect.matchCauseEffect({
              onSuccess: () =>
                Effect.gen(function* () {
                  yield* finishOpenItems;
                  const next = yield* takeNext(threadId);
                  yield* changed(threadId);
                  yield* events.publish({ _tag: "ThreadsChanged" });
                  return next;
                }),
              onFailure: (cause) =>
                Cause.hasInterruptsOnly(cause)
                  ? Effect.gen(function* () {
                      yield* store.putItem(threadId, {
                        _tag: "Notice",
                        id: newItemId(),
                        level: "info",
                        text: "Stopped",
                        createdAt: now(),
                      });
                      yield* settle({ _tag: "idle" });
                      return Option.none<QueuedMessage>();
                    })
                  : Effect.gen(function* () {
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
                      yield* settle({ _tag: "error", message });
                      return Option.none<QueuedMessage>();
                    }),
            }),
            Effect.onInterrupt(() =>
              Effect.gen(function* () {
                yield* store.putItem(threadId, {
                  _tag: "Notice",
                  id: newItemId(),
                  level: "info",
                  text: "Stopped",
                  createdAt: now(),
                });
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

  const promptFor = (stored: StoredThread, text: string, previous: ReadonlyArray<ThreadItem>) =>
    Effect.gen(function* () {
      if (stored.providerSessionId !== null) return text;
      return `${yield* contextFor(stored)}${conversationHistory(previous)}${text}`;
    });

  const startTurn = (
    stored: StoredThread,
    text: string,
    previous: ReadonlyArray<ThreadItem>,
    options: { readonly record: boolean },
  ) =>
    Effect.gen(function* () {
      const threadId = stored.thread.id;
      const finishing = yield* FiberMap.get(running, threadId);
      if (Option.isSome(finishing)) yield* Fiber.await(finishing.value);
      const prompt = yield* promptFor(stored, text, previous);
      if (options.record) yield* recordUserMessage(threadId, text);
      yield* store.setStatus(threadId, { _tag: "running" });
      yield* changed(threadId);
      yield* events.publish({ _tag: "ThreadsChanged" });
      yield* FiberMap.run(running, threadId)(runTurns(stored, prompt));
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
    yield* startTurn({ thread, providerSessionId: null }, input.text, [], { record: true });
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
        yield* startTurn(stored, text, yield* store.listItems(threadId), { record: true });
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
        yield* startTurn(stored, removed.value.text, yield* store.listItems(threadId), {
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
    yield* startTurn(current, message.text, items.slice(0, last), { record: false });
  });

  const retry = (threadId: ThreadId, provider: AgentProviderKind) =>
    turnLock.withPermits(1)(retryLocked(threadId, provider));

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
    delete: remove,
    get,
  };
});

export class AgentThreads extends Context.Service<AgentThreads, Effect.Success<typeof make>>()(
  "kinglet/agents/AgentThreads",
) {
  static readonly layer = Layer.effect(AgentThreads, make);
}
