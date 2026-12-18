import {
  DeviceError,
  PAIRING_ATTEMPTS,
  PAIRING_WINDOW_SECONDS,
  type ApproveDeviceInput,
  type Device,
  type DeviceId,
  type IsoDateTime,
  type PairingMatch,
  type PairingProblem,
  type PairingRequestId,
  type PairingState,
  type PairingTicket,
  type PairingWindow,
} from "@kinglet/contracts";
import {
  Clock,
  Context,
  Data,
  Effect,
  Layer,
  Option,
  Scope,
  Stream,
  SubscriptionRef,
} from "effect";
import * as NodeCrypto from "node:crypto";
import { RemoteAccess } from "./RemoteAccess.ts";
import { Devices, hashSecret, newSecret, type IssuedSession } from "./Devices.ts";

export const PAIRING_COOKIE = "__Host-kinglet-pairing";

const WINDOW_MS = PAIRING_WINDOW_SECONDS * 1000;
export const COLLECT_WITHIN_MS = 60_000;
export const PENDING_LIMIT = 3;
export const REQUEST_LIMIT = 10;
const REQUEST_PERIOD_MS = 10 * 60_000;
const REMEMBER_MS = 10 * 60_000;
const TEXT_MAX = 512;

export class PairingRefused extends Data.TaggedError("PairingRefused")<PairingProblem> {}

export interface PairingInput {
  readonly name: string;
  readonly userAgent: string | undefined;
  readonly login: string | undefined;
  readonly forwardedFor: string | undefined;
  readonly previous: string | undefined;
}

export interface PairingCreated {
  readonly ticket: PairingTicket;
  readonly secret: string;
}

type RequestState = "pending" | "approved" | "denied" | "collected" | "expired";

interface PairingRequest {
  readonly id: PairingRequestId;
  readonly code: string;
  readonly name: string;
  readonly userAgent: string;
  readonly login: string | null;
  readonly address: string | null;
  readonly requestedAt: number;
  readonly windowId: number;
  state: RequestState;
  deviceId: DeviceId | null;
}

interface OpenWindow {
  readonly id: number;
  readonly closesAt: number;
  readonly ref: SubscriptionRef.SubscriptionRef<PairingWindow>;
  attemptsLeft: number;
}

const clean = (value: string | undefined) => {
  const text = (value ?? "")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim()
    .slice(0, TEXT_MAX);
  return text === "" ? null : text;
};

const lastForwarded = (header: string | undefined) => {
  const hops = (header ?? "").split(",").map((hop) => hop.trim());
  return clean(hops.at(-1));
};

const iso = (ms: number) => new Date(ms).toISOString() as IsoDateTime;

const refused = (reason: PairingProblem["reason"], message: string) =>
  new PairingRefused({ reason, message });

