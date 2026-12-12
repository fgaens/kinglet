import type { AgentEvent } from "@nai/contracts";
import { Context, Effect, Layer, PubSub, Stream } from "effect";

export class AgentEvents extends Context.Service<
  AgentEvents,
  {
    readonly publish: (event: AgentEvent) => Effect.Effect<void>;
    readonly stream: Stream.Stream<AgentEvent>;
  }
>()("nai/agents/AgentEvents") {
  static readonly layer = Layer.effect(
    AgentEvents,
    Effect.gen(function* () {
      const pubsub = yield* PubSub.sliding<AgentEvent>(4096);
      return AgentEvents.of({
        publish: (event) => PubSub.publish(pubsub, event).pipe(Effect.asVoid),
        stream: Stream.fromPubSub(pubsub),
      });
    }),
  );
}
