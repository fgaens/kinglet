import { it } from "@effect/vitest";
import type { Account, OAuthProvider } from "@kinglet/contracts";
import { Deferred, Duration, Effect, Layer, Option, Redacted } from "effect";
import { describe, expect } from "vitest";
import { noOAuthEnv, type OAuthEnv } from "../src/config/ServerConfig.ts";
import { clientOptions } from "../src/mail/imap/ImapAdapter.ts";
import type { ConnectTarget } from "../src/mail/MailProvider.ts";
import { transportOptions } from "../src/mail/smtp/SmtpSender.ts";
import { GOOGLE_CLIENT_KEY, OAuthClients } from "../src/oauth/OAuthClients.ts";
import { OAuthLogins, PENDING_TTL } from "../src/oauth/OAuthLogins.ts";
import { challengeFor, createPkce } from "../src/oauth/pkce.ts";
import {
  buildAuthorizeUrl,
  providerDefinitions,
  redirectUriFor,
  type BuiltinGoogleClient,
} from "../src/oauth/providers.ts";
import { readIdToken } from "../src/oauth/tokenEndpoint.ts";
import { SecretStore } from "../src/secrets/SecretStore.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import {
  fakeIdToken,
  makeFakeTokenServer,
  type FakeTokenServer,
} from "./support/FakeTokenServer.ts";
import { eventually, makeClient, type Client } from "./support/mailClient.ts";
import { makeTestApp } from "./support/testApp.ts";

const googleEnv: OAuthEnv = {
  ...noOAuthEnv,
  googleClientId: Option.some("test-client.apps.googleusercontent.com"),
  googleClientSecret: Option.some(Redacted.make("test-secret")),
};

const jane = { email: "jane@example.com", name: "Jane Doe" };

interface Setup {
  readonly env?: OAuthEnv;
  readonly microsoftClientId?: string;
  readonly googleClient?: BuiltinGoogleClient;
  readonly ttl?: Duration.Duration;
  readonly configure?: (tokens: FakeTokenServer) => void;
}

interface Context {
  readonly client: Client;
  readonly tokens: FakeTokenServer;
  readonly mail: FakeMailServer;
}

const withOAuthApp = <A, E>(
  setup: Setup,
  body: (context: Context) => Effect.Effect<A, E, OAuthLogins | SecretStore>,
) =>
  Effect.gen(function* () {
    const tokens = yield* makeFakeTokenServer;
    const mail = new FakeMailServer();
    tokens.onIssue = (accessToken) => mail.accessTokens.add(accessToken);
    setup.configure?.(tokens);
    const definitions = {
      google: { ...providerDefinitions.google, tokenUrl: tokens.url },
      microsoft: { ...providerDefinitions.microsoft, tokenUrl: tokens.url },
    };
    const app = makeTestApp({
      fake: mail,
      oauthEnv: setup.env ?? googleEnv,
      oauthClients: Layer.effect(
        OAuthClients,
        OAuthClients.make({
          builtinGoogleClient: setup.googleClient ?? { clientId: "", clientSecret: "" },
          builtinMicrosoftClientId: setup.microsoftClientId ?? "",
          definitions,
        }),
      ),
      oauthLogins: Layer.effect(
        OAuthLogins,
        OAuthLogins.make({ ttl: setup.ttl ?? PENDING_TTL, redirectPort: Effect.succeed(4870) }),
      ),
    });
    return yield* Effect.gen(function* () {
      const client = yield* makeClient;
      return yield* body({ client, tokens, mail });
    }).pipe(Effect.provide(app));
  }).pipe(Effect.scoped);

const signIn = (
  context: Context,
  options: {
    readonly provider?: OAuthProvider;
    readonly accountId?: Account["id"];
    readonly claims?: Record<string, string>;
    readonly code?: string;
    readonly loginHint?: string;
  } = {},
) =>
  Effect.gen(function* () {
    const logins = yield* OAuthLogins;
    const started = yield* context.client["oauth.start"]({
      provider: options.provider ?? "google",
      displayName: "",
      accountId: options.accountId ?? null,
      ...(options.loginHint === undefined ? {} : { loginHint: options.loginHint }),
    });
    const url = new URL(started.authorizeUrl);
    const state = url.searchParams.get("state") ?? "";
    const code = options.code ?? `code-${state.slice(0, 6)}`;
    context.tokens.grantCode(code, options.claims ?? jane);
    const page = yield* logins.callback({ state, code });
    const result = yield* context.client["oauth.finish"]({ loginId: started.loginId }).pipe(
      Effect.result,
    );
    return { started, url, state, page, result };
  });

