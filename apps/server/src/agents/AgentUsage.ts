import {
  mergeWindows,
  type AgentProviderKind,
  type IsoDateTime,
  type ProviderUsage,
  type UsageWindow,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Schedule, Semaphore } from "effect";
import { AgentEvents } from "./AgentEvents.ts";
import type { AgentProviderAdapter } from "./AgentProvider.ts";
import { AgentProviders } from "./AgentProviders.ts";

const REFRESH_EVERY = "10 minutes";

const now = () => new Date().toISOString() as IsoDateTime;

const initial = (provider: AgentProviderKind): ProviderUsage => ({
  provider,
  checkedAt: null,
  plan: null,
  windows: [],
  unavailable: null,
});

const make = Effect.gen(function* () {
  const providers = yield* AgentProviders;
  const events = yield* AgentEvents;
  const state = new Map<AgentProviderKind, ProviderUsage>();
  const refreshing = Semaphore.makeUnsafe(1);

  const current = (provider: AgentProviderKind) => state.get(provider) ?? initial(provider);

  const set = (usage: ProviderUsage) =>
    Effect.gen(function* () {
      state.set(usage.provider, usage);
      yield* events.publish({ _tag: "UsageChanged" });
    });

  const snapshot = Effect.sync(() => providers.all.map((adapter) => current(adapter.kind)));

  const refreshOne = (adapter: AgentProviderAdapter) =>
    adapter.usage.pipe(
      Effect.matchEffect({
        onSuccess: (probe) =>
          set({
            provider: adapter.kind,
            checkedAt: now(),
            plan: probe.plan,
            windows: probe.windows,
            unavailable: probe.unavailable,
          }),
        onFailure: (error) => {
          const previous = current(adapter.kind);
          return set({
            ...previous,
            unavailable:
              previous.windows.length > 0 ? `Refresh failed: ${error.message}` : error.message,
          });
        },
      }),
    );

  const refresh = refreshing
    .withPermits(1)(Effect.forEach(providers.all, refreshOne, { concurrency: "unbounded" }))
    .pipe(Effect.andThen(snapshot));

  const update = (provider: AgentProviderKind, windows: ReadonlyArray<UsageWindow>) =>
    windows.length === 0
      ? Effect.void
      : Effect.suspend(() => {
          const previous = current(provider);
          return set({
            ...previous,
            checkedAt: now(),
            windows: mergeWindows(previous.windows, windows),
            unavailable: null,
          });
        });

  yield* refresh.pipe(
    Effect.repeat(Schedule.spaced(REFRESH_EVERY)),
    Effect.catchCause((cause) => Effect.logWarning("Usage refresh stopped", cause)),
    Effect.forkScoped,
  );

  return { snapshot, refresh, update };
});

export class AgentUsage extends Context.Service<AgentUsage, Effect.Success<typeof make>>()(
  "kinglet/agents/AgentUsage",
) {
  static readonly layer = Layer.effect(AgentUsage, make);
}
