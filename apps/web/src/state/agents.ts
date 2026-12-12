import type { AgentEvent, ThreadId } from "@nai/contracts";
import { Effect, Stream } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import { NaiClient } from "../rpc/client.ts";

export const threadKey = (threadId: ThreadId) => `thread:${threadId}`;

export const providersAtom = NaiClient.query("agents.providers", undefined, {
  reactivityKeys: ["providers"],
});

export const threadsAtom = NaiClient.query("threads.list", undefined, {
  reactivityKeys: ["threads"],
});

export const threadDetailAtom = Atom.family((threadId: ThreadId) =>
  NaiClient.query("threads.get", { threadId }, { reactivityKeys: [threadKey(threadId)] }),
);

export const usageAtom = NaiClient.query("usage.get", undefined, {
  reactivityKeys: ["usage"],
});

export const refreshUsageAtom = NaiClient.mutation("usage.refresh");

export const usageOpenAtom = Atom.make(false).pipe(Atom.keepAlive);

export const selectedThreadIdAtom = Atom.make<ThreadId | null>(null).pipe(Atom.keepAlive);
export const assistantOpenAtom = Atom.make(false).pipe(Atom.keepAlive);

const pendingDelta = new Map<ThreadId, ReturnType<typeof setTimeout>>();

const handle = (event: AgentEvent) => {
  switch (event._tag) {
    case "ThreadsChanged":
      return Reactivity.invalidate(["threads"]);
    case "ThreadChanged":
      return Reactivity.invalidate([threadKey(event.threadId)]);
    case "UsageChanged":
      return Reactivity.invalidate(["usage"]);
    case "TextDelta":
      return Effect.gen(function* () {
        if (pendingDelta.has(event.threadId)) return;
        const reactivity = yield* Reactivity.Reactivity;
        pendingDelta.set(
          event.threadId,
          setTimeout(() => {
            pendingDelta.delete(event.threadId);
            reactivity.invalidateUnsafe([threadKey(event.threadId)]);
          }, 120),
        );
      });
  }
};

export const agentEventsAtom = NaiClient.runtime
  .atom(
    Effect.gen(function* () {
      const client = yield* NaiClient;
      yield* client("agent.events", undefined).pipe(
        Stream.runForEach(handle),
        Effect.retry({ times: Number.POSITIVE_INFINITY }),
      );
    }),
  )
  .pipe(Atom.keepAlive);

export const createThreadAtom = NaiClient.mutation("threads.create");
export const sendToThreadAtom = NaiClient.mutation("threads.send");
export const interruptThreadAtom = NaiClient.mutation("threads.interrupt");
export const retryThreadAtom = NaiClient.mutation("threads.retry");
export const unqueueAtom = NaiClient.mutation("threads.unqueue");
export const sendQueuedAtom = NaiClient.mutation("threads.sendQueued");
export const respondApprovalAtom = NaiClient.mutation("threads.respond");
export const answerQuestionAtom = NaiClient.mutation("threads.answer");
export const deleteThreadAtom = NaiClient.mutation("threads.delete");
