import {
  AccountError,
  oauthProviderLabels,
  type Account,
  type AccountId,
  type OAuthLoginId,
  type OAuthProvider,
  type OAuthStartInput,
  type OAuthStartResult,
} from "@kinglet/contracts";
import { Clock, Context, Deferred, Duration, Effect, Layer, Option, Redacted } from "effect";
import { ServerConfig } from "../config/ServerConfig.ts";
import { MailAccounts } from "../mail/MailAccounts.ts";
import { OAuthClients, type OAuthClient } from "./OAuthClients.ts";
import { createPkce, randomToken } from "./pkce.ts";
import { buildAuthorizeUrl, redirectUriFor } from "./providers.ts";
import { readIdToken, requestToken } from "./tokenEndpoint.ts";

export const PENDING_TTL = Duration.minutes(10);
const FINISH_GRACE = Duration.minutes(1);

type Intent =
  | { readonly _tag: "add"; readonly displayName: string }
  | { readonly _tag: "reauth"; readonly accountId: AccountId; readonly email: string };

interface PendingLogin {
  readonly loginId: OAuthLoginId;
  readonly state: string;
  readonly provider: OAuthProvider;
  readonly verifier: string;
  readonly redirectUri: string;
  readonly client: OAuthClient;
  readonly intent: Intent;
  readonly expiresAt: number;
  readonly result: Deferred.Deferred<Account, AccountError>;
}

export interface CallbackPage {
  readonly status: number;
  readonly title: string;
  readonly message: string;
}

const signInError = (message: string) => new AccountError({ reason: "signIn", message });

const param = (params: Readonly<Record<string, string | ReadonlyArray<string>>>, key: string) => {
  const value = params[key];
  return typeof value === "string" && value !== "" ? value : null;
};

export interface OAuthLoginsOptions {
  readonly ttl: Duration.Duration;
  readonly redirectPort: Effect.Effect<number>;
}

export class OAuthLogins extends Context.Service<
  OAuthLogins,
  {
    readonly start: (input: OAuthStartInput) => Effect.Effect<OAuthStartResult, AccountError>;
    readonly finish: (loginId: OAuthLoginId) => Effect.Effect<Account, AccountError>;
    readonly cancel: (loginId: OAuthLoginId) => Effect.Effect<void>;
    readonly callback: (
      params: Readonly<Record<string, string | ReadonlyArray<string>>>,
    ) => Effect.Effect<CallbackPage>;
  }