const make = Effect.gen(function* () {
  const devices = yield* Devices;
  const remote = yield* RemoteAccess;
  const scope = yield* Scope.Scope;
  const requests = new Map<string, PairingRequest>();
  let window: OpenWindow | null = null;
  let windows = 0;
  let created: ReadonlyArray<number> = [];

  const forget = (now: number) => {
    for (const [key, request] of requests) {
      if (request.state !== "approved" && now - request.requestedAt >= REMEMBER_MS)
        requests.delete(key);
    }
  };

  const pending = () => [...requests.values()].filter((request) => request.state === "pending");

  const openState = (current: OpenWindow): PairingWindow => ({
    _tag: "open",
    closesAt: iso(current.closesAt),
    attemptsLeft: current.attemptsLeft,
  });

  const close = (id: number, reason: "timeout" | "attempts" | "replaced" | null) =>
    Effect.suspend(() => {
      if (window === null || window.id !== id) return Effect.void;
      const closing = window;
      window = null;
      for (const request of requests.values()) {
        if (request.windowId === id && request.state === "pending") request.state = "denied";
      }
      return reason === null
        ? Effect.void
        : SubscriptionRef.set(closing.ref, { _tag: "closed", reason });
    });

  const start = Effect.gen(function* () {
    if (window !== null) yield* close(window.id, "replaced");
    const now = yield* Clock.currentTimeMillis;
    windows += 1;
    const closesAt = now + WINDOW_MS;
    const ref = yield* SubscriptionRef.make<PairingWindow>({
      _tag: "open",
      closesAt: iso(closesAt),
      attemptsLeft: PAIRING_ATTEMPTS,
    });
    const opened: OpenWindow = { id: windows, closesAt, ref, attemptsLeft: PAIRING_ATTEMPTS };
    window = opened;
    return opened;
  });

  const open: Stream.Stream<PairingWindow, DeviceError> = Stream.unwrap(
    Effect.gen(function* () {
      if ((yield* remote.serving) === null) {
        return yield* new DeviceError({
          reason: "unavailable",
          message: "Turn on remote access before linking a device.",
        });
      }
      const opened = yield* Effect.acquireRelease(start, (current) => close(current.id, null));
      yield* Effect.forkScoped(
        Effect.sleep(WINDOW_MS).pipe(Effect.andThen(close(opened.id, "timeout"))),
      );
      return SubscriptionRef.changes(opened.ref).pipe(
        Stream.takeUntil((state) => state._tag === "closed"),
      );
    }),
  );

  const notOpen = new DeviceError({
    reason: "closed",
    message: "Link a device is not open. Choose Link a device again.",
  });

  const match = Effect.fn("Pairing.match")(function* (code: string) {
    const current = window;
    if (current === null) return yield* notOpen;
    const found = pending().find(
      (request) => request.windowId === current.id && request.code === code,
    );
    if (found !== undefined) {
      const result: PairingMatch = {
        requestId: found.id,
        name: found.name,
        userAgent: found.userAgent,
        login: found.login,
        address: found.address,
        requestedAt: iso(found.requestedAt),
      };
      return result;
    }
    current.attemptsLeft -= 1;
    if (current.attemptsLeft <= 0) {
      yield* close(current.id, "attempts");
      return yield* new DeviceError({
        reason: "wrongCode",
        message: `The code does not match. Link a device closed after ${PAIRING_ATTEMPTS} wrong codes.`,
      });
    }
    yield* SubscriptionRef.set(current.ref, openState(current));
    return yield* new DeviceError({
      reason: "wrongCode",
      message: `The code does not match. ${current.attemptsLeft} ${current.attemptsLeft === 1 ? "attempt" : "attempts"} left.`,
    });
  });

  const byId = (id: PairingRequestId) =>
    [...requests.values()].find((request) => request.id === id);

  const notPending = new DeviceError({
    reason: "notPending",
    message: "This request is no longer waiting. Ask the device to request access again.",
  });

  const expireUncollected = (request: PairingRequest, deviceId: DeviceId) =>
    Effect.sleep(COLLECT_WITHIN_MS).pipe(
      Effect.andThen(
        Effect.suspend(() => {
          if (request.state !== "approved") return Effect.void;
          request.state = "expired";
          return devices.removeUncollected(deviceId);
        }),
      ),
    );

  const approve = Effect.fn("Pairing.approve")(function* (input: ApproveDeviceInput) {
    const request = byId(input.requestId);
    if (request === undefined || request.state !== "pending") return yield* notPending;
    const device: Device = yield* devices.create({
      name: request.name,
      userAgent: request.userAgent,
      login: request.login,
      assistant: input.assistant,
    });
    if (request.state !== "pending") {
      yield* devices.removeUncollected(device.id);
      return yield* notPending;
    }
    request.state = "approved";
    request.deviceId = device.id;
    yield* Effect.forkIn(expireUncollected(request, device.id), scope);
    return device;
  });

  const deny = Effect.fn("Pairing.deny")(function* (id: PairingRequestId) {
    const request = byId(id);
    if (request === undefined || request.state !== "pending") return yield* notPending;
    request.state = "denied";
  });

  const uniqueCode = () => {
    const taken = new Set(pending().map((request) => request.code));
    for (;;) {
      const code = NodeCrypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
      if (!taken.has(code)) return code;
    }
  };

  const request = Effect.fn("Pairing.request")(function* (input: PairingInput) {
    const now = yield* Clock.currentTimeMillis;
    forget(now);
    const current = window;
    if (current === null) {
      return yield* refused(
        "closed",
        "Pairing is not open on the host. On the host, open Settings → Environments and choose Link a device first.",
      );
    }
    const previous =
      input.previous === undefined ? undefined : requests.get(hashSecret(input.previous));
    if (previous?.state === "pending") previous.state = "expired";
    created = created.filter((at) => now - at < REQUEST_PERIOD_MS);
    if (pending().length >= PENDING_LIMIT || created.length >= REQUEST_LIMIT) {
      return yield* refused(
        "busy",
        "Too many devices are asking to link right now. Try again later.",
      );
    }
    const secret = newSecret();
    const code = uniqueCode();
    requests.set(hashSecret(secret), {
      id: NodeCrypto.randomUUID() as PairingRequestId,
      code,
      name: input.name.trim(),
      userAgent: clean(input.userAgent) ?? "",
      login: clean(input.login),
      address: lastForwarded(input.forwardedFor),
      requestedAt: now,
      windowId: current.id,
      state: "pending",
      deviceId: null,
    });
    created = [...created, now];
    const result: PairingCreated = {
      secret,
      ticket: {
        code,
        expiresIn: Math.max(1, Math.ceil((current.closesAt - now) / 1000)),
      },
    };
    return result;
  });

  const status = Effect.fn("Pairing.status")(function* (secret: string | undefined) {
    forget(yield* Clock.currentTimeMillis);
    const request = secret === undefined ? undefined : requests.get(hashSecret(secret));
    const state: PairingState =
      request === undefined || request.state === "collected" || request.state === "expired"
        ? "expired"
        : request.state;
    return state;
  });

  const collect = Effect.fn("Pairing.collect")(function* (
    secret: string | undefined,
    login: string | undefined,
  ) {
    const key = secret === undefined ? undefined : hashSecret(secret);
    const request = key === undefined ? undefined : requests.get(key);
    if (request === undefined || request.state === "collected" || request.state === "expired")
      return yield* refused("expired", "This request has expired. Request access again.");
    if (request.state !== "approved" || request.deviceId === null)
      return yield* refused("notApproved", "The host has not approved this request.");
    if (request.login !== null && clean(login) !== request.login)
      return yield* refused("notApproved", "This request was made from another tailnet login.");
    request.state = "collected";
    const issued: Option.Option<IssuedSession> = yield* devices.collect(request.deviceId);
    if (key !== undefined) requests.delete(key);
    if (Option.isNone(issued))
      return yield* refused("expired", "This request has expired. Request access again.");
    return issued.value;
  });

  return { open, match, approve, deny, request, status, collect };
});

export class Pairing extends Context.Service<Pairing, Effect.Success<typeof make>>()(
  "kinglet/remote/Pairing",
) {
  static readonly layer = Layer.effect(Pairing, make);
}
