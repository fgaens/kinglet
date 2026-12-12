import type { MailEvent } from "@kinglet/contracts";
import { Context, Effect, Layer, PubSub, Stream } from "effect";

export class MailEvents extends Context.Service<
  MailEvents,
  {
    readonly publish: (event: MailEvent) => Effect.Effect<void>;
    readonly stream: Stream.Stream<MailEvent>;
  }
>()("kinglet/mail/MailEvents") {
  static readonly layer = Layer.effect(
    MailEvents,
    Effect.gen(function* () {
      const pubsub = yield* PubSub.sliding<MailEvent>(1024);
      return MailEvents.of({
        publish: (event) => PubSub.publish(pubsub, event).pipe(Effect.asVoid),
        stream: Stream.fromPubSub(pubsub),
      });
    }),
  );
}
