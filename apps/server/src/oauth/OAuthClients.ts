import {
  AccountError,
  type GoogleClientInput,
  type OAuthClientSource,
  type OAuthProvider,
  type OAuthProviderStatus,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Option, Redacted, Schema } from "effect";
import { ServerConfig } from "../config/ServerConfig.ts";
import { SecretStore } from "../secrets/SecretStore.ts";
import {
  GOOGLE_CLIENT,
  MICROSOFT_CLIENT_ID,
  providerDefinitions,
  type BuiltinGoogleClient,
  type OAuthProviderDefinition,
} from "./providers.ts";

export const GOOGLE_CLIENT_KEY = "oauth-google-client";

export interface OAuthClient {
  readonly clientId: string;
  readonly clientSecret: Option.Option<Redacted.Redacted<string>>;
}

const nonEmpty = (value: string) => Option.filter(Option.some(value.trim()), (text) => text !== "");

const StoredGoogleClient = Schema.fromJsonString(
  Schema.Struct({ clientId: Schema.String, clientSecret: Schema.String }),
);

interface ClientEntry {
  readonly source: OAuthClientSource;
  readonly client: Option.Option<OAuthClient>;
  readonly missing: string | null;
  readonly editable: boolean;
}

export interface OAuthClientsOptions {
  readonly builtinGoogleClient: BuiltinGoogleClient;
  readonly builtinMicrosoftClientId: string;
  readonly definitions: Record<OAuthProvider, OAuthProviderDefinition>;
}

export class OAuthClients extends Context.Service<
  OAuthClients,
  {
    readonly definition: (provider: OAuthProvider) => OAuthProviderDefinition;
    readonly resolve: (provider: OAuthProvider) => Effect.Effect<Option.Option<OAuthClient>>;
    readonly status: Effect.Effect<ReadonlyArray<OAuthProviderStatus>>;
    readonly setGoogleClient: (input: GoogleClientInput) => Effect.Effect<void, AccountError>;
    readonly clearGoogleClient: Effect.Effect<void, AccountError>;
  }
>()("kinglet/oauth/OAuthClients") {
  static readonly make = (options: OAuthClientsOptions) =>
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      const secrets = yield* SecretStore;
      const env = config.oauth;

      const storedGoogle = secrets
        .get(GOOGLE_CLIENT_KEY)
        .pipe(
          Effect.map(
            Option.flatMap((raw) =>
              Schema.decodeUnknownOption(StoredGoogleClient)(Redacted.value(raw)),
            ),
          ),
        );

      const builtinGoogle: Option.Option<OAuthClient> = Option.zipWith(
        nonEmpty(options.builtinGoogleClient.clientId),
        nonEmpty(options.builtinGoogleClient.clientSecret),
        (clientId, secret) => ({ clientId, clientSecret: Option.some(Redacted.make(secret)) }),
      );

      const google: Effect.Effect<ClientEntry> = Effect.gen(function* () {
        if (Option.isSome(env.googleClientId) || Option.isSome(env.googleClientSecret)) {
          const missing = Option.isNone(env.googleClientId)
            ? "KINGLET_GOOGLE_CLIENT_ID is not set"
            : Option.isNone(env.googleClientSecret)
              ? "KINGLET_GOOGLE_CLIENT_SECRET is not set"
              : null;
          const client = Option.zipWith(
            env.googleClientId,
            env.googleClientSecret,
            (clientId, secret): OAuthClient => ({ clientId, clientSecret: Option.some(secret) }),
          );
          const entry: ClientEntry = { source: "env", client, missing, editable: false };
          return entry;
        }
        const stored = yield* storedGoogle;
        if (Option.isSome(stored)) {
          const entry: ClientEntry = {
            source: "settings",
            client: Option.some<OAuthClient>({
              clientId: stored.value.clientId,
              clientSecret: Option.some(Redacted.make(stored.value.clientSecret)),
            }),
            missing: null,
            editable: true,
          };
          return entry;
        }
        const entry: ClientEntry = Option.isSome(builtinGoogle)
          ? { source: "builtin", client: builtinGoogle, missing: null, editable: true }
          : {
              source: "none",
              client: Option.none(),
              missing: "Google sign-in needs your own Google Cloud OAuth client (Desktop app).",
              editable: true,
            };
        return entry;
      });

      const microsoft = Effect.sync((): ClientEntry => {
        if (Option.isSome(env.microsoftClientId)) {
          return {
            source: "env",
            client: Option.some<OAuthClient>({
              clientId: env.microsoftClientId.value,
              clientSecret: Option.none(),
            }),
            missing: null,
            editable: false,
          };
        }
        const builtin = options.builtinMicrosoftClientId.trim();
        return builtin === ""
          ? {
              source: "none",
              client: Option.none<OAuthClient>(),
              missing:
                "This build of Kinglet has no Microsoft client id. Set KINGLET_MICROSOFT_CLIENT_ID.",
              editable: false,
            }
          : {
              source: "builtin",
              client: Option.some<OAuthClient>({ clientId: builtin, clientSecret: Option.none() }),
              missing: null,
              editable: false,
            };
      });

      const lookup = (provider: OAuthProvider): Effect.Effect<ClientEntry> =>
        provider === "google" ? google : microsoft;

      const providers: ReadonlyArray<OAuthProvider> = ["google", "microsoft"];
      const status = Effect.forEach(providers, (provider) =>
        lookup(provider).pipe(
          Effect.map((entry): OAuthProviderStatus => ({
            provider,
            configured: Option.isSome(entry.client),
            source: entry.source,
            clientId: Option.match(entry.client, {
              onNone: () => null,
              onSome: (client) => client.clientId,
            }),
            editable: entry.editable,
            missing: entry.missing,
          })),
        ),
      );

      const setGoogleClient = Effect.fn("OAuthClients.setGoogleClient")(function* (
        input: GoogleClientInput,
      ) {
        const clientId = input.clientId.trim();
        const clientSecret = input.clientSecret.trim();
        if (!clientId.endsWith(".apps.googleusercontent.com")) {
          return yield* new AccountError({
            reason: "notConfigured",
            message: "A Google client id ends with .apps.googleusercontent.com",
          });
        }
        yield* secrets.set(
          GOOGLE_CLIENT_KEY,
          Redacted.make(JSON.stringify({ clientId, clientSecret })),
        );
      });

      const clearGoogleClient = Effect.gen(function* () {
        if (Option.isSome(env.googleClientId) || Option.isSome(env.googleClientSecret)) {
          return yield* new AccountError({
            reason: "notConfigured",
            message:
              "The Google client is set by KINGLET_GOOGLE_CLIENT_ID and KINGLET_GOOGLE_CLIENT_SECRET",
          });
        }
        yield* secrets.remove(GOOGLE_CLIENT_KEY);
      }).pipe(Effect.withSpan("OAuthClients.clearGoogleClient"));

      return OAuthClients.of({
        definition: (provider) => options.definitions[provider],
        resolve: (provider) => lookup(provider).pipe(Effect.map((entry) => entry.client)),
        status,
        setGoogleClient,
        clearGoogleClient,
      });
    });

  static readonly layer = Layer.effect(
    OAuthClients,
    OAuthClients.make({
      builtinGoogleClient: GOOGLE_CLIENT,
      builtinMicrosoftClientId: MICROSOFT_CLIENT_ID,
      definitions: providerDefinitions,
    }),
  );
}
