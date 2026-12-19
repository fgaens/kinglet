import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import type { IsoDateTime } from "../src/baseSchemas.ts";
import {
  ApproveDeviceInput,
  describeUserAgent,
  Device,
  DeviceError,
  DeviceName,
  deviceNameProblem,
  DeviceRefusal,
  deviceRefusalReason,
  DeviceSession,
  PairingCode,
  PairingMatch,
  PairingProblem,
  PairingRequestInput,
  PairingStatus,
  PairingTicket,
  PairingWindow,
  SetDevicePermissionsInput,
  type DeviceId,
  type PairingRequestId,
} from "../src/devices.ts";
import { KingletRpcs } from "../src/rpc.ts";

const at = "2026-12-19T08:00:00.000Z" as IsoDateTime;
const deviceId = "5b1f0c7e-2d4a-4e8b-9a3c-6f7d8e9a0b1c" as DeviceId;
const requestId = "a3e5c7d9-1b2f-4a6c-8e0d-2f4b6d8a0c1e" as PairingRequestId;
const safari =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15";

const roundTrip = <S extends Schema.Codec<unknown, unknown>>(schema: S, value: S["Type"]) => {
  const json = Schema.encodeSync(Schema.fromJsonString(schema))(value);
  return Schema.decodeUnknownSync(Schema.fromJsonString(schema))(json);
};

const device: Device = {
  id: deviceId,
  name: "Jane's MacBook Air",
  permissions: ["mail", "assistant"],
  userAgent: safari,
  login: "jane@example.com",
  pairedAt: at,
  collectedAt: at,
  lastUsedAt: null,
};

const match: PairingMatch = {
  requestId,
  name: "Jane's iPhone",
  userAgent: safari,
  login: null,
  address: "100.64.0.7",
  requestedAt: at,
};

const session: DeviceSession = {
  device: { id: deviceId, name: "Jane's MacBook Air", permissions: ["mail"] },
  environment: { id: "3f2c8a51-7d4e-4b9a-8c1f-2e6d5a7b9c04", name: "Home Mac" },
  renew: true,
};

const windows: ReadonlyArray<PairingWindow> = [
  { _tag: "open", closesAt: at, attemptsLeft: 5 },
  { _tag: "closed", reason: "timeout" },
  { _tag: "closed", reason: "attempts" },
  { _tag: "closed", reason: "replaced" },
];

