import type { AgentEvent, ThreadId } from "@kinglet/contracts";
import { Effect } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import { KingletClient } from "../rpc/client.ts";
import { subscribe } from "../rpc/subscribe.ts";

export const threadKey = (threadId: ThreadId) => `thread:${threadId}`;

export const providersAtom = KingletClient.query("agents.providers", undefined, {
  reactivityKeys: ["providers"],
});

export const threadsAtom = KingletClient.query("threads.list", undefined, {
  reactivityKeys: ["threads"],
});

const openedThreadKeys = new Set<string>();

export const threadDetailAtom = Atom.family((threadId: ThreadId) => {
  openedThreadKeys.add(threadKey(threadId));
  return KingletClient.query(
    "threads.get",
    { threadId },
    { reactivityKeys: [threadKey(threadId)] },
  );
});

export const usageAtom = KingletClient.query("usage.get", undefined, {
  reactivityKeys: ["usage"],
});

export const refreshUsageAtom = KingletClient.mutation("usage.refresh");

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

export const agentEventsAtom = KingletClient.runtime
  .atom(
    Effect.gen(function* () {
      const client = yield* KingletClient;
      yield* subscribe(client("agent.events", undefined), handle, () => [
        "providers",
        "threads",
        "usage",
        ...openedThreadKeys,
      ]);
    }),
  )
  .pipe(Atom.keepAlive);

export const createThreadAtom = KingletClient.mutation("threads.create");
export const sendToThreadAtom = KingletClient.mutation("threads.send");
export const interruptThreadAtom = KingletClient.mutation("threads.interrupt");
export const retryThreadAtom = KingletClient.mutation("threads.retry");
export const unqueueAtom = KingletClient.mutation("threads.unqueue");
export const sendQueuedAtom = KingletClient.mutation("threads.sendQueued");
export const respondApprovalAtom = KingletClient.mutation("threads.respond");
export const answerQuestionAtom = KingletClient.mutation("threads.answer");
export const deleteThreadAtom = KingletClient.mutation("threads.delete");
