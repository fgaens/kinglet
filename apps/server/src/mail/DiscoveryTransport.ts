import { Context, Effect, Layer, Option } from "effect";
import * as NodeDns from "node:dns/promises";
import * as NodeHttps from "node:https";
import { guardedLookup } from "./UnsubscribeTransport.ts";

const DNS_TIMEOUT_MS = 3000;
const HTTP_TIMEOUT_MS = 4000;
const MAX_BYTES = 128 * 1024;
const MAX_REDIRECTS = 2;

const resolveMx = (domain: string) =>
  Effect.tryPromise(() =>
    new NodeDns.Resolver({ timeout: DNS_TIMEOUT_MS, tries: 1 }).resolveMx(domain),
  ).pipe(
    Effect.map((records) =>
      records
        .toSorted((a, b) => a.priority - b.priority)
        .map((record) => record.exchange.toLowerCase())
        .filter((exchange) => exchange !== "" && exchange !== "."),
    ),
    Effect.orElseSucceed((): Array<string> => []),
  );

const fetchText = (input: string, redirects = 0): Effect.Effect<Option.Option<string>> =>
  Effect.callback<Option.Option<string>>((resume) => {
    const none = () => resume(Effect.succeed(Option.none()));
    if (!URL.canParse(input) || new URL(input).protocol !== "https:") return none();
    const request = NodeHttps.get(
      input,
      { lookup: guardedLookup, timeout: HTTP_TIMEOUT_MS, agent: false },
      (response) => {
        const status = response.statusCode ?? 0;
        const location = response.headers.location;
        if (status >= 300 && status < 400 && location !== undefined && redirects < MAX_REDIRECTS) {
          response.destroy();
          clearTimeout(deadline);
          return resume(
            URL.canParse(location, input)
              ? fetchText(new URL(location, input).toString(), redirects + 1)
              : Effect.succeed(Option.none()),
          );
        }
        if (status !== 200) {
          response.destroy();
          return none();
        }
        const chunks: Array<Buffer> = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BYTES) return request.destroy(new Error("too large"));
          chunks.push(chunk);
        });
        response.on("error", none);
        response.on("end", () =>
          resume(Effect.succeed(Option.some(Buffer.concat(chunks).toString("utf8")))),
        );
      },
    );
    const deadline = setTimeout(() => request.destroy(new Error("timeout")), HTTP_TIMEOUT_MS);
    request.on("timeout", () => request.destroy(new Error("timeout")));
    request.on("close", () => clearTimeout(deadline));
    request.on("error", none);
    return Effect.sync(() => {
      clearTimeout(deadline);
      request.destroy();
    });
  });

export class DiscoveryTransport extends Context.Service<
  DiscoveryTransport,
  {
    readonly resolveMx: (domain: string) => Effect.Effect<ReadonlyArray<string>>;
    readonly fetchText: (url: string) => Effect.Effect<Option.Option<string>>;
  }
>()("kinglet/mail/DiscoveryTransport") {
  static readonly layer = Layer.succeed(
    DiscoveryTransport,
    DiscoveryTransport.of({ resolveMx, fetchText: (url) => fetchText(url) }),
  );

  static readonly none = Layer.succeed(
    DiscoveryTransport,
    DiscoveryTransport.of({
      resolveMx: () => Effect.succeed([]),
      fetchText: () => Effect.succeed(Option.none()),
    }),
  );
}
