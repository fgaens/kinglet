import {
  SenderError,
  normalizeSender,
  type DestinationSummary,
  type IsoDateTime,
  type SenderDestination,
  type SenderNotify,
  type SideDestination,
} from "@kinglet/contracts";
import { Context, Effect, Layer } from "effect";
import { ServerSettingsStore } from "../settings/ServerSettings.ts";
import { MailActions } from "./MailActions.ts";
import { MailEvents } from "./MailEvents.ts";
import { MailStore, type ListScope } from "./MailStore.ts";
import { SenderStore } from "./SenderStore.ts";

const make = Effect.gen(function* () {
  const store = yield* MailStore;
  const senders = yield* SenderStore;
  const events = yield* MailEvents;
  const actions = yield* MailActions;
  const settings = yield* ServerSettingsStore;

  const listOptions = Effect.map(settings.get, (current) => ({
    hideScreened: current.screener.enabled,
  }));

  const setDestination = Effect.fn("MailDestinations.setDestination")(function* (
    addresses: ReadonlyArray<string>,
    destination: SenderDestination,
  ) {
    const normalized = [
      ...new Set(addresses.map(normalizeSender).filter((address) => address !== "")),
    ];
    if (normalized.length === 0) {
      return yield* new SenderError({
        reason: "invalidAddress",
        message: "Give at least one sender address",
      });
    }
    yield* senders.setDestination(normalized, destination, new Date().toISOString() as IsoDateTime);
    yield* events.publish({ _tag: "SendersChanged" });
    return normalized;
  });

  const setNotify = Effect.fn("MailDestinations.setNotify")(function* (
    addresses: ReadonlyArray<string>,
    notify: SenderNotify,
  ) {
    const normalized = [
      ...new Set(addresses.map(normalizeSender).filter((address) => address !== "")),
    ];
    if (normalized.length === 0) {
      return yield* new SenderError({
        reason: "invalidAddress",
        message: "Give at least one sender address",
      });
    }
    yield* senders.setNotify(normalized, notify, new Date().toISOString() as IsoDateTime);
    yield* events.publish({ _tag: "SendersChanged" });
    return normalized;
  });

  const summary = Effect.gen(function* () {
    const unread = yield* store.unreadByDestination(yield* listOptions);
    const counts = yield* senders.sendersPerDestination;
    const entry = (destination: SenderDestination) => ({
      senders: counts.get(destination) ?? 0,
      unread: unread.get(destination) ?? 0,
    });
    return {
      imbox: entry("imbox"),
      feed: entry("feed"),
      paperTrail: entry("paperTrail"),
      proposals: yield* senders.countProposals,
      unsuggested: yield* senders.countUnsuggestedForDestinations,
    } satisfies DestinationSummary;
  });

  const bundles = (destination: SideDestination, showPending = false) =>
    Effect.flatMap(listOptions, (options) =>
      store.bundles(destination, { ...options, showPending }),
    );

  const applySuggestions = Effect.gen(function* () {
    const applied = yield* senders.applyProposals(new Date().toISOString() as IsoDateTime);
    if (applied > 0) yield* events.publish({ _tag: "SendersChanged" });
    return applied;
  });

  const markAllRead = Effect.fn("MailDestinations.markAllRead")(function* (scope: ListScope) {
    const ids = yield* store.unreadIds(scope, yield* listOptions);
    if (ids.length > 0) yield* actions.setFlags(ids, { seen: true });
  });

  return {
    setDestination,
    setNotify,
    notifyOf: senders.notifyOf,
    summary,
    bundles,
    markAllRead,
    applySuggestions,
    list: (input: {
      readonly query?: string | undefined;
      readonly destination?: SenderDestination | undefined;
      readonly proposals?: boolean | undefined;
      readonly customNotify?: boolean | undefined;
      readonly limit: number;
    }) => senders.listAll(input),
  };
});

export class MailDestinations extends Context.Service<
  MailDestinations,
  Effect.Success<typeof make>
>()("kinglet/mail/MailDestinations") {
  static readonly layer = Layer.effect(MailDestinations, make);
}
