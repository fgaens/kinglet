import { NaiRpcs, type IsoDateTime } from "@nai/contracts";
import { Effect } from "effect";
import { ServerConfig } from "../config/ServerConfig.ts";
import { MailAccounts } from "../mail/MailAccounts.ts";
import { MailEvents } from "../mail/MailEvents.ts";
import { MailStore, sortMailboxes } from "../mail/MailStore.ts";
import { MailSync } from "../mail/MailSync.ts";

export const RpcHandlersLive = NaiRpcs.toLayer(
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const accounts = yield* MailAccounts;
    const store = yield* MailStore;
    const sync = yield* MailSync;
    const events = yield* MailEvents;

    return NaiRpcs.of({
      "server.getInfo": () =>
        Effect.succeed({
          version: config.version,
          dataDir: config.homeDir,
          startedAt: config.startedAt.toISOString() as IsoDateTime,
        }),
      "accounts.list": () => accounts.list,
      "accounts.addImap": (input) => accounts.addImap(input),
      "accounts.remove": ({ accountId }) => accounts.remove(accountId),
      "accounts.syncNow": ({ accountId }) => accounts.syncNow(accountId),
      "mailboxes.list": () =>
        store.listMailboxes().pipe(
          Effect.map((mailboxes) =>
            sortMailboxes(mailboxes).map(({ id, accountId, path, name, role, unread, total }) => ({
              id,
              accountId,
              path,
              name,
              role,
              unread,
              total,
            })),
          ),
        ),
      "mailboxes.open": ({ mailboxId }) => sync.openMailbox(mailboxId),
      "messages.list": ({ scope, limit }) =>
        Effect.gen(function* () {
          const messages = yield* store.listMessages(scope, limit + 1);
          const localCount = yield* store.countMessages(scope);
          const remoteTotal =
            scope._tag === "mailbox"
              ? yield* store
                  .getMailbox(scope.mailboxId)
                  .pipe(Effect.map((m) => (m._tag === "Some" ? m.value.total : 0)))
              : (yield* store.listMailboxes())
                  .filter((mailbox) => mailbox.role === "inbox")
                  .reduce((sum, mailbox) => sum + mailbox.total, 0);
          return {
            messages: messages.slice(0, limit).map((message) => message.summary),
            hasMoreLocal: messages.length > limit,
            hasMoreRemote: remoteTotal > localCount,
          };
        }),
      "messages.loadOlder": ({ scope }) => sync.loadOlder(scope),
      "messages.get": ({ messageId }) => sync.getDetail(messageId),
      "mail.events": () => events.stream,
    });
  }),
);