describe("device schemas", () => {
  it("round-trips devices, requests and sessions", () => {
    expect(roundTrip(Device, device)).toEqual(device);
    expect(roundTrip(Device, { ...device, permissions: ["mail"], collectedAt: null })).toEqual({
      ...device,
      permissions: ["mail"],
      collectedAt: null,
    });
    expect(roundTrip(PairingMatch, match)).toEqual(match);
    expect(roundTrip(DeviceSession, session)).toEqual(session);
    for (const window of windows) expect(roundTrip(PairingWindow, window)).toEqual(window);
    expect(roundTrip(ApproveDeviceInput, { requestId, assistant: true })).toEqual({
      requestId,
      assistant: true,
    });
    expect(roundTrip(SetDevicePermissionsInput, { deviceId, assistant: false })).toEqual({
      deviceId,
      assistant: false,
    });
    expect(roundTrip(PairingRequestInput, { name: "Jane's MacBook Air" })).toEqual({
      name: "Jane's MacBook Air",
    });
    expect(roundTrip(PairingTicket, { code: "482913", expiresIn: 300 })).toEqual({
      code: "482913",
      expiresIn: 300,
    });
    for (const status of ["pending", "approved", "denied", "expired"] as const)
      expect(roundTrip(PairingStatus, { status })).toEqual({ status });
    const problem: PairingProblem = { reason: "busy", message: "Try again later." };
    expect(roundTrip(PairingProblem, problem)).toEqual(problem);
    const error = new DeviceError({ reason: "wrongCode", message: "The code does not match." });
    expect(
      Schema.decodeUnknownSync(DeviceError)(Schema.encodeSync(DeviceError)(error)),
    ).toMatchObject({ reason: "wrongCode", message: "The code does not match." });
  });

  it("round-trips the build a host serves and reads a session from an older host", () => {
    const built = { ...session, build: "b7e3c1d9a2f4" };
    expect(roundTrip(DeviceSession, built)).toEqual(built);
    expect(roundTrip(DeviceSession, { ...session, build: null })).toEqual({
      ...session,
      build: null,
    });
    const older = Schema.decodeUnknownSync(DeviceSession)(JSON.parse(JSON.stringify(session)));
    expect(older).toEqual(session);
    expect("build" in older).toBe(false);
  });

  it("round-trips the refusal of the device endpoints and reads a missing body as signed out", () => {
    for (const reason of ["signedOut", "replaced"] as const) {
      expect(roundTrip(DeviceRefusal, { reason })).toEqual({ reason });
      expect(deviceRefusalReason({ reason })).toBe(reason);
    }
    expect(() => Schema.decodeUnknownSync(DeviceRefusal)({ reason: "revoked" })).toThrow();
    for (const body of [null, undefined, "Link this device first", {}, { reason: "revoked" }])
      expect(deviceRefusalReason(body)).toBe("signedOut");
  });

  it("rejects an unknown permission", () => {
    expect(() =>
      Schema.decodeUnknownSync(Device)({ ...device, permissions: ["mail", "admin"] }),
    ).toThrow();
  });

  it.each([
    ["Jane's MacBook Air\u202e", "invisible"],
    ["\u202dJane's iPhone", "invisible"],
    ["Jane\u200b's iPad", "invisible"],
    ["Jane\u00ad's iPad", "invisible"],
    ["\ufeffJane's iPad", "invisible"],
    ["Jane's\u0007 iPad", "control"],
    ["Jane's\niPad", "control"],
    ["Jane's\u0085iPad", "control"],
    ["", "required"],
    ["   ", "required"],
    ["x".repeat(65), "64"],
  ])("rejects the name %j", (name, message) => {
    expect(deviceNameProblem(name)).toContain(message);
    expect(() => Schema.decodeUnknownSync(DeviceName)(name)).toThrow();
    expect(() => Schema.decodeUnknownSync(PairingRequestInput)({ name })).toThrow();
  });

  it.each(["Jane's MacBook Air", "x".repeat(64), "Jänes Mäc 🐦", "  Office Mac  "])(
    "accepts the name %j",
    (name) => {
      expect(deviceNameProblem(name)).toBeNull();
      expect(Schema.decodeUnknownSync(DeviceName)(name)).toBe(name);
    },
  );

  it("accepts only a 6-digit code", () => {
    expect(Schema.decodeUnknownSync(PairingCode)("004821")).toBe("004821");
    for (const code of ["48291", "4829131", "48291a", " 482913", "４８２９１３"])
      expect(() => Schema.decodeUnknownSync(PairingCode)(code)).toThrow();
  });

  it("carries no session secret or sign-in key", () => {
    const fields = [
      Device,
      PairingMatch,
      DeviceSession,
      DeviceSession.fields.device,
      DeviceSession.fields.environment,
      ApproveDeviceInput,
      SetDevicePermissionsInput,
      PairingRequestInput,
      PairingTicket,
      PairingStatus,
      PairingProblem,
    ].flatMap((schema) => Object.keys(schema.fields));
    expect(
      fields.filter((field) => /key|secret|token|cookie|hash|session|instance/i.test(field)),
    ).toEqual([]);
    const encoded = JSON.stringify([
      Schema.encodeSync(Device)(device),
      Schema.encodeSync(PairingMatch)(match),
      Schema.encodeSync(DeviceSession)(session),
      ...windows.map((window) => Schema.encodeSync(PairingWindow)(window)),
    ]);
    expect(encoded.match(/"[^"]+":/g)?.join(" ")).not.toMatch(
      /key|secret|token|cookie|hash|session|instance/i,
    );
  });

  it("offers the device procedures", () => {
    expect([...KingletRpcs.requests.keys()].filter((tag) => tag.startsWith("devices."))).toEqual([
      "devices.list",
      "devices.events",
      "devices.openPairing",
      "devices.match",
      "devices.approve",
      "devices.deny",
      "devices.setPermissions",
      "devices.revoke",
    ]);
  });
});

describe("describeUserAgent", () => {
  it.each([
    [safari, "Safari on macOS"],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "Chrome on macOS",
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      "Edge on Windows",
    ],
    ["Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0", "Firefox on Linux"],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
      "Safari on iPhone",
    ],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) kinglet/0.1.0 Chrome/132.0.0.0 Electron/34.0.0 Safari/537.36",
      "Kinglet app on macOS",
    ],
    ["curl/8.7.1", "Unknown browser"],
    ["", "Unknown browser"],
  ])("describes %s", (agent, label) => {
    expect(describeUserAgent(agent)).toBe(label);
  });
});
