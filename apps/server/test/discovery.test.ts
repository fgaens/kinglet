import { it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { describe, expect } from "vitest";
import {
  autoconfigUrls,
  domainOf,
  mxParents,
  parseAutoconfig,
  presetForMx,
} from "../src/mail/autoconfig.ts";
import { DiscoveryTransport } from "../src/mail/DiscoveryTransport.ts";
import { makeClient, type Client } from "./support/mailClient.ts";
import { makeTestApp } from "./support/testApp.ts";

const config = (incoming: string, outgoing: string) => `<?xml version="1.0" encoding="UTF-8"?>
<clientConfig version="1.1">
  <emailProvider id="example.org">
    <domain>example.org</domain>
    ${incoming}
    ${outgoing}
  </emailProvider>
</clientConfig>`;

const imap = `<incomingServer type="imap">
      <hostname>imap.example.org</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <authentication>password-cleartext</authentication>
      <username>%EMAILADDRESS%</username>
    </incomingServer>`;

const smtp = `<outgoingServer type="smtp">
      <hostname>smtp.example.org</hostname>
      <port>587</port>
      <socketType>STARTTLS</socketType>
      <authentication>password-cleartext</authentication>
      <username>%EMAILADDRESS%</username>
    </outgoingServer>`;

describe("parseAutoconfig", () => {
  it("reads the IMAP and SMTP server", () => {
    expect(parseAutoconfig(config(imap, smtp), "jane@example.org")).toEqual({
      imap: { host: "imap.example.org", port: 993, security: "tls" },
      smtp: { host: "smtp.example.org", port: 587, security: "starttls" },
      username: "",
    });
  });

  it("skips POP3 and unencrypted servers", () => {
    const pop = `<incomingServer type="pop3">
      <hostname>pop.example.org</hostname><port>995</port><socketType>SSL</socketType>
    </incomingServer>`;
    const plain = `<incomingServer type="imap">
      <hostname>plain.example.org</hostname><port>143</port><socketType>plain</socketType>
    </incomingServer>`;
    expect(
      parseAutoconfig(config(`${pop}${plain}${imap}`, smtp), "jane@example.org")?.imap.host,
    ).toBe("imap.example.org");
    expect(parseAutoconfig(config(`${pop}${plain}`, smtp), "jane@example.org")).toBeNull();
  });

  it("fills in the placeholders", () => {
    const incoming = `<incomingServer type='imap'>
      <hostname>mail.%EMAILDOMAIN%</hostname><port>993</port><socketType>SSL</socketType>
      <username>%EMAILLOCALPART%</username>
    </incomingServer>`;
    expect(parseAutoconfig(config(incoming, smtp), "Jane@Example.org")).toEqual({
      imap: { host: "mail.example.org", port: 993, security: "tls" },
      smtp: { host: "smtp.example.org", port: 587, security: "starttls" },
      username: "jane",
    });
  });

  it("rejects a document without usable servers", () => {
    expect(parseAutoconfig("<html>Not found</html>", "jane@example.org")).toBeNull();
    expect(parseAutoconfig(config(imap, ""), "jane@example.org")).toBeNull();
    const badPort = imap.replace("993", "99999");
    expect(parseAutoconfig(config(badPort, smtp), "jane@example.org")).toBeNull();
    const badHost = imap.replace("imap.example.org", "imap.example.org/path?x=1");
    expect(parseAutoconfig(config(badHost, smtp), "jane@example.org")).toBeNull();
  });
});

describe("mail exchangers", () => {
  it("recognises the provider behind a custom domain", () => {
    expect(presetForMx(["aspmx.l.google.com", "alt1.aspmx.l.google.com"])).toBe("gmail");
    expect(presetForMx(["example-org.mail.protection.outlook.com."])).toBe("outlook");
    expect(presetForMx(["mx01.mail.icloud.com"])).toBe("icloud");
    expect(presetForMx(["in1-smtp.messagingengine.com"])).toBe("fastmail");
    expect(presetForMx(["mx.example.org", "notgoogle.com"])).toBeNull();
    expect(presetForMx([])).toBeNull();
  });

  it("derives the hosting provider's domains", () => {
    expect(mxParents(["mx1.mail.hosting.example", "mx.example.org"], "example.org")).toEqual([
      "mail.hosting.example",
      "hosting.example",
    ]);
  });

  it("validates the domain of an address", () => {
    expect(domainOf(" Jane@Example.org ")).toBe("example.org");
    for (const address of ["jane", "jane@", "@example.org", "jane@localhost", "a@b@example.org"]) {
      expect(domainOf(address), address).toBeNull();
    }
    expect(domainOf("jane@example.org/path")).toBeNull();
  });

  it("asks the domain first and never sends the address", () => {
    const urls = autoconfigUrls("example.org", ["mx.hosting.example"]);
    expect(urls).toEqual([
      "https://autoconfig.example.org/mail/config-v1.1.xml",
      "https://example.org/.well-known/autoconfig/mail/config-v1.1.xml",
      "https://autoconfig.thunderbird.net/v1.1/example.org",
      "https://autoconfig.thunderbird.net/v1.1/hosting.example",
    ]);
  });
});

interface Lookups {
  readonly mx: Record<string, ReadonlyArray<string>>;
  readonly documents: Record<string, string>;
  readonly asked: Array<string>;
}

const withDiscovery = <A, E>(
  lookups: Pick<Lookups, "mx" | "documents">,
  body: (client: Client, asked: ReadonlyArray<string>) => Effect.Effect<A, E>,
) => {
  const asked: Array<string> = [];
  const transport = Layer.succeed(
    DiscoveryTransport,
    DiscoveryTransport.of({
      resolveMx: (domain) =>
        Effect.sync(() => {
          asked.push(`mx:${domain}`);
          return lookups.mx[domain] ?? [];
        }),
      fetchText: (url) =>
        Effect.sync(() => {
          asked.push(url);
          return Option.fromNullishOr(lookups.documents[url]);
        }),
    }),
  );
  return Effect.gen(function* () {
    const client = yield* makeClient;
    return yield* body(client, asked);
  }).pipe(Effect.scoped, Effect.provide(makeTestApp({ discovery: transport })));
};

const provider = (preset: string, source: string) => ({
  preset,
  source,
  imap: null,
  smtp: null,
  username: "",
});

describe("discovering an account", () => {
  it.live("knows the big providers without looking anything up", () =>
    withDiscovery({ mx: {}, documents: {} }, (client, asked) =>
      Effect.gen(function* () {
        expect(yield* client["accounts.discover"]({ email: "jane@icloud.com" })).toEqual(
          provider("icloud", "domain"),
        );
        expect(yield* client["accounts.discover"]({ email: "Jane@GMAIL.com" })).toEqual(
          provider("gmail", "domain"),
        );
        expect(asked).toEqual([]);
      }),
    ),
  );

  it.live("finds Google Workspace and Microsoft 365 through the mail exchanger", () =>
    withDiscovery(
      {
        mx: {
          "example.org": ["aspmx.l.google.com"],
          "example.net": ["example-net.mail.protection.outlook.com"],
        },
        documents: {},
      },
      (client, asked) =>
        Effect.gen(function* () {
          expect(yield* client["accounts.discover"]({ email: "jane@example.org" })).toEqual(
            provider("gmail", "mx"),
          );
          expect(yield* client["accounts.discover"]({ email: "jane@example.net" })).toEqual(
            provider("outlook", "mx"),
          );
          expect(asked).toEqual(["mx:example.org", "mx:example.net"]);
        }),
    ),
  );

  it.live("reads the server settings the domain publishes", () =>
    withDiscovery(
      {
        mx: { "example.org": ["mx.example.org"] },
        documents: {
          "https://autoconfig.example.org/mail/config-v1.1.xml": config(imap, smtp),
        },
      },
      (client, asked) =>
        Effect.gen(function* () {
          expect(yield* client["accounts.discover"]({ email: "jane@example.org" })).toEqual({
            preset: "custom",
            source: "autoconfig",
            imap: { host: "imap.example.org", port: 993, security: "tls" },
            smtp: { host: "smtp.example.org", port: 587, security: "starttls" },
            username: "",
          });
          expect(asked.every((entry) => !entry.includes("jane"))).toBe(true);
        }),
    ),
  );

  it.live("falls back to the hosting provider's entry in the Thunderbird database", () =>
    withDiscovery(
      {
        mx: { "example.org": ["mx1.hosting.example"] },
        documents: {
          "https://autoconfig.thunderbird.net/v1.1/hosting.example": config(
            imap.replace("imap.example.org", "imap.hosting.example"),
            smtp.replace("smtp.example.org", "smtp.hosting.example"),
          ),
        },
      },
      (client) =>
        Effect.gen(function* () {
          const found = yield* client["accounts.discover"]({ email: "jane@example.org" });
          expect(found.source).toBe("autoconfig");
          expect(found.imap?.host).toBe("imap.hosting.example");
          expect(found.smtp?.host).toBe("smtp.hosting.example");
        }),
    ),
  );

  it.live("maps published settings of a known provider to its preset", () =>
    withDiscovery(
      {
        mx: {},
        documents: {
          "https://autoconfig.thunderbird.net/v1.1/example.org": config(
            imap.replace("imap.example.org", "imap.fastmail.com"),
            smtp.replace("smtp.example.org", "smtp.fastmail.com"),
          ),
        },
      },
      (client) =>
        Effect.gen(function* () {
          expect(yield* client["accounts.discover"]({ email: "jane@example.org" })).toEqual(
            provider("fastmail", "autoconfig"),
          );
        }),
    ),
  );

  it.live("reports when nothing is found", () =>
    withDiscovery({ mx: {}, documents: {} }, (client, asked) =>
      Effect.gen(function* () {
        expect(yield* client["accounts.discover"]({ email: "jane@example.org" })).toEqual(
          provider("custom", "none"),
        );
        const before = asked.length;
        expect(yield* client["accounts.discover"]({ email: "not an address" })).toEqual(
          provider("custom", "none"),
        );
        expect(asked).toHaveLength(before);
      }),
    ),
  );
});
