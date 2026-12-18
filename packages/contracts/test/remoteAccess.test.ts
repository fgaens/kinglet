import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import type { IsoDateTime } from "../src/baseSchemas.ts";
import {
  parseRemoteAddress,
  RemoteAccess,
  RemoteAccessError,
  RemoteAccessInput,
  RemoteAccessSetting,
  remotePortProblem,
  tailscaleServeCommand,
  tailscaleServeOffCommand,
} from "../src/remoteAccess.ts";
import { KingletRpcs } from "../src/rpc.ts";

const at = "2026-12-18T08:00:00.000Z" as IsoDateTime;

const roundTrip = <S extends Schema.Codec<unknown, unknown>>(schema: S, value: S["Type"]) => {
  const json = Schema.encodeSync(Schema.fromJsonString(schema))(value);
  return Schema.decodeUnknownSync(Schema.fromJsonString(schema))(json);
};

const samples: ReadonlyArray<RemoteAccess> = [
  {
    setting: null,
    unavailable: null,
    listener: { _tag: "released" },
    route: { _tag: "unchecked" },
    funnelSeenAt: null,
    moved: true,
  },
  {
    setting: { url: "https://kinglet.tail1234.ts.net:8443", port: 4871, enabled: true },
    unavailable: null,
    listener: { _tag: "listening" },
    route: { _tag: "reachable", checkedAt: at },
    funnelSeenAt: at,
    moved: false,
  },
  {
    setting: { url: "https://kinglet.tail1234.ts.net", port: 4871, enabled: false },
    unavailable: "exposed",
    listener: { _tag: "portInUse" },
    route: { _tag: "unreachable", checkedAt: at, message: "The address answered 403." },
    funnelSeenAt: null,
    moved: false,
  },
  {
    setting: null,
    unavailable: "noInstance",
    listener: { _tag: "failed", message: "listen EACCES" },
    route: { _tag: "unchecked" },
    funnelSeenAt: null,
    moved: false,
  },
];

describe("remote access schemas", () => {
  it("round-trips every state", () => {
    for (const sample of samples) expect(roundTrip(RemoteAccess, sample)).toEqual(sample);
    expect(
      roundTrip(RemoteAccessInput, { url: "https://kinglet.tail1234.ts.net", port: 4871 }),
    ).toEqual({ url: "https://kinglet.tail1234.ts.net", port: 4871 });
    const error = new RemoteAccessError({ reason: "invalidAddress", message: "Use HTTPS." });
    expect(
      Schema.decodeUnknownSync(RemoteAccessError)(Schema.encodeSync(RemoteAccessError)(error)),
    ).toMatchObject({ reason: "invalidAddress", message: "Use HTTPS." });
  });

  it("rejects a port that is not a whole number", () => {
    expect(() =>
      Schema.decodeUnknownSync(RemoteAccessInput)({ url: "https://a.example", port: 4871.5 }),
    ).toThrow();
  });

  it("carries no sign-in key, session secret or instance", () => {
    expect(Object.keys(RemoteAccess.fields).toSorted()).toEqual(
      ["funnelSeenAt", "listener", "moved", "route", "setting", "unavailable"].toSorted(),
    );
    expect(Object.keys(RemoteAccessSetting.fields).toSorted()).toEqual(
      ["enabled", "port", "url"].toSorted(),
    );
    expect(Object.keys(RemoteAccessInput.fields).toSorted()).toEqual(["port", "url"].toSorted());
    const keys = JSON.stringify(samples.map((sample) => Schema.encodeSync(RemoteAccess)(sample)))
      .match(/"[^"]+":/g)
      ?.join(" ");
    expect(keys).not.toMatch(/key|secret|token|cookie|session|instance/i);
  });

  it("offers the remote access procedures", () => {
    expect(
      [...KingletRpcs.requests.keys()].filter((tag) => tag.startsWith("remoteAccess.")),
    ).toEqual([
      "remoteAccess.get",
      "remoteAccess.events",
      "remoteAccess.turnOn",
      "remoteAccess.turnOff",
      "remoteAccess.remove",
      "remoteAccess.checkRoute",
      "remoteAccess.dismissMoved",
    ]);
  });
});

describe("remote address", () => {
  it.each([
    ["https://kinglet.tail1234.ts.net", "https://kinglet.tail1234.ts.net", 443],
    ["https://kinglet.tail1234.ts.net/", "https://kinglet.tail1234.ts.net", 443],
    ["  HTTPS://Kinglet.Tail1234.TS.net  ", "https://kinglet.tail1234.ts.net", 443],
    ["https://kinglet.tail1234.ts.net:443", "https://kinglet.tail1234.ts.net", 443],
    ["https://kinglet.tail1234.ts.net:8443", "https://kinglet.tail1234.ts.net:8443", 8443],
  ])("accepts %s", (input, origin, httpsPort) => {
    expect(parseRemoteAddress(input)).toMatchObject({ origin, httpsPort });
  });

  it.each([
    ["http://kinglet.tail1234.ts.net", "The address must use HTTPS."],
    ["wss://kinglet.tail1234.ts.net", "The address must use HTTPS."],
    ["https://kinglet.tail1234.ts.net/mail", "without a path"],
    ["https://kinglet.tail1234.ts.net/?", "without a path"],
    ["https://kinglet.tail1234.ts.net?a=1", "without a path"],
    ["https://kinglet.tail1234.ts.net#inbox", "without a path"],
    ["https://jane:pw@kinglet.tail1234.ts.net", "user name"],
    ["kinglet.tail1234.ts.net", "Enter an address"],
    ["", "Enter the address"],
  ])("rejects %s", (input, message) => {
    expect(parseRemoteAddress(input)).toContain(message);
  });

  it("checks the port", () => {
    expect([0, 1, 4871, 65535, 65536, 4871.5].map(remotePortProblem)).toEqual([
      "Use a port between 1 and 65535.",
      null,
      null,
      null,
      "Use a port between 1 and 65535.",
      "Use a port between 1 and 65535.",
    ]);
  });

  it("builds the Serve commands for the external port", () => {
    expect(tailscaleServeCommand("https://kinglet.tail1234.ts.net", 4871)).toBe(
      "tailscale serve --bg --https=443 http://127.0.0.1:4871",
    );
    expect(tailscaleServeCommand("https://kinglet.tail1234.ts.net:8443", 4872)).toBe(
      "tailscale serve --bg --https=8443 http://127.0.0.1:4872",
    );
    expect(tailscaleServeOffCommand("https://kinglet.tail1234.ts.net")).toBe(
      "tailscale serve --https=443 off",
    );
  });
});