>()("kinglet/oauth/OAuthLogins") {
  static readonly make = (options: OAuthLoginsOptions) =>
    Effect.gen(function* () {
      const clients = yield* OAuthClients;
      const accounts = yield* MailAccounts;
      const byState = new Map<string, PendingLogin>();
      const byLoginId = new Map<OAuthLoginId, PendingLogin>();
      const ttlMs = Duration.toMillis(options.ttl);

      const drop = (pending: PendingLogin) =>
        Effect.sync(() => {
          byState.delete(pending.state);
          byLoginId.delete(pending.loginId);
        });

      const expire = (pending: PendingLogin) =>
        Effect.sync(() => byState.delete(pending.state)).pipe(
          Effect.andThen(
            Deferred.fail(
              pending.result,
              signInError("The sign-in took too long and expired. Try again."),
            ),
          ),
        );

      const graceMs = Duration.toMillis(FINISH_GRACE);
      const sweep = Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        for (const pending of byLoginId.values()) {
          if (pending.expiresAt <= now) yield* expire(pending);
          if (pending.expiresAt + graceMs <= now) yield* drop(pending);
        }
      });

      const start = Effect.fn("OAuthLogins.start")(function* (input: OAuthStartInput) {
        yield* sweep;
        const client = yield* clients.resolve(input.provider);
        if (Option.isNone(client)) {
          const status = (yield* clients.status).find((entry) => entry.provider === input.provider);
          return yield* new AccountError({
            reason: "notConfigured",
            message:
              status?.missing ?? `${oauthProviderLabels[input.provider]} sign-in is not configured`,
          });
        }
        let intent: Intent = { _tag: "add", displayName: input.displayName };
        const hint = input.loginHint?.trim() ?? "";
        if (input.accountId !== null) {
          const account = yield* accounts.requireAccount(input.accountId);
          if (account.auth._tag !== "oauth" || account.auth.provider !== input.provider) {
            return yield* signInError(
              `${account.email} does not use ${oauthProviderLabels[input.provider]} sign-in`,
            );
          }
          intent = { _tag: "reauth", accountId: account.id, email: account.email };
        }
        const definition = clients.definition(input.provider);
        const redirectUri = redirectUriFor(definition, yield* options.redirectPort);
        const pkce = createPkce();
        const pending: PendingLogin = {
          loginId: randomToken(16) as OAuthLoginId,
          state: randomToken(32),
          provider: input.provider,
          verifier: pkce.verifier,
          redirectUri,
          client: client.value,
          intent,
          expiresAt: (yield* Clock.currentTimeMillis) + ttlMs,
          result: yield* Deferred.make<Account, AccountError>(),
        };
        byState.set(pending.state, pending);
        byLoginId.set(pending.loginId, pending);
        const result: OAuthStartResult = {
          loginId: pending.loginId,
          authorizeUrl: buildAuthorizeUrl(definition, {
            clientId: client.value.clientId,
            redirectUri,
            state: pending.state,
            challenge: pkce.challenge,
            loginHint: intent._tag === "reauth" ? intent.email : hint === "" ? null : hint,
          }),
        };
        return result;
      });

      const finish = Effect.fn("OAuthLogins.finish")(function* (loginId: OAuthLoginId) {
        const pending = byLoginId.get(loginId);
        if (pending === undefined) {
          return yield* signInError("This sign-in is no longer pending. Start it again.");
        }
        const remaining = Math.max(0, pending.expiresAt - (yield* Clock.currentTimeMillis));
        return yield* Deferred.await(pending.result).pipe(
          Effect.timeoutOrElse({
            duration: Duration.sum(Duration.millis(remaining), FINISH_GRACE),
            orElse: () => expire(pending).pipe(Effect.andThen(Deferred.await(pending.result))),
          }),
          Effect.ensuring(drop(pending)),
        );
      });

      const cancel = (loginId: OAuthLoginId) =>
        Effect.gen(function* () {
          const pending = byLoginId.get(loginId);
          if (pending === undefined) return;
          yield* drop(pending);
          yield* Deferred.fail(pending.result, signInError("Sign-in was cancelled."));
        });

      const complete = Effect.fn("OAuthLogins.complete")(function* (
        pending: PendingLogin,
        code: string,
      ) {
        const label = oauthProviderLabels[pending.provider];
        const params: Record<string, string> = {
          grant_type: "authorization_code",
          code,
          redirect_uri: pending.redirectUri,
          client_id: pending.client.clientId,
          code_verifier: pending.verifier,
        };
        if (Option.isSome(pending.client.clientSecret)) {
          params["client_secret"] = Redacted.value(pending.client.clientSecret.value);
        }
        const tokens = yield* requestToken(
          clients.definition(pending.provider).tokenUrl,
          params,
        ).pipe(
          Effect.mapError((error) =>
            signInError(`${label} did not complete the sign-in: ${error.message}`),
          ),
        );
        const claims = Option.match(tokens.idToken, {
          onNone: () => ({ email: null, name: null }),
          onSome: readIdToken,
        });
        if (claims.email === null) {
          return yield* signInError(`${label} did not share the account's email address`);
        }
        if (pending.intent._tag === "reauth") {
          return yield* accounts.reauthorize({
            accountId: pending.intent.accountId,
            provider: pending.provider,
            email: claims.email,
            tokens,
          });
        }
        const displayName = pending.intent.displayName.trim();
        return yield* accounts.addOAuth({
          provider: pending.provider,
          email: claims.email,
          displayName: displayName === "" ? (claims.name ?? "") : displayName,
          tokens,
        });
      });

      const callback = Effect.fn("OAuthLogins.callback")(function* (
        params: Readonly<Record<string, string | ReadonlyArray<string>>>,
      ) {
        const state = param(params, "state");
        const pending = state === null ? undefined : byState.get(state);
        if (pending === undefined) {
          const page: CallbackPage = {
            status: 400,
            title: "Sign-in link not recognized",
            message:
              "This sign-in link is invalid or was already used. Start the sign-in again from Kinglet.",
          };
          return page;
        }
        byState.delete(pending.state);
        if (pending.expiresAt <= (yield* Clock.currentTimeMillis)) {
          yield* expire(pending);
          const page: CallbackPage = {
            status: 400,
            title: "Sign-in expired",
            message: "This sign-in took too long and expired. Start it again from Kinglet.",
          };
          return page;
        }
        const providerError = param(params, "error");
        const code = param(params, "code");
        const outcome =
          providerError !== null || code === null
            ? yield* Effect.fail(
                signInError(
                  providerError === "access_denied" || providerError === "consent_required"
                    ? "Sign-in was cancelled."
                    : `${oauthProviderLabels[pending.provider]} reported: ${param(params, "error_description") ?? providerError ?? "no authorization code"}`,
                ),
              ).pipe(Effect.result)
            : yield* complete(pending, code).pipe(Effect.result);
        if (outcome._tag === "Success") {
          yield* Deferred.succeed(pending.result, outcome.success);
          const page: CallbackPage = {
            status: 200,
            title: "Signed in",
            message: `${outcome.success.email} is connected. You can close this tab and return to Kinglet.`,
          };
          return page;
        }
        yield* Deferred.fail(pending.result, outcome.failure);
        const page: CallbackPage = {
          status: 400,
          title: "Sign-in failed",
          message: outcome.failure.message,
        };
        return page;
      });

      return OAuthLogins.of({ start, finish, cancel, callback });
    });

  static readonly layer = Layer.effect(
    OAuthLogins,
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      return yield* OAuthLogins.make({
        ttl: PENDING_TTL,
        redirectPort: Effect.succeed(config.port),
      });
    }),
  );
}
