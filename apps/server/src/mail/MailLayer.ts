import { Layer } from "effect";
import { SecretStore } from "../secrets/SecretStore.ts";
import { MailAccounts } from "./MailAccounts.ts";
import { MailActions } from "./MailActions.ts";
import { MailComposer } from "./MailComposer.ts";
import { MailEvents } from "./MailEvents.ts";
import { MailFollowUps } from "./MailFollowUps.ts";
import { MailMute } from "./MailMute.ts";
import { MailProviders } from "./MailProviders.ts";
import { MailSnooze } from "./MailSnooze.ts";
import { MailStore } from "./MailStore.ts";
import { MailSync } from "./MailSync.ts";

export const MailCore = MailSync.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(MailStore.layer, MailEvents.layer)),
);

export const MailFeatures = Layer.mergeAll(
  MailSnooze.layer,
  MailFollowUps.layer,
  MailMute.layer,
).pipe(
  Layer.provideMerge(Layer.mergeAll(MailAccounts.layer, MailComposer.layer, MailActions.layer)),
);

export const MailLive = MailFeatures.pipe(
  Layer.provideMerge(MailCore),
  Layer.provideMerge(Layer.mergeAll(SecretStore.layer, MailProviders.layer)),
);
