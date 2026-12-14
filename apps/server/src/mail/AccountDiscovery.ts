import { guessPreset, type AccountDiscovery as Discovery, type PresetId } from "@kinglet/contracts";
import { Context, Effect, Layer, Option } from "effect";
import {
  autoconfigUrls,
  domainOf,
  parseAutoconfig,
  presetForImapHost,
  presetForMx,
} from "./autoconfig.ts";
import { DiscoveryTransport } from "./DiscoveryTransport.ts";

const notFound: Discovery = {
  preset: "custom",
  source: "none",
  imap: null,
  smtp: null,
  username: "",
};

const provider = (preset: PresetId, source: Discovery["source"]): Discovery => ({
  preset,
  source,
  imap: null,
  smtp: null,
  username: "",
});

const make = Effect.gen(function* () {
  const transport = yield* DiscoveryTransport;

  const discover = Effect.fn("AccountDiscovery.discover")(function* (email: string) {
    const domain = domainOf(email);
    if (domain === null) return notFound;
    const known = guessPreset(email.trim());
    if (known !== "custom") return provider(known, "domain");
    const mxHosts = yield* transport.resolveMx(domain);
    const byMx = presetForMx(mxHosts);
    if (byMx !== null) return provider(byMx, "mx");
    const documents = yield* Effect.forEach(
      autoconfigUrls(domain, mxHosts),
      (url) => transport.fetchText(url),
      { concurrency: "unbounded" },
    );
    for (const document of documents) {
      const settings = Option.isSome(document) ? parseAutoconfig(document.value, email) : null;
      if (settings === null) continue;
      const preset = presetForImapHost(settings.imap.host);
      if (preset !== null) return provider(preset, "autoconfig");
      return { preset: "custom", source: "autoconfig", ...settings } satisfies Discovery;
    }
    return notFound;
  });

  return { discover };
});

export class AccountDiscovery extends Context.Service<
  AccountDiscovery,
  Effect.Success<typeof make>
>()("kinglet/mail/AccountDiscovery") {
  static readonly layer = Layer.effect(AccountDiscovery, make);
}
