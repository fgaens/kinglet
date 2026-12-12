import { Layer } from "effect";
import { SecretStore } from "../secrets/SecretStore.ts";
import { MailAccounts } from "./MailAccounts.ts";
import { MailEvents } from "./MailEvents.ts";
import { MailProviders } from "./MailProviders.ts";
import { MailStore } from "./MailStore.ts";
import { MailSync } from "./MailSync.ts";

export const MailCore = MailSync.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(MailStore.layer, MailEvents.layer)),
);

export const MailLive = MailAccounts.layer.pipe(
  Layer.provideMerge(MailCore),
  Layer.provideMerge(Layer.mergeAll(SecretStore.layer, MailProviders.layer)),
);
