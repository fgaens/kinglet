import { Context, Effect, Layer } from "effect";

export interface ShutdownSignalShape {
  readonly received: () => boolean;
}

const SIGNALS = ["SIGINT", "SIGTERM"] as const;

export class ShutdownSignal extends Context.Reference<ShutdownSignalShape>(
  "kinglet/config/ShutdownSignal",
  { defaultValue: () => ({ received: () => false }) },
) {
  static readonly layer = Layer.effect(
    ShutdownSignal,
    Effect.gen(function* () {
      let received = false;
      const mark = () => {
        received = true;
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          for (const signal of SIGNALS) process.on(signal, mark);
        }),
        () =>
          Effect.sync(() => {
            for (const signal of SIGNALS) process.off(signal, mark);
          }),
      );
      return { received: () => received };
    }),
  );
}
