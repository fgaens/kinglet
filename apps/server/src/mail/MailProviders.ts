import type { Account } from "@nai/contracts";
import { Context, Layer } from "effect";
import { ImapAdapter } from "./imap/ImapAdapter.ts";
import type { MailProviderAdapter } from "./MailProvider.ts";

export class MailProviders extends Context.Service<
  MailProviders,
  { readonly forKind: (kind: Account["provider"]) => MailProviderAdapter }
>()("nai/mail/MailProviders") {
  static readonly layer = Layer.succeed(
    MailProviders,
    MailProviders.of({ forKind: () => ImapAdapter }),
  );
}
