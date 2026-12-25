import { NodeServices } from "@effect/platform-node";
import { type Duration, Effect, Layer, Option } from "effect";
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import type { AgentProviderAdapter } from "../../src/agents/AgentProvider.ts";
import { AgentProviders } from "../../src/agents/AgentProviders.ts";
import { agentLayer } from "../../src/agents/AgentLayer.ts";
import { AgentMcp } from "../../src/agents/AgentMcp.ts";
import {
  ServerConfig,
  type OAuthEnv,
  type ServerEnvironment,
} from "../../src/config/ServerConfig.ts";
import { Environment, ENVIRONMENT_DEBOUNCE } from "../../src/environment/Environment.ts";
import { EnvironmentName } from "../../src/environment/EnvironmentName.ts";
import { DiscoveryTransport } from "../../src/mail/DiscoveryTransport.ts";
import { MailAccounts } from "../../src/mail/MailAccounts.ts";
import {
  DeliveryTimes,
  DELIVERY_DEADLINE,
  RETRY_AFTER,
  STALE_AFTER,
} from "../../src/mail/MailArrivals.ts";
import { MailCore, MailFeatures } from "../../src/mail/MailLayer.ts";
import { MailProviders } from "../../src/mail/MailProviders.ts";
import { MailSearch, SEARCH_TIMEOUT } from "../../src/mail/MailSearch.ts";
import { WatchDebounce } from "../../src/mail/MailSync.ts";
import { UnsubscribeTransport } from "../../src/mail/UnsubscribeTransport.ts";
import { MailDelivery } from "../../src/notifications/MailDelivery.ts";
import { Notifier } from "../../src/notifications/Notifier.ts";
import { OAuthClients } from "../../src/oauth/OAuthClients.ts";
import { OAuthLogins } from "../../src/oauth/OAuthLogins.ts";
import { makeSqlLayer } from "../../src/persistence/Sql.ts";
import { Devices, PREVIOUS_SECRET_GRACE, PreviousSecretGrace } from "../../src/remote/Devices.ts";
import { Pairing } from "../../src/remote/Pairing.ts";
import { RemoteAccess, type RemoteAccessOptions } from "../../src/remote/RemoteAccess.ts";
import { RemoteListener } from "../../src/remote/RemoteListener.ts";
import { RpcHandlersLive } from "../../src/rpc/handlers.ts";
import { SecretStore } from "../../src/secrets/SecretStore.ts";
import { ServerSettingsStore } from "../../src/settings/ServerSettings.ts";
import type { FakeMailServer } from "./FakeMailServer.ts";

export const testEnvironment: ServerEnvironment = {
  id: "3f2c8a51-7d4e-4b9a-8c1f-2e6d5a7b9c04",
  runMode: "standalone",
  instance: "9d4b7e21-5c3a-4f8e-b6d2-1a7c9e3f5b80",
};

export const makeTempHome = () =>
  NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "kinglet-test-"));

export const testConfig = (
  home: string,
  webDistDir: Option.Option<string> = Option.none(),
  oauth?: OAuthEnv,
  environment: ServerEnvironment = testEnvironment,
  host = "127.0.0.1",
) =>
  Layer.succeed(
    ServerConfig,
    ServerConfig.make({
      environment,
      kingletHome: Option.some(home),
      host,
      port: 0,
      webDistDir,
      startedAt: new Date("2026-01-01T00:00:00.000Z"),
      ...(oauth === undefined ? {} : { oauth }),
    }),
  );

export interface TestAppOptions {
  readonly home?: string;
  readonly fake?: FakeMailServer;
  readonly realProviders?: boolean;
  readonly webDistDir?: string;
  readonly agents?: ReadonlyArray<AgentProviderAdapter>;
  readonly smartTimeout?: Duration.Input;
  readonly deliveryDeadline?: Duration.Input;
  readonly staleAfter?: Duration.Input;
  readonly retryAfter?: Duration.Input;
  readonly automationRecheck?: Duration.Input;
  readonly shutdownSignal?: Layer.Layer<never>;
  readonly searchTimeout?: Duration.Input;
  readonly oauthEnv?: OAuthEnv;
  readonly unsubscribe?: Layer.Layer<UnsubscribeTransport>;
  readonly discovery?: Layer.Layer<DiscoveryTransport>;
  readonly oauthClients?: Layer.Layer<OAuthClients, never, ServerConfig | SecretStore>;
  readonly oauthLogins?: Layer.Layer<OAuthLogins, never, OAuthClients | MailAccounts>;
  readonly environment?: ServerEnvironment;
  readonly computerName?: Effect.Effect<string | null>;
  readonly hostName?: string;
  readonly agentRefresh?: Duration.Input;
  readonly host?: string;
  readonly fetchProbe?: RemoteAccessOptions["fetchProbe"];
  readonly database?: string;
  readonly previousSecretGrace?: Duration.Input;
  readonly watchDebounce?: Duration.Input;
}

