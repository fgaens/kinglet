import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { IsoDateTime } from "./baseSchemas.ts";

export const DEVICE_LIMIT = 20;
export const DEVICE_NAME_MAX = 64;
export const PAIRING_WINDOW_SECONDS = 300;
export const PAIRING_ATTEMPTS = 5;
export const PAIRING_CODE_LENGTH = 6;

export const PAIRING_PATH = "/api/pair";
export const PAIRING_COLLECT_PATH = "/api/pair/collect";
export const DEVICE_PATH = "/api/device";
export const DEVICE_RENEW_PATH = "/api/device/renew";
export const DEVICE_SIGN_OUT_PATH = "/api/device/sign-out";

export const deviceNameProblem = (name: string) => {
  if (/[\p{Cc}\p{Cf}]/u.test(name)) return "Remove the control and invisible characters.";
  const trimmed = name.trim();
  if (trimmed === "") return "A name is required.";
  if ([...trimmed].length > DEVICE_NAME_MAX) return `Use at most ${DEVICE_NAME_MAX} characters.`;
  return null;
};

export const DeviceName = Schema.String.check(
  Schema.makeFilter((name) => deviceNameProblem(name) ?? undefined),
);

export const isPairingCode = (code: string) =>
  new RegExp(`^\\d{${PAIRING_CODE_LENGTH}}$`).test(code);

export const PairingCode = Schema.String.check(
  Schema.makeFilter((code) =>
    isPairingCode(code) ? undefined : `Enter the ${PAIRING_CODE_LENGTH}-digit code`,
  ),
);

export const DeviceId = Schema.String.pipe(Schema.brand("DeviceId"));
export type DeviceId = typeof DeviceId.Type;

export const PairingRequestId = Schema.String.pipe(Schema.brand("PairingRequestId"));
export type PairingRequestId = typeof PairingRequestId.Type;

export const DevicePermission = Schema.Literals(["mail", "assistant"]);
export type DevicePermission = typeof DevicePermission.Type;

export const DEVICE_PERMISSION_LABELS: Record<DevicePermission, string> = {
  mail: "Mail",
  assistant: "Assistant",
};

export const Device = Schema.Struct({
  id: DeviceId,
  name: Schema.String,
  permissions: Schema.Array(DevicePermission),
  userAgent: Schema.String,
  login: Schema.NullOr(Schema.String),
  pairedAt: IsoDateTime,
  collectedAt: Schema.NullOr(IsoDateTime),
  lastUsedAt: Schema.NullOr(IsoDateTime),
});
export type Device = typeof Device.Type;

export const PairingWindow = Schema.Union([
  Schema.TaggedStruct("open", { closesAt: IsoDateTime, attemptsLeft: Schema.Int }),
  Schema.TaggedStruct("closed", {
    reason: Schema.Literals(["timeout", "attempts", "replaced"]),
  }),
]);
export type PairingWindow = typeof PairingWindow.Type;

export const PairingMatch = Schema.Struct({
  requestId: PairingRequestId,
  name: Schema.String,
  userAgent: Schema.String,
  login: Schema.NullOr(Schema.String),
  address: Schema.NullOr(Schema.String),
  requestedAt: IsoDateTime,
});
export type PairingMatch = typeof PairingMatch.Type;

export const ApproveDeviceInput = Schema.Struct({
  requestId: PairingRequestId,
  assistant: Schema.Boolean,
});
export type ApproveDeviceInput = typeof ApproveDeviceInput.Type;

export const SetDevicePermissionsInput = Schema.Struct({
  deviceId: DeviceId,
  assistant: Schema.Boolean,
});
export type SetDevicePermissionsInput = typeof SetDevicePermissionsInput.Type;

export class DeviceError extends Schema.TaggedError<DeviceError>()("DeviceError", {
  reason: Schema.Literals([
    "unavailable",
    "closed",
    "wrongCode",
    "notPending",
    "limit",
    "notFound",
  ]),
  message: Schema.String,
}) {}

export const PairingRequestInput = Schema.Struct({ name: DeviceName });
export type PairingRequestInput = typeof PairingRequestInput.Type;

export const PairingTicket = Schema.Struct({
  code: PairingCode,
  expiresIn: Schema.Int,
});
export type PairingTicket = typeof PairingTicket.Type;

export const PairingState = Schema.Literals(["pending", "approved", "denied", "expired"]);
export type PairingState = typeof PairingState.Type;

export const PairingStatus = Schema.Struct({ status: PairingState });
export type PairingStatus = typeof PairingStatus.Type;

export const PairingProblem = Schema.Struct({
  reason: Schema.Literals(["closed", "busy", "invalidName", "notApproved", "expired"]),
  message: Schema.String,
});
export type PairingProblem = typeof PairingProblem.Type;

export const DeviceSession = Schema.Struct({
  device: Schema.Struct({
    id: DeviceId,
    name: Schema.String,
    permissions: Schema.Array(DevicePermission),
  }),
  environment: Schema.Struct({ id: Schema.String, name: Schema.String }),
  renew: Schema.Boolean,
  build: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type DeviceSession = typeof DeviceSession.Type;

export const DeviceRefusalReason = Schema.Literals(["signedOut", "replaced"]);
export type DeviceRefusalReason = typeof DeviceRefusalReason.Type;

export const DeviceRefusal = Schema.Struct({ reason: DeviceRefusalReason });
export type DeviceRefusal = typeof DeviceRefusal.Type;

const decodeRefusal = Schema.decodeUnknownOption(DeviceRefusal);

export const deviceRefusalReason = (body: unknown): DeviceRefusalReason =>
  Option.match(decodeRefusal(body), {
    onNone: () => "signedOut",
    onSome: (refusal) => refusal.reason,
  });

const browserOf = (agent: string) => {
  if (/\bEdg(e|A|iOS)?\//.test(agent)) return "Edge";
  if (/\bElectron\//.test(agent)) return "Kinglet app";
  if (/\b(Firefox|FxiOS)\//.test(agent)) return "Firefox";
  if (/\b(Chrome|CriOS|Chromium)\//.test(agent)) return "Chrome";
  if (/\bVersion\/[\d.]+.*\bSafari\//.test(agent)) return "Safari";
  return null;
};

const systemOf = (agent: string) => {
  if (/\biPhone\b/.test(agent)) return "iPhone";
  if (/\biPad\b/.test(agent)) return "iPad";
  if (/\bAndroid\b/.test(agent)) return "Android";
  if (/\bCrOS\b/.test(agent)) return "ChromeOS";
  if (/\b(Macintosh|Mac OS X)\b/.test(agent)) return "macOS";
  if (/\bWindows\b/.test(agent)) return "Windows";
  if (/\bLinux\b/.test(agent)) return "Linux";
  return null;
};

export const describeUserAgent = (agent: string) => {
  const browser = browserOf(agent);
  const system = systemOf(agent);
  if (browser !== null && system !== null) return `${browser} on ${system}`;
  return browser ?? system ?? "Unknown browser";
};
