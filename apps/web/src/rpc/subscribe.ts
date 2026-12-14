import { Effect, Schedule, Stream } from "effect";
import { Reactivity } from "effect/reactivity";

const RESUBSCRIBE = Schedule.min([
  Schedule.exponential("250 millis"),
  Schedule.spaced("5 seconds"),
]);
const SETTLE = "300 millis";

export const subscribe = <A, E, R, R2>(
  events: Stream.Stream<A, E, R>,
  handle: (event: A) => Effect.Effect<unknown, never, R2>,
  staleKeys: () => ReadonlyArray<string>,
) => {
  let attempts = 0;
  return Effect.suspend(() => {
    attempts += 1;
    const catchUp =
      attempts === 1
        ? Effect.void
        : Effect.sleep(SETTLE).pipe(
            Effect.andThen(Effect.suspend(() => Reactivity.invalidate(staleKeys()))),
            Effect.forkScoped,
          );
    return catchUp.pipe(
      Effect.andThen(Stream.runForEach(events, handle)),
      Effect.andThen(Effect.fail("ended" as const)),
      Effect.scoped,
    );
  }).pipe(Effect.retry(RESUBSCRIBE));
};
