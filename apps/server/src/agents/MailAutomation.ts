import {
  automationPause,
  type AccountId,
  type AgentProviderKind,
  type MailboxId,
  type MessageId,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Option, Semaphore, Stream } from "effect";
import { MailEvents } from "../mail/MailEvents.ts";
import { MailScreener } from "../mail/MailScreener.ts";
import { MailStore } from "../mail/MailStore.ts";
import { ReplyLater } from "../mail/ReplyLater.ts";
import { SenderStore } from "../mail/SenderStore.ts";
import { ServerSettingsStore } from "../settings/ServerSettings.ts";
import { AgentUsage } from "./AgentUsage.ts";
import { MailTriage } from "./MailTriage.ts";
import { ReplyDrafts } from "./ReplyDrafts.ts";
import { TRIAGE_BATCH } from "./triagePrompt.ts";

export const AUTO_DRAFT_BATCH = 10;

const make = Effect.gen(function* () {
  const store = yield* MailStore;
  const events = yield* MailEvents;
  const screener = yield* MailScreener;
  const senders = yield* SenderStore;
  const settings = yield* ServerSettingsStore;
  const triage = yield* MailTriage;
  const replyLater = yield* ReplyLater;
  const drafts = yield* ReplyDrafts;
  const usage = yield* AgentUsage;
  const lock = Semaphore.makeUnsafe(1);

  const watermarks: Map<MailboxId, number> = yield* store.inboxWatermarks;

  const arrivedIn = Effect.fn("MailAutomation.arrivedIn")(function* (accountId: AccountId) {
    const inbox = yield* store.findMailboxByRole(accountId, "inbox");
    if (Option.isNone(inbox)) return [];
    const id = inbox.value.id;
    const mark = watermarks.get(id);
    if (mark === undefined) {
      watermarks.set(id, (yield* store.uidBounds(id)).max ?? 0);
      return [];
    }
    const arrived = yield* store.inboxMessagesAbove(id, mark);
    const last = arrived.at(-1);
    if (last !== undefined) watermarks.set(id, last.uid);
    return arrived;
  });

  const eligible = Effect.fn("MailAutomation.eligible")(function* (ids: ReadonlyArray<MessageId>) {
    if (ids.length === 0) return ids;
    const muted = new Set((yield* store.mutedInboxMessages).map((match) => match.id));
    yield* screener.screen;
    const screened = yield* screener.hiddenAmong(ids);
    const routing = yield* senders.routingAmong(ids);
    return ids
      .filter(
        (id) =>
          !muted.has(id) &&
          !screened.has(id) &&
          (routing.get(id)?.destination ?? "imbox") === "imbox",
      )
      .slice(-TRIAGE_BATCH);
  });

  const pausedFor = (provider: AgentProviderKind) =>
    usage.snapshot.pipe(
      Effect.map((snapshot) =>
        automationPause(
          snapshot.find((entry) => entry.provider === provider)?.windows ?? [],
          new Date(),
        ),
      ),
    );

  const draftFor = (messageId: MessageId, provider: AgentProviderKind) =>
    replyLater.add([messageId]).pipe(
      Effect.flatMap((added) =>
        Effect.forEach(added.ids, (id) => drafts.draft(id, provider), { discard: true }),
      ),
      Effect.catch((error) => Effect.logWarning("Automatic reply draft skipped", error.message)),
    );

  const check = (accountId: AccountId) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const arrived = yield* arrivedIn(accountId);
        const { autoTriage, autoDraft } = (yield* settings.get).assistant;
        if (!autoTriage) return;
        const ids = yield* eligible(
          arrived
            .filter((message) => !message.summary.flags.seen)
            .map((message) => message.summary.id),
        );
        if (ids.length === 0) return;
        const provider = yield* triage.firstAvailable;
        if (Option.isNone(provider)) return;
        const reason = yield* pausedFor(provider.value);
        if (reason !== null) {
          return yield* Effect.logInfo(`Automatic triage paused: ${reason}`);
        }
        const labels = yield* triage.labelsFor(ids);
        if (!autoDraft) return;
        const toDraft = ids.filter((id) => labels.get(id)?.category === "reply");
        yield* Effect.forEach(
          toDraft.slice(-AUTO_DRAFT_BATCH),
          (id) => draftFor(id, provider.value),
          { discard: true },
        );
      }),
    );

  yield* events.stream.pipe(
    Stream.filter((event) => event._tag === "MessagesChanged"),
    Stream.runForEach((event) =>
      check(event.accountId).pipe(
        Effect.catchCause((cause) => Effect.logWarning("Mail automation check failed", cause)),
      ),
    ),
    Effect.forkScoped,
  );

  return { check };
});

export class MailAutomation extends Context.Service<MailAutomation, Effect.Success<typeof make>>()(
  "kinglet/agents/MailAutomation",
) {
  static readonly layer = Layer.effect(MailAutomation, make);
}
