import {
  automationState,
  overallStatus,
  type Environment as EnvironmentValue,
  type EnvironmentDescription,
  type EnvironmentHealth,
  type IsoDateTime,
  type ProviderStatus,
} from "@kinglet/contracts";
import {
  Context,
  Duration,
  Effect,
  FiberHandle,
  Layer,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";
import { AgentProviders } from "../agents/AgentProviders.ts";
import { STATUS_TTL_MS } from "../agents/cli.ts";
import { MailAutomation } from "../agents/MailAutomation.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { MailArrivals } from "../mail/MailArrivals.ts";
import { MailEvents } from "../mail/MailEvents.ts";
import { MailStore } from "../mail/MailStore.ts";
import { ServerSettingsStore } from "../settings/ServerSettings.ts";
import { EnvironmentName } from "./EnvironmentName.ts";

export interface EnvironmentOptions {
  readonly agentRefresh: Duration.Input;
  readonly debounce: Duration.Input;
}

export const ENVIRONMENT_DEBOUNCE: Duration.Input = "1 second";

const same = (a: EnvironmentValue, b: EnvironmentValue) => JSON.stringify(a) === JSON.stringify(b);

const make = (options: EnvironmentOptions) =>
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const names = yield* EnvironmentName;
    const store = yield* MailStore;
    const events = yield* MailEvents;
    const automation = yield* MailAutomation;
    const arrivals = yield* MailArrivals;
    const settings = yield* ServerSettingsStore;
    const providers = yield* AgentProviders;
    const agents = yield* SubscriptionRef.make<ReadonlyArray<ProviderStatus>>([]);
    const refresher = yield* FiberHandle.make();
    const watchLock = Semaphore.makeUnsafe(1);
    let watchers = 0;

    const discover = Effect.forEach(providers.all, (adapter) => adapter.status, {
      concurrency: "unbounded",
    }).pipe(Effect.tap((list) => SubscriptionRef.set(agents, list)));

    const describe = (name: string): EnvironmentDescription => ({
      id: config.environment.id,
      name,
      version: config.version,
      runMode: config.environment.runMode,
      os: process.platform,
      arch: process.arch,
      startedAt: config.startedAt.toISOString() as IsoDateTime,
    });

    const snapshot = Effect.gen(function* () {
      const name = yield* SubscriptionRef.get(names.current);
      const report = yield* SubscriptionRef.get(automation.report);
      const autoTriage = (yield* settings.get).assistant.autoTriage;
      const health: Omit<EnvironmentHealth, "status"> = {
        autoTriage,
        accounts: yield* store.listAccountHealth,
        agents: yield* SubscriptionRef.get(agents),
        automation: {
          state: automationState({
            autoTriage,
            working: report.working > 0,
            holds: report.holds.values(),
          }),
          lastTriageAt: report.lastTriageAt,
        },
        delivery: yield* arrivals.health,
      };
      const value: EnvironmentValue = {
        description: describe(name),
        health: { status: overallStatus(health), ...health },
      };
      return value;
    });

    const watch = Effect.acquireRelease(
      watchLock.withPermits(1)(
        Effect.suspend(() => {
          watchers++;
          return watchers === 1
            ? FiberHandle.run(
                refresher,
                discover.pipe(Effect.delay(options.agentRefresh), Effect.forever),
              )
            : Effect.void;
        }),
      ),
      () =>
        watchLock.withPermits(1)(
          Effect.suspend(() => {
            watchers--;
            return watchers === 0 ? FiberHandle.clear(refresher) : Effect.void;
          }),
        ),
    );

    const tick = <A>(stream: Stream.Stream<A>) => Stream.map(stream, () => undefined);

    const changes = Stream.mergeAll(
      [
        tick(
          events.stream.pipe(
            Stream.filter(
              (event) =>
                event._tag === "AccountsChanged" ||
                event._tag === "MessagesChanged" ||
                event._tag === "DeliveryChanged",
            ),
          ),
        ),
        tick(SubscriptionRef.changes(names.current)),
        tick(SubscriptionRef.changes(automation.report)),
        tick(SubscriptionRef.changes(agents)),
        tick(settings.changes),
      ],
      { concurrency: "unbounded" },
    );

    const stream = Stream.unwrap(
      Effect.gen(function* () {
        yield* watch;
        yield* discover;
        const first = yield* snapshot;
        return Stream.concat(
          Stream.make(first),
          changes.pipe(
            Stream.groupedWithin(Number.MAX_SAFE_INTEGER, options.debounce),
            Stream.mapEffect(() => snapshot),
          ),
        ).pipe(Stream.changesWith(same));
      }),
    );

    const rename = (name: string | null) => names.rename(name).pipe(Effect.map(describe));

    return {
      get: discover.pipe(Effect.andThen(snapshot)),
      stream,
      rename,
    };
  });

export class Environment extends Context.Service<
  Environment,
  Effect.Success<ReturnType<typeof make>>
>()("kinglet/environment/Environment") {
  static readonly layerWith = (options: EnvironmentOptions) =>
    Layer.effect(Environment, make(options));

  static readonly layer = Environment.layerWith({
    agentRefresh: Duration.millis(STATUS_TTL_MS),
    debounce: ENVIRONMENT_DEBOUNCE,
  }).pipe(Layer.provideMerge(EnvironmentName.layer));
}