const accountStatus = (client: Client) =>
  client["accounts.list"]().pipe(Effect.map((accounts) => accounts[0]?.syncStatus));

describe("PKCE and authorize URL", () => {
  it("derives an S256 challenge from a fresh random verifier", () => {
    const first = createPkce();
    const second = createPkce();
    expect(first.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(first.verifier).not.toBe(second.verifier);
    expect(first.challenge).toBe(challengeFor(first.verifier));
    expect(challengeFor("kinglet-test-verifier")).toBe(
      "H1_GVNvfQwXArQKmK-a6Ez7cgH1zVmpoBujn73bhoSE",
    );
  });

  it("asks Google for offline mail access with PKCE on a 127.0.0.1 redirect", () => {
    const definition = providerDefinitions.google;
    const url = new URL(
      buildAuthorizeUrl(definition, {
        clientId: "test-client.apps.googleusercontent.com",
        redirectUri: redirectUriFor(definition, 4870),
        state: "state-1",
        challenge: "challenge-1",
        loginHint: null,
      }),
    );
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: "code",
      client_id: "test-client.apps.googleusercontent.com",
      redirect_uri: "http://127.0.0.1:4870/oauth/callback",
      scope: "https://mail.google.com/ openid email",
      state: "state-1",
      code_challenge: "challenge-1",
      code_challenge_method: "S256",
      access_type: "offline",
      prompt: "consent",
    });
  });

  it("asks Microsoft's common authority for IMAP and SMTP on a localhost redirect", () => {
    const definition = providerDefinitions.microsoft;
    const url = new URL(
      buildAuthorizeUrl(definition, {
        clientId: "00000000-0000-0000-0000-000000000000",
        redirectUri: redirectUriFor(definition, 4870),
        state: "state-1",
        challenge: "challenge-1",
        loginHint: "jane@example.com",
      }),
    );
    expect(url.pathname).toBe("/common/oauth2/v2.0/authorize");
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:4870/oauth/callback");
    expect(url.searchParams.get("scope")).toBe(
      "offline_access https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send openid email",
    );
    expect(url.searchParams.get("login_hint")).toBe("jane@example.com");
  });

  it("reads the address from the ID token, falling back to preferred_username", () => {
    expect(readIdToken(fakeIdToken({ email: "jane@example.com", name: "Jane Doe" }))).toEqual({
      email: "jane@example.com",
      name: "Jane Doe",
    });
    expect(readIdToken(fakeIdToken({ preferred_username: "jane@example.com" })).email).toBe(
      "jane@example.com",
    );
    expect(readIdToken("not-a-token").email).toBeNull();
  });
});

describe("XOAUTH2 adapters", () => {
  const target: ConnectTarget = {
    config: {
      imap: { host: "imap.gmail.com", port: 993, security: "tls" },
      smtp: { host: "smtp.gmail.com", port: 465, security: "tls" },
      username: "jane@example.com",
    },
    credentials: { _tag: "oauth", accessToken: Redacted.make("access-1") },
  };

  it("logs in to IMAP with an access token", () => {
    expect(clientOptions(target).auth).toEqual({
      user: "jane@example.com",
      accessToken: "access-1",
    });
  });

  it("sends over SMTP with OAuth2", () => {
    expect(transportOptions(target).auth).toEqual({
      type: "OAuth2",
      user: "jane@example.com",
      accessToken: "access-1",
    });
  });

  it("keeps password login for password accounts", () => {
    const password: ConnectTarget = {
      ...target,
      credentials: { _tag: "password", password: Redacted.make("secret") },
    };
    expect(clientOptions(password).auth).toEqual({ user: "jane@example.com", pass: "secret" });
    expect(transportOptions(password).auth).toEqual({ user: "jane@example.com", pass: "secret" });
  });
});

