import { Effect, Fiber, Layer, Stream } from "effect";
import { Reactivity } from "effect/reactivity";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vitest";
import { subscribe } from "../src/rpc/subscribe.ts";

describe("subscribe", () => {
  it("waits between attempts and refreshes what went stale once it is back", async () => {
    let attempts = 0;
    let refreshed = 0;
    const received: Array<number> = [];
    const events = Stream.suspend(() => {
      attempts += 1;
      return attempts < 3
        ? Stream.fail("offline")
        : Stream.concat(Stream.make(attempts), Stream.never);
    });

    await Effect.gen(function* () {
      const reactivity = yield* Reactivity.Reactivity;
      reactivity.registerUnsafe(["mailboxes"], () => {
        refreshed += 1;
      });
      const fiber = yield* Effect.forkChild(
        subscribe(
          events,
          (event) => Effect.sync(() => received.push(event)),
          () => ["mailboxes"],
        ),
      );
      yield* Effect.yieldNow;
      expect(attempts).toBe(1);
      yield* TestClock.adjust("200 millis");
      expect(attempts).toBe(1);
      yield* TestClock.adjust("100 millis");
      expect(attempts).toBe(2);
      expect(refreshed).toBe(0);
      yield* TestClock.adjust("10 seconds");
      expect(attempts).toBe(3);
      expect(received).toEqual([3]);
      expect(refreshed).toBe(1);
      yield* Fiber.interrupt(fiber);
    }).pipe(Effect.provide(Layer.merge(Reactivity.layer, TestClock.layer())), Effect.runPromise);
  });
});
