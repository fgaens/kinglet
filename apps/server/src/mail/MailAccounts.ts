import { AccountError, type AccountId, type AddImapAccountInput } from "@kinglet/contracts";
import { Context, Effect, Layer, Option, Redacted } from "effect";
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
    yield* Effect.scoped(
      providers
        .forKind("imap")
        .connect(target)
        .pipe(Effect.flatMap((connection) => connection.listFolders)),
    ).pipe(
      Effect.mapError(
        (error) =>
          new AccountError({
            reason: error.reason === "notFound" ? "protocol" : error.reason,
            message: error.message,
          }),
      ),
    );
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

  const remove = Effect.fn("MailAccounts.remove")(function* (accountId: AccountId) {
    yield* requireAccount(accountId);
    yield* sync.stop(accountId);
    yield* store.deleteAccount(accountId);
    yield* secrets.remove(accountId);
    yield* events.publish({ _tag: "AccountsChanged" });
    yield* events.publish({ _tag: "MailboxesChanged", accountId });
    yield* events.publish({ _tag: "MessagesChanged", accountId, mailboxIds: [] });
  });

  const syncNow = Effect.fn("MailAccounts.syncNow")(function* (accountId: AccountId) {
    yield* requireAccount(accountId);
    yield* sync.trigger(accountId);
  });

  return { addImap, remove, syncNow, list: store.listAccounts };
});

export class MailAccounts extends Context.Service<MailAccounts, Effect.Success<typeof make>>()(
  "kinglet/mail/MailAccounts",
) {
  static readonly layer = Layer.effect(MailAccounts, make);
}
