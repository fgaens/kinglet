import { Layer } from "effect";
import { OAuthClients } from "../oauth/OAuthClients.ts";
import { OAuthLogins } from "../oauth/OAuthLogins.ts";
import { OAuthTokens } from "../oauth/OAuthTokens.ts";
import { SecretStore } from "../secrets/SecretStore.ts";
import { ServerSettingsStore } from "../settings/ServerSettings.ts";
import { AccountDiscovery } from "./AccountDiscovery.ts";
import { DiscoveryTransport } from "./DiscoveryTransport.ts";
import { DraftSends } from "./DraftSends.ts";
import { DraftStore } from "./DraftStore.ts";
import { MailAccounts } from "./MailAccounts.ts";
import { MailActions } from "./MailActions.ts";
import { MailArrivals } from "./MailArrivals.ts";
import { MailComposer } from "./MailComposer.ts";
import { MailDestinations } from "./MailDestinations.ts";
import { MailEvents } from "./MailEvents.ts";
import { MailFollowUps } from "./MailFollowUps.ts";
import { MailMute } from "./MailMute.ts";
import { MailWatch } from "./MailWatch.ts";
import { MailProviders } from "./MailProviders.ts";
import { MailScreener } from "./MailScreener.ts";
import { MailSearch } from "./MailSearch.ts";
import { MailSnooze } from "./MailSnooze.ts";
import { MailStore } from "./MailStore.ts";
import { MailSync } from "./MailSync.ts";
import { MailUnsubscribe } from "./MailUnsubscribe.ts";
import { ReplyLater } from "./ReplyLater.ts";
import { ReplyLaterStore } from "./ReplyLaterStore.ts";
import { SenderStore } from "./SenderStore.ts";
import { UnsubscribeTransport } from "./UnsubscribeTransport.ts";

export const MailCore = MailSync.layer.pipe(
  Layer.provideMerge(MailArrivals.layer),
  Layer.provideMerge(
    Layer.mergeAll(
      MailStore.layer,
      SenderStore.layer,
      ReplyLaterStore.layer,
      MailEvents.layer,
      OAuthTokens.layer,
    ),
  ),
);

export const MailFeatures = Layer.mergeAll(
  MailSnooze.layer,
  MailFollowUps.layer,
  MailMute.layer,
  MailWatch.layer,
  MailScreener.layer,
  MailDestinations.layer,
  ReplyLater.layer,
  MailUnsubscribe.layer,
  AccountDiscovery.layer,
  DraftSends.layer,
).pipe(
  Layer.provideMerge(
    Layer.mergeAll(MailAccounts.layer, MailComposer.layer, MailActions.layer, DraftStore.layer),
  ),
);

export const MailLive = OAuthLogins.layer.pipe(
  Layer.provideMerge(MailSearch.layer),
  Layer.provideMerge(MailFeatures),
  Layer.provideMerge(MailCore),
  Layer.provideMerge(OAuthClients.layer),
  Layer.provideMerge(
    Layer.mergeAll(
      SecretStore.layer,
      MailProviders.layer,
      ServerSettingsStore.layer,
      UnsubscribeTransport.layer,
      DiscoveryTransport.layer,
    ),
  ),
);
