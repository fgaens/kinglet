import { oauthProviderLabels, type AccountId, type OAuthProvider } from "@kinglet/contracts";
import { Clock, Context, Effect, Layer, Option, Redacted, Semaphore } from "effect";
import { MailProviderError } from "../mail/MailProvider.ts";
import { SecretStore } from "../secrets/SecretStore.ts";
import { OAuthClients } from "./OAuthClients.ts";
import { requestToken, type TokenSet } from "./tokenEndpoint.ts";

export const EXPIRY_MARGIN_MS = 60_000;

export interface OAuthAccount {
  readonly id: AccountId;
  readonly email: string;
  readonly provider: OAuthProvider;
}

interface CachedToken {
  readonly accessToken: Redacted.Redacted<string>;
  readonly expiresAt: number;
}

const signInRequired = (account: OAuthAccount, cause?: unknown) =>
  new MailProviderError({
    reason: "auth",
    message: `${oauthProviderLabels[account.provider]} no longer accepts Kinglet's access to ${account.email}. Sign in again.`,
    signInRequired: true,
    cause,
  });

export class OAuthTokens extends Context.Service<
  OAuthTokens,
  {
    readonly accessToken: (
      account: OAuthAccount,
      options?: { readonly rejected?: Redacted.Redacted<string> },
    ) => Effect.Effect<Redacted.Redacted<string>, MailProviderError>;
    readonly save: (accountId: AccountId, tokens: TokenSet) => Effect.Effect<void>;
    readonly forget: (accountId: AccountId) => Effect.Effect<void>;
  }
>()("kinglet/oauth/OAuthTokens") {
  static readonly layer = Layer.effect(
    OAuthTokens,
    Effect.gen(function* () {
      const secrets = yield* SecretStore;
      const clients = yield* OAuthClients;
      const cache = new Map<AccountId, CachedToken>();
      const locks = new Map<AccountId, Semaphore.Semaphore>();

      const lockFor = (accountId: AccountId) => {
        let lock = locks.get(accountId);
        if (lock === undefined) {
          lock = Semaphore.makeUnsafe(1);
          locks.set(accountId, lock);
        }
        return lock;
      };

      const save = Effect.fn("OAuthTokens.save")(function* (
        accountId: AccountId,
        tokens: TokenSet,
      ) {
        if (Option.isSome(tokens.refreshToken)) {
          yield* secrets.set(accountId, tokens.refreshToken.value);
        }
        cache.set(accountId, { accessToken: tokens.accessToken, expiresAt: tokens.expiresAt });
      });

      const refresh = Effect.fn("OAuthTokens.refresh")(function* (account: OAuthAccount) {
        const refreshToken = yield* secrets.get(account.id);
        if (Option.isNone(refreshToken)) return yield* signInRequired(account);
        const client = yield* clients.resolve(account.provider);
        if (Option.isNone(client)) {
          return yield* new MailProviderError({
            reason: "auth",
            message: `${oauthProviderLabels[account.provider]} sign-in is not configured`,
          });
        }
        const params: Record<string, string> = {
          grant_type: "refresh_token",
          refresh_token: Redacted.value(refreshToken.value),
          client_id: client.value.clientId,
        };
        if (Option.isSome(client.value.clientSecret)) {
          params["client_secret"] = Redacted.value(client.value.clientSecret.value);
        }
        const tokens = yield* requestToken(
          clients.definition(account.provider).tokenUrl,
          params,
        ).pipe(
          Effect.mapError((error) =>
            error.reason === "invalidGrant"
              ? signInRequired(account, error)
              : new MailProviderError({
                  reason: error.reason === "unreachable" ? "unreachable" : "auth",
                  message: `Could not refresh the ${oauthProviderLabels[account.provider]} sign-in: ${error.message}`,
                  cause: error,
                }),
          ),
        );
        yield* save(account.id, tokens);
        return tokens.accessToken;
      });

      const accessToken = Effect.fn("OAuthTokens.accessToken")(function* (
        account: OAuthAccount,
        options: { readonly rejected?: Redacted.Redacted<string> } = {},
      ) {
        return yield* lockFor(account.id).withPermits(1)(
          Effect.gen(function* () {
            const cached = cache.get(account.id);
            const now = yield* Clock.currentTimeMillis;
            const rejected =
              cached !== undefined &&
              options.rejected !== undefined &&
              Redacted.value(cached.accessToken) === Redacted.value(options.rejected);
            if (cached !== undefined && !rejected && cached.expiresAt - EXPIRY_MARGIN_MS > now) {
              return cached.accessToken;
            }
            cache.delete(account.id);
            return yield* refresh(account);
          }),
        );
      });

      const forget = (accountId: AccountId) =>
        Effect.sync(() => {
          cache.delete(accountId);
          locks.delete(accountId);
        });

      return OAuthTokens.of({ accessToken, save, forget });
    }),
  );
}