describe("OAuth clients", () => {
  it.live("reports missing clients and stores a Google client without exposing it", () =>
    withOAuthApp({ env: noOAuthEnv }, ({ client }) =>
      Effect.gen(function* () {
        const before = yield* client["oauth.providers"]();
        expect(before).toEqual([
          {
            provider: "google",
            configured: false,
            source: "none",
            clientId: null,
            editable: true,
            missing: "Google sign-in needs your own Google Cloud OAuth client (Desktop app).",
          },
          {
            provider: "microsoft",
            configured: false,
            source: "none",
            clientId: null,
            editable: false,
            missing:
              "This build of Kinglet has no Microsoft client id. Set KINGLET_MICROSOFT_CLIENT_ID.",
          },
        ]);
        const notConfigured = yield* client["oauth.start"]({
          provider: "microsoft",
          displayName: "",
          accountId: null,
        }).pipe(Effect.flip);
        expect(notConfigured.reason).toBe("notConfigured");

        const invalid = yield* client["oauth.setGoogleClient"]({
          clientId: "not-a-google-id",
          clientSecret: "test-secret",
        }).pipe(Effect.flip);
        expect(invalid.reason).toBe("notConfigured");

        yield* client["oauth.setGoogleClient"]({
          clientId: "test-client.apps.googleusercontent.com",
          clientSecret: "test-secret",
        });
        const after = yield* client["oauth.providers"]();
        expect(after[0]).toMatchObject({
          provider: "google",
          configured: true,
          source: "settings",
          clientId: "test-client.apps.googleusercontent.com",
        });
        expect(JSON.stringify(after)).not.toContain("test-secret");

        yield* client["oauth.clearGoogleClient"]();
        const cleared = yield* client["oauth.providers"]();
        expect(cleared[0]).toMatchObject({
          provider: "google",
          configured: false,
          source: "none",
          clientId: null,
          editable: true,
        });
        const secrets = yield* SecretStore;
        expect(Option.isNone(yield* secrets.get(GOOGLE_CLIENT_KEY))).toBe(true);
      }),
    ),
  );

  it.live("prefers environment clients and marks them read-only", () =>
    withOAuthApp(
      { env: { ...googleEnv, microsoftClientId: Option.some("env-client") } },
      ({ client }) =>
        Effect.gen(function* () {
          const providers = yield* client["oauth.providers"]();
          expect(
            providers.map(({ provider, configured, source, editable }) => ({
              provider,
              configured,
              source,
              editable,
            })),
          ).toEqual([
            { provider: "google", configured: true, source: "env", editable: false },
            { provider: "microsoft", configured: true, source: "env", editable: false },
          ]);
          expect(providers[1]?.clientId).toBe("env-client");
          const refused = yield* client["oauth.clearGoogleClient"]().pipe(Effect.flip);
          expect(refused.reason).toBe("notConfigured");
          expect((yield* client["oauth.providers"]())[0]?.source).toBe("env");
        }),
    ),
  );

  it.live("uses the built-in Google client until the user saves their own", () =>
    withOAuthApp(
      {
        env: noOAuthEnv,
        googleClient: {
          clientId: "builtin-client.apps.googleusercontent.com",
          clientSecret: "builtin-secret",
        },
      },
      (context) =>
        Effect.gen(function* () {
          const { client } = context;
          const builtin = {
            provider: "google",
            configured: true,
            source: "builtin",
            clientId: "builtin-client.apps.googleusercontent.com",
            editable: true,
            missing: null,
          };
          const before = yield* client["oauth.providers"]();
          expect(before[0]).toEqual(builtin);
          expect(JSON.stringify(before)).not.toContain("builtin-secret");

          const { url, result } = yield* signIn(context);
          expect(result._tag).toBe("Success");
          expect(url.searchParams.get("client_id")).toBe(
            "builtin-client.apps.googleusercontent.com",
          );
          const [exchange] = context.tokens.grants("authorization_code");
          expect(exchange?.params["client_secret"]).toBe("builtin-secret");

          yield* client["oauth.setGoogleClient"]({
            clientId: "test-client.apps.googleusercontent.com",
            clientSecret: "test-secret",
          });
          expect((yield* client["oauth.providers"]())[0]).toMatchObject({
            source: "settings",
            clientId: "test-client.apps.googleusercontent.com",
          });

          yield* client["oauth.clearGoogleClient"]();
          expect((yield* client["oauth.providers"]())[0]).toEqual(builtin);
        }),
    ),
  );

  it.live("ignores a built-in Google client without a secret", () =>
    withOAuthApp(
      {
        env: noOAuthEnv,
        googleClient: { clientId: "builtin-client.apps.googleusercontent.com", clientSecret: " " },
      },
      ({ client }) =>
        Effect.gen(function* () {
          expect((yield* client["oauth.providers"]())[0]).toMatchObject({
            configured: false,
            source: "none",
          });
        }),
    ),
  );
});

