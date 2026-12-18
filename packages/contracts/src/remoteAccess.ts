import * as Schema from "effect/Schema";
import { IsoDateTime } from "./baseSchemas.ts";

export const REMOTE_ACCESS_DEFAULT_PORT = 4871;
export const REMOTE_PROBE_PATH = "/api/remote/probe";

export const RemoteAccessSetting = Schema.Struct({
  url: Schema.String,
  port: Schema.Int,
  enabled: Schema.Boolean,
});
export type RemoteAccessSetting = typeof RemoteAccessSetting.Type;

export const RemoteAccessUnavailable = Schema.Literals(["noInstance", "exposed"]);
export type RemoteAccessUnavailable = typeof RemoteAccessUnavailable.Type;

export const RemoteListenerState = Schema.Union([
  Schema.TaggedStruct("released", {}),
  Schema.TaggedStruct("listening", {}),
  Schema.TaggedStruct("portInUse", {}),
  Schema.TaggedStruct("failed", { message: Schema.String }),
]);
export type RemoteListenerState = typeof RemoteListenerState.Type;

export const RemoteRouteState = Schema.Union([
  Schema.TaggedStruct("unchecked", {}),
  Schema.TaggedStruct("reachable", { checkedAt: IsoDateTime }),
  Schema.TaggedStruct("unreachable", { checkedAt: IsoDateTime, message: Schema.String }),
]);
export type RemoteRouteState = typeof RemoteRouteState.Type;

export const RemoteAccess = Schema.Struct({
  setting: Schema.NullOr(RemoteAccessSetting),
  unavailable: Schema.NullOr(RemoteAccessUnavailable),
  listener: RemoteListenerState,
  route: RemoteRouteState,
  funnelSeenAt: Schema.NullOr(IsoDateTime),
  moved: Schema.Boolean,
});
export type RemoteAccess = typeof RemoteAccess.Type;

export const RemoteAccessInput = Schema.Struct({
  url: Schema.String,
  port: Schema.Int,
});
export type RemoteAccessInput = typeof RemoteAccessInput.Type;

export class RemoteAccessError extends Schema.TaggedError<RemoteAccessError>()(
  "RemoteAccessError",
  {
    reason: Schema.Literals([
      "invalidAddress",
      "invalidPort",
      "unavailable",
      "notConfigured",
      "write",
    ]),
    message: Schema.String,
  },
) {}

export interface RemoteAddress {
  readonly origin: string;
  readonly host: string;
  readonly httpsPort: number;
}

const ADDRESS_SHAPE = /^[a-z][a-z0-9+.-]*:\/\/[^/?#\s]+\/?$/i;

export const parseRemoteAddress = (input: string): RemoteAddress | string => {
  const trimmed = input.trim();
  if (trimmed === "") return "Enter the address, such as https://home-mac.tailnet-example.ts.net.";
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return "Enter an address such as https://home-mac.tailnet-example.ts.net.";
  }
  if (url.protocol !== "https:") return "The address must use HTTPS.";
  if (url.username !== "" || url.password !== "") return "Remove the user name from the address.";
  if (!ADDRESS_SHAPE.test(trimmed) || url.pathname !== "/" || url.search !== "" || url.hash !== "")
    return "Use only the host name and an optional port, without a path, query or fragment.";
  if (url.hostname === "") return "The address must name a host.";
  return {
    origin: url.origin,
    host: url.host,
    httpsPort: url.port === "" ? 443 : Number(url.port),
  };
};

export const remotePortProblem = (port: number) =>
  Number.isInteger(port) && port >= 1 && port <= 65535 ? null : "Use a port between 1 and 65535.";

const httpsPortOf = (url: string) => {
  const address = parseRemoteAddress(url);
  return typeof address === "string" ? 443 : address.httpsPort;
};

export const tailscaleServeCommand = (url: string, port: number) =>
  `tailscale serve --bg --https=${httpsPortOf(url)} http://127.0.0.1:${port}`;

export const tailscaleServeOffCommand = (url: string) =>
  `tailscale serve --https=${httpsPortOf(url)} off`;
