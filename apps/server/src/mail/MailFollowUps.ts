import { FollowUpError, type FollowUpId, type IsoDateTime } from "@kinglet/contracts";
import { Context, Effect, Layer, Schedule, Semaphore, Stream } from "effect";
import { MailEvents } from "./MailEvents.ts";
import { MailStore } from "./MailStore.ts";

const now = () => new Date().toISOString() as IsoDateTime;

const make = Effect.gen(function* () {
  const store = yield* MailStore;
  const events = yield* MailEvents;
  const checking = Semaphore.makeUnsafe(1);
  let lastCheck = now();

  const check = checking
    .withPermits(1)(
      Effect.gen(function* () {
        const at = now();
        const replied = yield* store.markRepliedFollowUps(at);
        const newlyDue = yield* store.countFollowUpsDueBetween(lastCheck, at);
        lastCheck = at;
        if (replied > 0 || newlyDue > 0) yield* events.publish({ _tag: "FollowUpsChanged" });
      }),
    )
    .pipe(
      Effect.catchDefect((defect) => Effect.logError("Follow-up check failed", defect)),
      Effect.withSpan("MailFollowUps.check"),
    );

  yield* check.pipe(Effect.repeat(Schedule.spaced("60 seconds")), Effect.forkScoped);
  yield* events.stream.pipe(
    Stream.filter((event) => event._tag === "MessagesChanged"),
    Stream.runForEach(() => check),
    Effect.forkScoped,
  );

  const dismiss = Effect.fn("MailFollowUps.dismiss")(function* (id: FollowUpId) {
    const dismissed = yield* store.dismissFollowUp(id);
    if (!dismissed) {
      return yield* new FollowUpError({ reason: "notFound", message: "Follow-up not found" });
    }
    yield* events.publish({ _tag: "FollowUpsChanged" });
  });

  return { list: Effect.suspend(() => store.listFollowUps(now())), dismiss, check };
});

export class MailFollowUps extends Context.Service<MailFollowUps, Effect.Success<typeof make>>()(
  "kinglet/mail/MailFollowUps",
) {
  static readonly layer = Layer.effect(MailFollowUps, make);
}