describe("OAuth sign-in", () => {
  it.live("adds a Gmail account with PKCE and keeps the refresh token in the secret store", () =>
    withOAuthApp({}, (context) =>
      Effect.gen(function* () {
        const { url, page, result } = yield* signIn(context);
        expect(page.status).toBe(200);
        if (result._tag !== "Success") throw new Error(result.failure.message);
        const account = result.success;
        expect(account).toMatchObject({
          preset: "gmail",
          email: "jane@example.com",
          displayName: "Jane Doe",
          auth: { _tag: "oauth", provider: "google" },
          config: { imap: { host: "imap.gmail.com" }, username: "jane@example.com" },
        });

        const [exchange] = context.tokens.grants("authorization_code");
        expect(exchange?.params["redirect_uri"]).toBe("http://127.0.0.1:4870/oauth/callback");
        expect(exchange?.params["client_secret"]).toBe("test-secret");
        expect(challengeFor(exchange?.params["code_verifier"] ?? "")).toBe(
          url.searchParams.get("code_challenge"),
        );

        const secrets = yield* SecretStore;
        const stored = yield* secrets.get(account.id);
        expect(Option.map(stored, Redacted.value)).toEqual(Option.some("refresh-1"));
        expect(context.mail.logins).toContainEqual({ user: "jane@example.com", method: "oauth" });

        const listed = JSON.stringify(yield* context.client["accounts.list"]());
        expect(listed).not.toContain("refresh-1");
        expect(listed).not.toContain("access-1");

        yield* eventually(
          accountStatus(context.client).pipe(
            Effect.map((status) =>
              status?._tag === "idle" && status.lastSyncedAt !== null ? status : undefined,
            ),
          ),
        );
      }),
    ),
  );

  it.live("adds a Microsoft work account as a public client", () =>
    withOAuthApp({ microsoftClientId: "00000000-0000-0000-0000-000000000000" }, (context) =>
      Effect.gen(function* () {
        const { result, url } = yield* signIn(context, {
          provider: "microsoft",
          loginHint: " jane@example.com ",
          claims: { preferred_username: "jane@example.com", name: "Jane Doe" },
        });
        expect(url.searchParams.get("login_hint")).toBe("jane@example.com");
        if (result._tag !== "Success") throw new Error(result.failure.message);
        expect(result.success).toMatchObject({
          preset: "outlook",
          auth: { _tag: "oauth", provider: "microsoft" },
          config: { imap: { host: "outlook.office365.com" } },
        });
        const [exchange] = context.tokens.grants("authorization_code");
        expect(exchange?.params["client_id"]).toBe("00000000-0000-0000-0000-000000000000");
        expect(exchange?.params["client_secret"]).toBeUndefined();
        expect(exchange?.params["redirect_uri"]).toBe("http://localhost:4870/oauth/callback");
      }),
    ),
  );

  it.live("rejects an unknown state without requesting a token", () =>
    withOAuthApp({}, (context) =>
      Effect.gen(function* () {
        const logins = yield* OAuthLogins;
        const page = yield* logins.callback({ state: "forged", code: "code-1" });
        expect(page).toMatchObject({ status: 400, title: "Sign-in link not recognized" });
        expect(context.tokens.requests).toEqual([]);
      }),
    ),
  );

  it.live("accepts a state only once", () =>
    withOAuthApp({}, (context) =>
      Effect.gen(function* () {
        const logins = yield* OAuthLogins;
        const { state, page } = yield* signIn(context);
        expect(page.status).toBe(200);
        context.tokens.grantCode("code-again", jane);
        const replay = yield* logins.callback({ state, code: "code-again" });
        expect(replay).toMatchObject({ status: 400, title: "Sign-in link not recognized" });
        expect(context.tokens.grants("authorization_code")).toHaveLength(1);
      }),
    ),
  );

  it.live("rejects an expired state", () =>
    withOAuthApp({ ttl: Duration.millis(1) }, (context) =>
      Effect.gen(function* () {
        const logins = yield* OAuthLogins;
        const started = yield* context.client["oauth.start"]({
          provider: "google",
          displayName: "",
          accountId: null,
        });
        yield* Effect.sleep("20 millis");
        const state = new URL(started.authorizeUrl).searchParams.get("state") ?? "";
        const page = yield* logins.callback({ state, code: "code-1" });
        expect(page).toMatchObject({ status: 400, title: "Sign-in expired" });
        const error = yield* context.client["oauth.finish"]({ loginId: started.loginId }).pipe(
          Effect.flip,
        );
        expect(error.message).toContain("expired");
        expect(context.tokens.requests).toEqual([]);
        expect(yield* context.client["accounts.list"]()).toEqual([]);
      }),
    ),
  );

  it.live("reports a cancelled consent", () =>
    withOAuthApp({}, (context) =>
      Effect.gen(function* () {
        const logins = yield* OAuthLogins;
        const started = yield* context.client["oauth.start"]({
          provider: "google",
          displayName: "",
          accountId: null,
        });
        const state = new URL(started.authorizeUrl).searchParams.get("state") ?? "";
        const page = yield* logins.callback({ state, error: "access_denied" });
        expect(page.status).toBe(400);
        const error = yield* context.client["oauth.finish"]({ loginId: started.loginId }).pipe(
          Effect.flip,
        );
        expect(error.message).toBe("Sign-in was cancelled.");
        expect(yield* context.client["accounts.list"]()).toEqual([]);
      }),
    ),
  );
});

