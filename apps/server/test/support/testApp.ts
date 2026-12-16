import { NodeServices } from "@effect/platform-node";
import { type Duration, Layer, Option } from "effect";
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import type { AgentProviderAdapter } from "../../src/agents/AgentProvider.ts";
import { AgentProviders } from "../../src/agents/AgentProviders.ts";
import { agentLayer } from "../../src/agents/AgentLayer.ts";
import { AgentMcp } from "../../src/agents/AgentMcp.ts";
import { ServerConfig, type OAuthEnv } from "../../src/config/ServerConfig.ts";
import { DiscoveryTransport } from "../../src/mail/DiscoveryTransport.ts";
import { MailAccounts } from "../../src/mail/MailAccounts.ts";
import { MailCore, MailFeatures } from "../../src/mail/MailLayer.ts";
import { MailProviders } from "../../src/mail/MailProviders.ts";
import { MailSearch, SEARCH_TIMEOUT } from "../../src/mail/MailSearch.ts";
import { UnsubscribeTransport } from "../../src/mail/UnsubscribeTransport.ts";
import { Notifier } from "../../src/notifications/Notifier.ts";
import { OAuthClients } from "../../src/oauth/OAuthClients.ts";
import { OAuthLogins } from "../../src/oauth/OAuthLogins.ts";
import { makeSqlLayer } from "../../src/persistence/Sql.ts";
import { RpcHandlersLive } from "../../src/rpc/handlers.ts";
import { SecretStore } from "../../src/secrets/SecretStore.ts";
import { ServerSettingsStore } from "../../src/settings/ServerSettings.ts";
import type { FakeMailServer } from "./FakeMailServer.ts";

export const makeTempHome = () =>
  NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "kinglet-test-"));

export const testConfig = (
  home: string,
  webDistDir: Option.Option<string> = Option.none(),
  oauth?: OAuthEnv,
) =>
  Layer.succeed(
    ServerConfig,
    ServerConfig.make({
      kingletHome: Option.some(home),
      host: "127.0.0.1",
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
  readonly automationRecheck?: Duration.Input;
  readonly shutdownSignal?: Layer.Layer<never>;
  readonly searchTimeout?: Duration.Input;
  readonly oauthEnv?: OAuthEnv;
  readonly unsubscribe?: Layer.Layer<UnsubscribeTransport>;
  readonly discovery?: Layer.Layer<DiscoveryTransport>;
  readonly oauthClients?: Layer.Layer<OAuthClients, never, ServerConfig | SecretStore>;
  readonly oauthLogins?: Layer.Layer<OAuthLogins, never, OAuthClients | MailAccounts>;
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
      options.smartTimeout === undefined
        ? Notifier.layer
        : Notifier.layerWith({ smartTimeout: options.smartTimeout }),
    ),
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
        providers,
        options.unsubscribe ?? UnsubscribeTransport.layer,
        options.discovery ?? DiscoveryTransport.none,
      ),
    ),
    Layer.provideMerge(makeSqlLayer(NodePath.join(home, "userdata", "kinglet.sqlite"))),
    Layer.provideMerge(
      testConfig(home, Option.fromNullishOr(options.webDistDir), options.oauthEnv),
    ),
    Layer.provideMerge(NodeServices.layer),
  );
};
