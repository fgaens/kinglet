import {
  ACCOUNT_SIGNATURE_MAX,
  AccountError,
  oauthProviderLabels,
  providerPresets,
  type Account,
  type AccountId,
  type AddImapAccountInput,
  type OAuthProvider,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Option, Redacted } from "effect";
import { OAuthTokens } from "../oauth/OAuthTokens.ts";
import type { TokenSet } from "../oauth/tokenEndpoint.ts";
import { SecretStore } from "../secrets/SecretStore.ts";
import { MailEvents } from "./MailEvents.ts";
import type { ConnectTarget } from "./MailProvider.ts";
import { MailProviders } from "./MailProviders.ts";
import { MailStore } from "./MailStore.ts";
import { MailSync } from "./MailSync.ts";

const make = Effect.gen(function* () {
  const store = yield* MailStore;
  const secrets = yield* SecretStore;
  const providers = yield* MailProviders;
  const sync = yield* MailSync;
  const events = yield* MailEvents;
  const tokens = yield* OAuthTokens;

  const toAccountError = (error: { readonly reason: string; readonly message: string }) =>
    new AccountError({
      reason: error.reason === "unreachable" || error.reason === "auth" ? error.reason : "protocol",
      message: error.message,
    });

  const verify = (target: ConnectTarget) =>
    Effect.scoped(
      providers
        .forKind("imap")
        .connect(target)
        .pipe(Effect.flatMap((connection) => connection.listFolders)),
    );

  const addImap = Effect.fn("MailAccounts.addImap")(function* (input: AddImapAccountInput) {
    const email = input.email.trim();
    const existing = yield* store.findAccount(email, input.imap.host);
    if (Option.isSome(existing)) {
      return yield* new AccountError({
        reason: "duplicate",
        message: `${email} is already connected`,
      });
    }
    const config = {
      imap: input.imap,
      smtp: input.smtp,
      username: input.username.trim() === "" ? email : input.username.trim(),
    };
    const password = Redacted.make(input.password);
    const target: ConnectTarget = { config, credentials: { _tag: "password", password } };
    yield* verify(target).pipe(Effect.mapError(toAccountError));
    const account = yield* store.insertAccount({
      preset: input.preset,
      email,
      displayName: input.displayName.trim(),
      config,
    });
    yield* secrets.set(account.id, password);
    yield* events.publish({ _tag: "AccountsChanged" });
    yield* sync.start(account.id);
    return account;
  });

  const oauthTarget = (provider: OAuthProvider, email: string, oauthTokens: TokenSet) => {
    const preset = providerPresets.find((entry) => entry.oauth === provider);
    if (preset === undefined || preset.imap === null || preset.smtp === null) {
      return Effect.die(new Error(`No preset for ${provider}`));
    }
    const target: ConnectTarget = {
      config: { imap: preset.imap, smtp: preset.smtp, username: email },
      credentials: { _tag: "oauth", accessToken: oauthTokens.accessToken },
    };
    const verified = verify(target).pipe(
      Effect.mapError((error) =>
        error.reason === "auth"
          ? new AccountError({
              reason: "auth",
              message: `${oauthProviderLabels[provider]} accepted the sign-in, but the mail server refused it. Check that IMAP is enabled for ${email}.`,
            })
          : toAccountError(error),
      ),
    );
    return Effect.succeed({ preset, target, verified });
  };

  const addOAuth = Effect.fn("MailAccounts.addOAuth")(function* (input: {
    readonly provider: OAuthProvider;
    readonly email: string;
    readonly displayName: string;
    readonly tokens: TokenSet;
  }) {
    const email = input.email.trim();
    const { preset, target, verified } = yield* oauthTarget(input.provider, email, input.tokens);
    const existing = yield* store.findAccount(email, target.config.imap.host);
    if (Option.isSome(existing)) {
      return yield* new AccountError({
        reason: "duplicate",
        message: `${email} is already connected`,
      });
    }
    if (Option.isNone(input.tokens.refreshToken)) {
      return yield* new AccountError({
        reason: "signIn",
        message: `${oauthProviderLabels[input.provider]} did not grant offline access. Try signing in again.`,
      });
    }
    yield* verified;
    const account = yield* store.insertAccount({
      preset: preset.id,
      email,
      displayName: input.displayName.trim(),
      config: target.config,
      auth: { _tag: "oauth", provider: input.provider },
    });
    yield* tokens.save(account.id, input.tokens);
    yield* events.publish({ _tag: "AccountsChanged" });
    yield* sync.start(account.id);
    return account;
  });

  const requireAccount = (accountId: AccountId) =>
    store.getAccount(accountId).pipe(
      Effect.flatMap(
        Option.match({
          onNone: () =>
            Effect.fail(new AccountError({ reason: "notFound", message: "Account not found" })),
          onSome: Effect.succeed,
        }),
      ),
    );

  const reauthorize = Effect.fn("MailAccounts.reauthorize")(function* (input: {
    readonly accountId: AccountId;
    readonly provider: OAuthProvider;
    readonly email: string;
    readonly tokens: TokenSet;
  }) {
    const account = yield* requireAccount(input.accountId);
    if (account.auth._tag !== "oauth" || account.auth.provider !== input.provider) {
      return yield* new AccountError({
        reason: "signIn",
        message: `${account.email} does not use ${oauthProviderLabels[input.provider]} sign-in`,
      });
    }
    if (account.email.toLowerCase() !== input.email.trim().toLowerCase()) {
      return yield* new AccountError({
        reason: "signIn",
        message: `You signed in as ${input.email.trim()}, but this account is ${account.email}`,
      });
    }
    const { verified } = yield* oauthTarget(input.provider, account.email, input.tokens);
    yield* verified;
    yield* sync.stop(account.id);
    yield* tokens.forget(account.id);
    yield* tokens.save(account.id, input.tokens);
    yield* store.setSyncStatus(account.id, { _tag: "idle", lastSyncedAt: null });
    yield* events.publish({ _tag: "AccountsChanged" });
    yield* sync.start(account.id);
    const refreshed: Account = { ...account, syncStatus: { _tag: "idle", lastSyncedAt: null } };
    return refreshed;
  });

  const remove = Effect.fn("MailAccounts.remove")(function* (accountId: AccountId) {
    yield* requireAccount(accountId);
    yield* sync.stop(accountId);
    yield* secrets.remove(accountId);
    yield* tokens.forget(accountId);
    yield* store.deleteAccount(accountId);
    yield* events.publish({ _tag: "AccountsChanged" });
    yield* events.publish({ _tag: "MailboxesChanged", accountId });
    yield* events.publish({ _tag: "MessagesChanged", accountId, mailboxIds: [] });
  });

  const syncNow = Effect.fn("MailAccounts.syncNow")(function* (accountId: AccountId) {
    yield* requireAccount(accountId);
    yield* sync.trigger(accountId);
  });

  const setSignature = Effect.fn("MailAccounts.setSignature")(function* (
    accountId: AccountId,
    signature: string,
  ) {
    yield* requireAccount(accountId);
    const trimmed = signature.trim();
    if (trimmed.length > ACCOUNT_SIGNATURE_MAX) {
      return yield* new AccountError({
        reason: "invalid",
        message: `A signature can be at most ${ACCOUNT_SIGNATURE_MAX} characters`,
      });
    }
    yield* store.setSignature(accountId, trimmed);
    yield* events.publish({ _tag: "AccountsChanged" });
  });

  const setColor = Effect.fn("MailAccounts.setColor")(function* (
    accountId: AccountId,
    color: Account["color"],
  ) {
    yield* requireAccount(accountId);
    yield* store.setColor(accountId, color);
    yield* events.publish({ _tag: "AccountsChanged" });
  });

  return {
    addImap,
    addOAuth,
    reauthorize,
    requireAccount,
    remove,
    syncNow,
    setSignature,
    setColor,
    list: store.listAccounts,
  };
});

export class MailAccounts extends Context.Service<MailAccounts, Effect.Success<typeof make>>()(
  "kinglet/mail/MailAccounts",
) {
  static readonly layer = Layer.effect(MailAccounts, make);
}
