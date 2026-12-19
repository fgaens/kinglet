import * as Schema from "effect/Schema";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import type { DevicePermission } from "./devices.ts";
import { KingletRpcs } from "./rpc.ts";

export type RpcAccess = "local" | DevicePermission;

export type RpcTag<Group> = RpcGroup.Rpcs<Group>["_tag"];

export type RpcClassification<Group> = { readonly [Tag in RpcTag<Group>]: RpcAccess };

export const RPC_ACCESS = {
  "server.getInfo": "local",
  "environment.get": "mail",
  "environment.events": "mail",
  "environment.rename": "local",
  "settings.get": "mail",
  "settings.update": "local",
  "settings.events": "mail",
  "accounts.list": "mail",
  "accounts.addImap": "local",
  "accounts.discover": "local",
  "accounts.remove": "local",
  "accounts.syncNow": "mail",
  "accounts.setSignature": "local",
  "accounts.setColor": "local",
  "oauth.providers": "local",
  "oauth.setGoogleClient": "local",
  "oauth.clearGoogleClient": "local",
  "oauth.start": "local",
  "oauth.finish": "local",
  "oauth.cancel": "local",
  "mailboxes.list": "mail",
  "mailboxes.open": "mail",
  "messages.list": "mail",
  "messages.locate": "mail",
  "messages.loadOlder": "mail",
  "messages.get": "mail",
  "messages.unsubscribe": "mail",
  "messages.setFlags": "mail",
  "messages.move": "mail",
  "messages.markAllRead": "mail",
  "messages.delete": "mail",
  "messages.snooze": "mail",
  "messages.unsnooze": "mail",
  "snooze.list": "mail",
  "followUps.list": "mail",
  "conversations.mute": "mail",
  "conversations.unmute": "mail",
  "conversations.muted": "mail",
  "conversations.watch": "mail",
  "conversations.unwatch": "mail",
  "conversations.watched": "mail",
  "replyLater.list": "mail",
  "replyLater.add": "mail",
  "replyLater.remove": "mail",
  "replyLater.draft": "assistant",
  "replyLater.draftAll": "assistant",
  "replyLater.discardDraft": "mail",
  "replyLater.cancelDrafts": "mail",
  "followUps.dismiss": "mail",
  "mail.send": "mail",
  "mail.events": "mail",
  "drafts.list": "mail",
  "drafts.get": "mail",
  "drafts.save": "mail",
  "drafts.send": "mail",
  "drafts.discard": "mail",
  "triage.list": "mail",
  "triage.run": "assistant",
  "screener.summary": "mail",
  "screener.senders": "mail",
  "screener.decide": "mail",
  "screener.suggest": "assistant",
  "senders.summary": "mail",
  "senders.list": "mail",
  "senders.bundles": "mail",
  "senders.setDestination": "mail",
  "senders.setNotify": "mail",
  "senders.applySuggestions": "mail",
  "senders.suggest": "assistant",
  "agents.providers": "mail",
  "threads.list": "assistant",
  "threads.create": "assistant",
  "threads.get": "assistant",
  "threads.send": "assistant",
  "threads.retry": "assistant",
  "threads.interrupt": "assistant",
  "threads.respond": "assistant",
  "threads.answer": "assistant",
  "threads.unqueue": "assistant",
  "threads.sendQueued": "assistant",
  "threads.delete": "assistant",
  "agent.events": "assistant",
  "rules.run": "assistant",
  "writingStyle.learn": "local",
  "agentAccess.list": "local",
  "agentAccess.create": "local",
  "agentAccess.revoke": "local",
  "remoteAccess.get": "local",
  "remoteAccess.events": "local",
  "remoteAccess.turnOn": "local",
  "remoteAccess.turnOff": "local",
  "remoteAccess.remove": "local",
  "remoteAccess.checkRoute": "local",
  "remoteAccess.dismissMoved": "local",
  "devices.list": "local",
  "devices.events": "local",
  "devices.openPairing": "local",
  "devices.match": "local",
  "devices.approve": "local",
  "devices.deny": "local",
  "devices.setPermissions": "local",
  "devices.revoke": "local",
  "usage.get": "mail",
  "usage.refresh": "assistant",
  "notifications.events": "mail",
} as const satisfies RpcClassification<typeof KingletRpcs>;

type Classified = typeof RPC_ACCESS;

export type RpcTagsWith<Access extends RpcAccess> = {
  readonly [Tag in keyof Classified]: Classified[Tag] extends Access ? Tag : never;
}[keyof Classified];

export type LocalRpcTag = RpcTagsWith<"local">;
export type DeviceRpcTag = RpcTagsWith<DevicePermission>;

const tagsWith = <Access extends RpcAccess>(access: Access) =>
  (Object.keys(RPC_ACCESS) as Array<keyof Classified>).filter(
    (tag): tag is RpcTagsWith<Access> => RPC_ACCESS[tag] === access,
  );

export const LOCAL_RPCS: ReadonlyArray<LocalRpcTag> = tagsWith("local");

export const ASSISTANT_RPCS: ReadonlyArray<RpcTagsWith<"assistant">> = tagsWith("assistant");

export const rpcAccess = (tag: string): RpcAccess =>
  Object.hasOwn(RPC_ACCESS, tag) ? RPC_ACCESS[tag as keyof Classified] : "local";

export class DeviceAccessError extends Schema.TaggedError<DeviceAccessError>()(
  "DeviceAccessError",
  {
    reason: Schema.Literals(["permission", "signedOut"]),
    message: Schema.String,
  },
) {}

export class DeviceAccess extends RpcMiddleware.Service<DeviceAccess>()("kinglet/DeviceAccess", {
  error: DeviceAccessError,
}) {}

export class DeviceRpcs extends KingletRpcs.omit(...tagsWith("local")).middleware(DeviceAccess) {}
