import { KingletRpcs, type IsoDateTime } from "@kinglet/contracts";
import { Effect, Option, Stream, SubscriptionRef } from "effect";
import { AgentUsage } from "../agents/AgentUsage.ts";
import { AgentEvents } from "../agents/AgentEvents.ts";
import { AgentThreads } from "../agents/AgentThreads.ts";
import { MailRules } from "../agents/MailRules.ts";
import { MailTriage } from "../agents/MailTriage.ts";
import { ReplyDrafts } from "../agents/ReplyDrafts.ts";
import { SenderSuggestions } from "../agents/SenderSuggestions.ts";
import { WritingStyle } from "../agents/WritingStyle.ts";
import { AccessTokens } from "../agents/AccessTokens.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { Environment } from "../environment/Environment.ts";
import { EnvironmentName } from "../environment/EnvironmentName.ts";
import { DraftSends } from "../mail/DraftSends.ts";
import { DraftStore, type DraftAuthor } from "../mail/DraftStore.ts";
import { MailAccounts } from "../mail/MailAccounts.ts";
import { MailActions } from "../mail/MailActions.ts";
import { MailComposer } from "../mail/MailComposer.ts";
import { MailDestinations } from "../mail/MailDestinations.ts";
import { MailEvents } from "../mail/MailEvents.ts";
import { MailFollowUps } from "../mail/MailFollowUps.ts";
import { MailMute } from "../mail/MailMute.ts";
import { MailWatch } from "../mail/MailWatch.ts";
import { MailScreener } from "../mail/MailScreener.ts";
import { MailSearch } from "../mail/MailSearch.ts";
import { MailSnooze } from "../mail/MailSnooze.ts";
import { MailStore, sortMailboxes } from "../mail/MailStore.ts";
import { MailSync } from "../mail/MailSync.ts";
import { MailUnsubscribe } from "../mail/MailUnsubscribe.ts";
import { AccountDiscovery } from "../mail/AccountDiscovery.ts";
import { ReplyLater } from "../mail/ReplyLater.ts";
import { MailDelivery } from "../notifications/MailDelivery.ts";
import { Notifier } from "../notifications/Notifier.ts";
import { OAuthClients } from "../oauth/OAuthClients.ts";
import { OAuthLogins } from "../oauth/OAuthLogins.ts";
import { Devices } from "../remote/Devices.ts";
import { Pairing } from "../remote/Pairing.ts";
import { RemoteAccess } from "../remote/RemoteAccess.ts";
import { RemoteCaller } from "../remote/RemoteRpc.ts";
import { ServerSettingsStore } from "../settings/ServerSettings.ts";

