import { UnsubscribeError } from "@kinglet/contracts";
import { Context, Effect, Layer } from "effect";
import * as NodeDns from "node:dns";
import * as NodeHttps from "node:https";
import * as NodeNet from "node:net";

const blocked = new NodeNet.BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 127],
  ["64:ff9b::", 96],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  blocked.addSubnet(network, prefix, "ipv6");
}

const mappedIpv4 = (address: string) => /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];

export const isPublicAddress = (address: string): boolean => {
  const family = NodeNet.isIP(address);
  if (family === 0) return false;
  if (family === 4) return !blocked.check(address, "ipv4");
  const mapped = mappedIpv4(address);
  if (mapped !== undefined) return isPublicAddress(mapped);
  return !blocked.check(address, "ipv6");
};

export const guardedLookup: NodeNet.LookupFunction = (hostname, options, callback) => {
  NodeDns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error !== null) return callback(error, "", 0);
    const list = addresses as ReadonlyArray<NodeDns.LookupAddress>;
    const first = list[0];
    if (first === undefined || list.some((entry) => !isPublicAddress(entry.address))) {
      return callback(new Error("not a public address"), "", 0);
    }
    if (options.all === true) return callback(null, [...list]);
    callback(null, first.address, first.family);
  });
};

const TIMEOUT_MS = 15_000;
const DEADLINE_MS = 30_000;
const BODY = "List-Unsubscribe=One-Click";

const refused = (message: string) => new UnsubscribeError({ reason: "refused", message });
const failed = (message: string) => new UnsubscribeError({ reason: "failed", message });

export const checkUrl = (input: string) => {
  if (!URL.canParse(input)) return refused("The unsubscribe address of this message is not valid");
  const url = new URL(input);
  if (url.protocol !== "https:") return refused("The unsubscribe address is not an HTTPS address");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (NodeNet.isIP(host) !== 0 && !isPublicAddress(host)) {
    return refused("The unsubscribe address points at a local network address");
  }
  return url;
};

const post = (input: string) =>
  Effect.callback<void, UnsubscribeError>((resume) => {
    const url = checkUrl(input);
    if (!(url instanceof URL)) return resume(Effect.fail(url));
    const request = NodeHttps.request(
      url,
      {
        method: "POST",
        lookup: guardedLookup,
        timeout: TIMEOUT_MS,
        agent: false,
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "content-length": Buffer.byteLength(BODY),
        },
      },
      (response) => {
        const status = response.statusCode ?? 0;
        clearTimeout(deadline);
        response.destroy();
        resume(
          status >= 200 && status < 300
            ? Effect.void
            : Effect.fail(failed(`The sender's server answered ${status}`)),
        );
      },
    );
    const deadline = setTimeout(() => request.destroy(new Error("timeout")), DEADLINE_MS);
    request.on("timeout", () => request.destroy(new Error("timeout")));
    request.on("close", () => clearTimeout(deadline));
    request.on("error", (error) =>
      resume(
        Effect.fail(
          error.message === "not a public address"
            ? refused("The unsubscribe address points at a local network address")
            : failed(
                error.message === "timeout"
                  ? "The sender's server did not answer in time"
                  : "Could not reach the sender's server",
              ),
        ),
      ),
    );
    request.end(BODY);
    return Effect.sync(() => {
      clearTimeout(deadline);
      request.destroy();
    });
  });

export class UnsubscribeTransport extends Context.Service<
  UnsubscribeTransport,
  { readonly post: (url: string) => Effect.Effect<void, UnsubscribeError> }
>()("kinglet/mail/UnsubscribeTransport") {
  static readonly layer = Layer.succeed(UnsubscribeTransport, UnsubscribeTransport.of({ post }));
}