export const makeTestApp = (options: TestAppOptions = {}) => buildTestApp(options, AgentMcp.none);

export const buildTestApp = <R>(options: TestAppOptions, mcp: Layer.Layer<AgentMcp, never, R>) => {
  const home = options.home ?? makeTempHome();
  NodeFs.mkdirSync(NodePath.join(home, "userdata"), { recursive: true });
  const providers = options.realProviders
    ? MailProviders.layer
    : Layer.succeed(
        MailProviders,
        MailProviders.of({
          forKind: () => {
            if (options.fake === undefined) throw new Error("No fake mail server configured");
            return options.fake.adapter;
          },
        }),
      );
  return RpcHandlersLive.pipe(
    Layer.provideMerge(
      Environment.layerWith({
        agentRefresh: options.agentRefresh ?? "30 seconds",
        debounce: ENVIRONMENT_DEBOUNCE,
      }),
    ),
    Layer.provideMerge(Pairing.layer),
    Layer.provideMerge(Devices.layer),
    Layer.provideMerge(
      RemoteAccess.layerWith({
        fetchProbe: options.fetchProbe ?? (() => Effect.succeed({ error: "offline" })),
      }),
    ),
    Layer.provideMerge(RemoteListener.layer),
    Layer.provideMerge(
      EnvironmentName.layerWith({
        computerName: options.computerName ?? Effect.succeed("Jane's Mac mini"),
        hostName: () => options.hostName ?? "janes-mini.local",
        timeout: "2 seconds",
      }),
    ),
    Layer.provideMerge(Notifier.layer),
    Layer.provideMerge(MailDelivery.layer),
    Layer.provideMerge(
      agentLayer(
        AgentProviders.fromAdapters(options.agents ?? []),
        mcp,
        options.automationRecheck === undefined
          ? {}
          : { automationRecheck: options.automationRecheck },
      ),
    ),
    Layer.provideMerge(options.shutdownSignal ?? Layer.empty),
    Layer.provideMerge(options.oauthLogins ?? OAuthLogins.layer),
    Layer.provideMerge(MailSearch.layerWith({ timeout: options.searchTimeout ?? SEARCH_TIMEOUT })),
    Layer.provideMerge(MailFeatures),
    Layer.provideMerge(MailCore),
    Layer.provideMerge(options.oauthClients ?? OAuthClients.layer),
    Layer.provideMerge(
      Layer.mergeAll(
        SecretStore.layer,
        ServerSettingsStore.layer,
        Layer.succeed(DeliveryTimes, {
          deadline: options.deliveryDeadline ?? DELIVERY_DEADLINE,
          staleAfter: options.staleAfter ?? STALE_AFTER,
          smartTimeout: options.smartTimeout ?? options.deliveryDeadline ?? DELIVERY_DEADLINE,
          retryAfter: options.retryAfter ?? RETRY_AFTER,
        }),
        providers,
        options.unsubscribe ?? UnsubscribeTransport.layer,
        options.discovery ?? DiscoveryTransport.none,
        Layer.succeed(PreviousSecretGrace, options.previousSecretGrace ?? PREVIOUS_SECRET_GRACE),
        Layer.succeed(WatchDebounce, options.watchDebounce ?? "20 millis"),
      ),
    ),
    Layer.provideMerge(
      makeSqlLayer(options.database ?? NodePath.join(home, "userdata", "kinglet.sqlite")),
    ),
    Layer.provideMerge(
      testConfig(
        home,
        Option.fromNullishOr(options.webDistDir),
        options.oauthEnv,
        options.environment,
        options.host,
      ),
    ),
    Layer.provideMerge(NodeServices.layer),
  );
};