export const RpcHandlersLive = KingletRpcs.toLayer(
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const environment = yield* Environment;
    const accounts = yield* MailAccounts;
    const store = yield* MailStore;
    const sync = yield* MailSync;
    const events = yield* MailEvents;
    const composer = yield* MailComposer;
    const actions = yield* MailActions;
    const snoozes = yield* MailSnooze;
    const followUps = yield* MailFollowUps;
    const mutes = yield* MailMute;
    const watches = yield* MailWatch;
    const threads = yield* AgentThreads;
    const agentEvents = yield* AgentEvents;
    const usage = yield* AgentUsage;
    const triage = yield* MailTriage;
    const notifier = yield* Notifier;
    const delivery = yield* MailDelivery;
    const oauthClients = yield* OAuthClients;
    const oauthLogins = yield* OAuthLogins;
    const settings = yield* ServerSettingsStore;
    const screener = yield* MailScreener;
    const suggestions = yield* SenderSuggestions;
    const destinations = yield* MailDestinations;
    const replyLater = yield* ReplyLater;
    const drafts = yield* ReplyDrafts;
    const writingStyle = yield* WritingStyle;
    const unsubscriber = yield* MailUnsubscribe;
    const discovery = yield* AccountDiscovery;
    const accessTokens = yield* AccessTokens;
    const rules = yield* MailRules;
    const search = yield* MailSearch;
    const remoteAccess = yield* RemoteAccess;
    const devices = yield* Devices;
    const pairing = yield* Pairing;
    const names = yield* EnvironmentName;
    const draftStore = yield* DraftStore;
    const draftSends = yield* DraftSends;

    const author = Effect.gen(function* () {
      const caller = yield* Effect.serviceOption(RemoteCaller);
      if (Option.isSome(caller)) {
        return { on: caller.value.name, by: caller.value.deviceId } satisfies DraftAuthor;
      }
      return { on: yield* SubscriptionRef.get(names.current), by: null } satisfies DraftAuthor;
    });

    return KingletRpcs.of({
      "server.getInfo": () =>
        Effect.succeed({
          version: config.version,
          dataDir: config.homeDir,
          startedAt: config.startedAt.toISOString() as IsoDateTime,
        }),
      "environment.get": () => environment.get,
      "environment.events": () => environment.stream,
      "environment.rename": ({ name }) => environment.rename(name),
      "settings.get": () => settings.get,
      "settings.update": ({ patch }) => settings.update(patch),
      "settings.events": () => settings.changes,
      "accounts.list": () => accounts.list,
      "accounts.addImap": (input) => accounts.addImap(input),
      "accounts.discover": ({ email }) => discovery.discover(email),
      "accounts.remove": ({ accountId }) => accounts.remove(accountId),
      "accounts.syncNow": ({ accountId }) => accounts.syncNow(accountId),
      "accounts.setSignature": ({ accountId, signature }) =>
        accounts.setSignature(accountId, signature),
      "accounts.setColor": ({ accountId, color }) => accounts.setColor(accountId, color),
      "oauth.providers": () => oauthClients.status,
      "oauth.setGoogleClient": (input) => oauthClients.setGoogleClient(input),
      "oauth.clearGoogleClient": () => oauthClients.clearGoogleClient,
      "oauth.start": (input) => oauthLogins.start(input),
      "oauth.finish": ({ loginId }) => oauthLogins.finish(loginId),
      "oauth.cancel": ({ loginId }) => oauthLogins.cancel(loginId),
      "mailboxes.list": () =>
        Effect.gen(function* () {
          const mailboxes = yield* store.listMailboxes();
          const hidden = yield* screener.hiddenUnreadByInbox;
          return sortMailboxes(mailboxes).map(
            ({ id, accountId, path, name, role, unread, total }) => ({
              id,
              accountId,
              path,
              name,
              role,
              unread: Math.max(unread - (hidden.get(id) ?? 0), 0),
              total,
            }),
          );
        }),
      "mailboxes.open": ({ mailboxId }) => sync.openMailbox(mailboxId),
      "messages.list": ({ scope, limit, pending }) =>
        Effect.gen(function* () {
          if (scope._tag === "search") return yield* search.list(scope, limit);
          const hideScreened = yield* screener.isEnabled;
          const messages = yield* store.listMessages(scope, limit + 1, {
            hideScreened,
            showPending: pending === "show",
          });
          const localCount = yield* store.countMessages(scope);
          const mailbox =
            scope._tag === "mailbox" ? yield* store.getMailbox(scope.mailboxId) : Option.none();
          const remoteTotal =
            scope._tag === "mailbox"
              ? Option.match(mailbox, { onNone: () => 0, onSome: (m) => m.total })
              : scope._tag !== "snoozed" && scope._tag !== "replyLater"
                ? (yield* store.listMailboxes())
                    .filter((mailbox) => mailbox.role === "inbox")
                    .reduce((sum, mailbox) => sum + mailbox.total, 0)
                : localCount;
          const listed = messages.slice(0, limit).map((message) => message.summary);
          const sorted =
            scope._tag === "mailbox"
              ? Option.exists(mailbox, (m) => m.role === "inbox")
              : scope._tag !== "snoozed" && scope._tag !== "replyLater";
          const status = sorted
            ? yield* delivery.listStatus(
                scope,
                { hideScreened },
                listed.map((message) => message.id),
              )
            : {};
          return {
            messages: listed,
            hasMoreLocal: messages.length > limit,
            hasMoreRemote: remoteTotal > localCount,
            ...status,
          };
        }),
      "messages.locate": ({ messageId }) => delivery.locate(messageId),
      "messages.loadOlder": ({ scope }) =>
        scope._tag === "search" ? Effect.asVoid(search.run(scope)) : sync.loadOlder(scope),
      "messages.get": ({ messageId, markSeen }) =>
        sync.getDetail(messageId, markSeen === undefined ? {} : { markSeen }),
      "messages.unsubscribe": ({ messageId }) => unsubscriber.unsubscribe(messageId),
      "messages.setFlags": ({ messageIds, flags }) => actions.setFlags(messageIds, flags),
      "messages.move": ({ messageIds, target }) => actions.move(messageIds, target),
      "messages.markAllRead": ({ scope }) =>
        scope._tag === "search" ? Effect.void : destinations.markAllRead(scope),
      "messages.delete": ({ messageIds }) => actions.delete(messageIds),
      "messages.snooze": ({ messageIds, until }) => snoozes.snooze(messageIds, until),
      "messages.unsnooze": ({ messageIds }) => snoozes.unsnooze(messageIds),
      "snooze.list": () => snoozes.list,
      "followUps.list": () => followUps.list,
      "followUps.dismiss": ({ id }) => followUps.dismiss(id),
      "replyLater.list": () => replyLater.list,
      "replyLater.add": ({ messageIds }) => replyLater.add(messageIds),
      "replyLater.remove": ({ ids }) => replyLater.remove(ids),
      "replyLater.draft": ({ id, provider }) => drafts.draft(id, provider),
      "replyLater.draftAll": ({ provider }) => drafts.draftAll(provider),
      "replyLater.discardDraft": ({ id }) => drafts.discard(id),
      "replyLater.cancelDrafts": () => drafts.cancelQueued(),
      "conversations.mute": ({ messageId }) => mutes.mute(messageId),
      "conversations.unmute": ({ id }) => mutes.unmute(id),
      "conversations.muted": () => mutes.list,
      "conversations.watch": ({ messageId }) => watches.watch(messageId),
      "conversations.unwatch": ({ id }) => watches.unwatch(id),
      "conversations.watched": () => watches.list,
      "mail.send": ({ draft }) => composer.send(draft),
      "mail.events": () => events.stream,
      "drafts.list": () => draftStore.list,
      "drafts.get": ({ id }) => Effect.map(draftStore.get(id), Option.getOrNull),
      "drafts.save": ({ id, baseVersion, content }) =>
        Effect.flatMap(author, (by) => draftStore.save(id, baseVersion, content, by)),
      "drafts.send": ({ id, baseVersion, content }) =>
        Effect.flatMap(author, (by) => draftSends.send(id, baseVersion, content, by)),
      "drafts.discard": ({ id }) => Effect.flatMap(author, (by) => draftStore.discard(id, by)),
      "writingStyle.learn": ({ provider }) => writingStyle.learn(provider),
      "agentAccess.list": () => accessTokens.list,
      "agentAccess.create": (input) => accessTokens.create(input),
      "agentAccess.revoke": ({ id }) => accessTokens.revoke(id),
      "triage.list": () => triage.list,
      "triage.run": ({ provider }) => triage.run(provider),
      "screener.summary": () => screener.summary,
      "screener.senders": ({ decision }) => screener.listSenders(decision),
      "screener.decide": ({ addresses, decision, destination }) =>
        Effect.asVoid(screener.decide(addresses, decision, destination)),
      "screener.suggest": ({ provider }) => suggestions.run(provider),
      "senders.summary": () => destinations.summary,
      "senders.list": (input) => destinations.list(input),
      "senders.bundles": ({ destination, pending }) =>
        destinations.bundles(destination, pending === "show"),
      "senders.setDestination": ({ addresses, destination }) =>
        Effect.asVoid(destinations.setDestination(addresses, destination)),
      "senders.setNotify": ({ addresses, notify }) =>
        Effect.asVoid(destinations.setNotify(addresses, notify)),
      "senders.applySuggestions": () => destinations.applySuggestions,
      "senders.suggest": ({ provider }) => suggestions.runForDestinations(provider),
      "agents.providers": () => threads.providerStatuses,
      "threads.list": () => threads.list,
      "threads.create": (input) => threads.create(input),
      "threads.get": ({ threadId }) => threads.get(threadId),
      "threads.send": ({ threadId, text }) => threads.send(threadId, text),
      "threads.retry": ({ threadId, provider }) => threads.retry(threadId, provider),
      "threads.interrupt": ({ threadId }) => threads.interrupt(threadId),
      "threads.respond": ({ threadId, approvalId, decision }) =>
        threads.respond(threadId, approvalId, decision),
      "threads.answer": ({ threadId, questionId, answers }) =>
        threads.answer(threadId, questionId, answers),
      "threads.unqueue": ({ threadId, queuedId }) => threads.unqueue(threadId, queuedId),
      "threads.sendQueued": ({ threadId, queuedId }) => threads.sendQueued(threadId, queuedId),
      "threads.delete": ({ threadId }) => threads.delete(threadId),
      "rules.run": ({ ruleId, scope }) => rules.run(ruleId, scope),
      "agent.events": () => agentEvents.stream,
      "remoteAccess.get": () => remoteAccess.get,
      "remoteAccess.events": () => remoteAccess.changes,
      "remoteAccess.turnOn": (input) => remoteAccess.turnOn(input),
      "remoteAccess.turnOff": () => remoteAccess.turnOff,
      "remoteAccess.remove": () => remoteAccess.remove,
      "remoteAccess.checkRoute": () => remoteAccess.checkRoute,
      "remoteAccess.dismissMoved": () => remoteAccess.dismissMoved,
      "devices.list": () => devices.list,
      "devices.events": () => devices.changes,
      "devices.openPairing": () => pairing.open,
      "devices.match": ({ code }) => pairing.match(code),
      "devices.approve": (input) => pairing.approve(input),
      "devices.deny": ({ requestId }) => pairing.deny(requestId),
      "devices.setPermissions": ({ deviceId, assistant }) =>
        devices.setAssistant(deviceId, assistant),
      "devices.revoke": ({ deviceId }) => devices.revoke(deviceId),
      "usage.get": () => usage.snapshot,
      "usage.refresh": () => usage.refresh,
      "notifications.events": () =>
        Stream.unwrap(
          Effect.map(Effect.serviceOption(RemoteCaller), (caller) =>
            Option.isSome(caller) && !caller.value.permissions.includes("assistant")
              ? Stream.filter(
                  notifier.stream,
                  (notification) =>
                    notification._tag === "NewMail" || notification._tag === "AlertWithdrawn",
                )
              : notifier.stream,
          ),
        ),
    });
  }),
);