describe("OAuth tokens", () => {
  it.live("refreshes a token that is about to expire and stores a rotated refresh token", () =>
    withOAuthApp(
      {
        configure: (tokens) => {
          tokens.expiresIn = 30;
          tokens.rotateRefreshTokens = true;
        },
      },
      (context) =>
        Effect.gen(function* () {
          const { result } = yield* signIn(context);
          if (result._tag !== "Success") throw new Error(result.failure.message);
          context.tokens.expiresIn = 3600;
          yield* eventually(
            accountStatus(context.client).pipe(
              Effect.map((status) =>
                status?._tag === "idle" && status.lastSyncedAt !== null ? status : undefined,
              ),
            ),
          );
          const [refresh] = context.tokens.grants("refresh_token");
          expect(refresh?.params).toMatchObject({
            refresh_token: "refresh-1",
            client_id: "test-client.apps.googleusercontent.com",
            client_secret: "test-secret",
          });
          const secrets = yield* SecretStore;
          const stored = yield* eventually(
            secrets
              .get(result.success.id)
              .pipe(
                Effect.map((value) =>
                  Option.isSome(value) &&
                  Redacted.value(value.value) === context.tokens.lastRefreshToken
                    ? value
                    : undefined,
                ),
              ),
          );
          expect(context.tokens.lastRefreshToken).not.toBe("refresh-1");
          expect(Option.map(stored, Redacted.value)).toEqual(
            Option.some(context.tokens.lastRefreshToken),
          );
        }),
    ),
  );

  it.live("refreshes once and retries when the server rejects the access token", () =>
    withOAuthApp({}, (context) =>
      Effect.gen(function* () {
        const { result } = yield* signIn(context);
        if (result._tag !== "Success") throw new Error(result.failure.message);
        context.mail.accessTokens.delete("access-1");
        yield* context.client["mail.send"]({
          draft: {
            accountId: result.success.id,
            to: [{ name: "Bob", address: "bob@example.com" }],
            cc: [],
            bcc: [],
            subject: "Lunch?",
            text: "Noon",
            replyToMessageId: null,
          },
        });
        expect(context.mail.sent).toHaveLength(1);
        expect(context.tokens.grants("refresh_token")).toHaveLength(1);
      }),
    ),
  );

  it.live("asks to sign in again when the refresh token is revoked, then resumes", () =>
    withOAuthApp(
      {
        configure: (tokens) => {
          tokens.expiresIn = 30;
          tokens.revoked.add("refresh-1");
        },
      },
      (context) =>
        Effect.gen(function* () {
          const { result } = yield* signIn(context);
          if (result._tag !== "Success") throw new Error(result.failure.message);
          const failed = yield* eventually(
            accountStatus(context.client).pipe(
              Effect.map((status) => (status?._tag === "error" ? status : undefined)),
            ),
          );
          expect(failed.signInRequired).toBe(true);
          expect(failed.message).toContain("Sign in again");

          context.tokens.expiresIn = 3600;
          const again = yield* signIn(context, { accountId: result.success.id });
          expect(again.url.searchParams.get("login_hint")).toBe("jane@example.com");
          if (again.result._tag !== "Success") throw new Error(again.result.failure.message);
          yield* eventually(
            accountStatus(context.client).pipe(
              Effect.map((status) =>
                status?._tag === "idle" && status.lastSyncedAt !== null ? status : undefined,
              ),
            ),
          );
          const secrets = yield* SecretStore;
          const stored = yield* secrets.get(result.success.id);
          expect(Option.map(stored, Redacted.value)).toEqual(Option.some("refresh-2"));
        }),
    ),
  );

  it.live(
    "needs attention after a revoked sign-in and keeps the last sync across a re-sign-in",
    () =>
      withOAuthApp({}, (context) =>
        Effect.gen(function* () {
          const { result } = yield* signIn(context);
          if (result._tag !== "Success") throw new Error(result.failure.message);
          const accountId = result.success.id;
          const accountHealth = context.client["environment.get"]().pipe(
            Effect.map(({ health }) => ({ status: health.status, account: health.accounts[0] })),
          );
          const synced = yield* eventually(
            accountHealth.pipe(Effect.map((health) => health.account?.lastSyncedAt ?? undefined)),
          );
          context.mail.unreachable = true;
          yield* context.client["accounts.syncNow"]({ accountId });
          yield* eventually(
            accountHealth.pipe(
              Effect.map((health) => (health.account?.lastError === null ? undefined : true)),
            ),
          );
          context.mail.unreachable = false;
          context.mail.accessTokens.clear();
          context.tokens.revoked.add("refresh-1");
          yield* context.client["accounts.syncNow"]({ accountId });
          const revoked = yield* eventually(
            accountHealth.pipe(
              Effect.map((health) =>
                health.account?.lastError?.reason === "signInRequired" ? health : undefined,
              ),
            ),
          );
          expect(revoked.status).toBe("attention");
          expect(revoked.account?.lastSyncedAt).toBe(synced);

          const gate = yield* Deferred.make<void>();
          context.mail.beforeFolderState = () => Deferred.await(gate);
          const again = yield* signIn(context, { accountId });
          if (again.result._tag !== "Success") throw new Error(again.result.failure.message);
          const signedIn = yield* accountHealth;
          expect(signedIn.account?.lastSyncedAt).toBe(synced);
          yield* Deferred.succeed(gate, undefined);
          const resumed = yield* eventually(
            accountHealth.pipe(
              Effect.map((health) => (health.account?.lastError === null ? health : undefined)),
            ),
          );
          expect(resumed.status).toBe("ok");
          expect(resumed.account?.lastSyncedAt).not.toBe(synced);
        }),
      ),
  );

  it.live("refuses a re-sign-in as a different address", () =>
    withOAuthApp({}, (context) =>
      Effect.gen(function* () {
        const { result } = yield* signIn(context);
        if (result._tag !== "Success") throw new Error(result.failure.message);
        const again = yield* signIn(context, {
          accountId: result.success.id,
          claims: { email: "john@example.com" },
        });
        expect(again.page.status).toBe(400);
        if (again.result._tag !== "Failure") throw new Error("Expected a failure");
        expect(again.result.failure.message).toBe(
          "You signed in as john@example.com, but this account is jane@example.com",
        );
      }),
    ),
  );

  it.live("removing an OAuth account deletes its refresh token", () =>
    withOAuthApp({}, (context) =>
      Effect.gen(function* () {
        const { result } = yield* signIn(context);
        if (result._tag !== "Success") throw new Error(result.failure.message);
        yield* context.client["accounts.remove"]({ accountId: result.success.id });
        const secrets = yield* SecretStore;
        expect(Option.isNone(yield* secrets.get(result.success.id))).toBe(true);
      }),
    ),
  );
});
