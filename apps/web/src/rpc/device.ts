import {
  DEVICE_PATH,
  DEVICE_RENEW_PATH,
  DEVICE_SIGN_OUT_PATH,
  deviceRefusalReason,
  DeviceSession,
  PAIRING_COLLECT_PATH,
  PAIRING_PATH,
  PairingProblem,
  PairingStatus,
  PairingTicket,
  type DeviceRefusalReason,
  type PairingState,
} from "@kinglet/contracts";
import { Option, Schema } from "effect";
import type { UnreachableReason } from "../worker/serviceWorker.ts";
import { takeKeyFromUrl } from "./session.ts";

export type Listener =
  | { readonly _tag: "administrative" }
  | { readonly _tag: "unlinked"; readonly reason: DeviceRefusalReason }
  | { readonly _tag: "linked"; readonly session: DeviceSession }
  | {
      readonly _tag: "unavailable";
      readonly reason?: UnreachableReason;
      readonly cached?: boolean;
    };

export type PairingAnswer =
  | { readonly _tag: "ticket"; readonly ticket: PairingTicket }
  | { readonly _tag: "refused"; readonly problem: PairingProblem };

export type CollectAnswer =
  | { readonly _tag: "linked"; readonly session: DeviceSession }
  | { readonly _tag: "refused"; readonly problem: PairingProblem };

export interface DeviceApi {
  readonly request: (name: string) => Promise<PairingAnswer>;
  readonly status: () => Promise<PairingState | null>;
  readonly collect: () => Promise<CollectAnswer>;
  readonly renew: () => Promise<DeviceSession | null>;
  readonly signOut: () => Promise<boolean>;
}

type Request = typeof fetch;

const defaultRequest: Request = (input, init) => fetch(input, init);

const decodeSession = Schema.decodeUnknownOption(DeviceSession);
const decodeTicket = Schema.decodeUnknownOption(PairingTicket);
const decodeProblem = Schema.decodeUnknownOption(PairingProblem);
const decodeStatus = Schema.decodeUnknownOption(PairingStatus);

const TIMEOUT_MS = 10_000;
export const REMOTE_DETECT_TIMEOUT_MS = 4_000;

export const detectTimeout = (secure: boolean) => (secure ? REMOTE_DETECT_TIMEOUT_MS : TIMEOUT_MS);

const readJson = (response: Response): Promise<unknown> => response.json().catch(() => null);

const unreachable: PairingProblem = {
  reason: "expired",
  message: "Kinglet on the host could not be reached. Try again.",
};

const problemOf = (body: unknown) => Option.getOrElse(decodeProblem(body), () => unreachable);

const post = (request: Request, path: string, body?: unknown) =>
  request(path, {
    method: "POST",
    cache: "no-store",
    credentials: "same-origin",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    ...(body === undefined
      ? {}
      : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });

export const detectListener = async (
  request: Request = defaultRequest,
  secure: boolean = window.location.protocol === "https:",
): Promise<Listener> => {
  const fallback = (reason: UnreachableReason): Listener =>
    secure ? { _tag: "unavailable", reason } : { _tag: "administrative" };
  try {
    const response = await request(DEVICE_PATH, {
      cache: "no-store",
      credentials: "same-origin",
      signal: AbortSignal.timeout(detectTimeout(secure)),
    });
    if (response.status === 404) return { _tag: "administrative" };
    if (response.status === 401) {
      return { _tag: "unlinked", reason: deviceRefusalReason(await readJson(response)) };
    }
    if (response.status === 200) {
      const session = decodeSession(await readJson(response));
      if (Option.isSome(session)) return { _tag: "linked", session: session.value };
    }
    return fallback({ _tag: "status", status: response.status });
  } catch (error) {
    return fallback(
      error instanceof DOMException && error.name === "TimeoutError"
        ? { _tag: "timeout" }
        : { _tag: "network" },
    );
  }
};

export const isDeviceSignedOut = (request: Request = defaultRequest) =>
  request(DEVICE_PATH, {
    cache: "no-store",
    credentials: "same-origin",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).then(
    (response) => response.status === 401,
    () => false,
  );

export const prepareListener = async (
  target: Window = window,
  request: Request = defaultRequest,
) => {
  const listener = await detectListener(request, target.location.protocol === "https:");
  if (listener._tag === "administrative") takeKeyFromUrl(target);
  return listener;
};

export const makeDeviceApi = (request: Request = defaultRequest): DeviceApi => ({
  request: async (name) => {
    try {
      const response = await post(request, PAIRING_PATH, { name });
      const body = await readJson(response);
      if (response.ok) {
        const ticket = decodeTicket(body);
        if (Option.isSome(ticket)) return { _tag: "ticket", ticket: ticket.value };
      }
      return { _tag: "refused", problem: problemOf(body) };
    } catch {
      return { _tag: "refused", problem: unreachable };
    }
  },
  status: async () => {
    try {
      const response = await request(PAIRING_PATH, {
        cache: "no-store",
        credentials: "same-origin",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) return null;
      return Option.getOrNull(Option.map(decodeStatus(await readJson(response)), (s) => s.status));
    } catch {
      return null;
    }
  },
  collect: async () => {
    try {
      const response = await post(request, PAIRING_COLLECT_PATH);
      const body = await readJson(response);
      if (response.ok) {
        const session = decodeSession(body);
        if (Option.isSome(session)) return { _tag: "linked", session: session.value };
      }
      return { _tag: "refused", problem: problemOf(body) };
    } catch {
      return { _tag: "refused", problem: unreachable };
    }
  },
  renew: async () => {
    try {
      const response = await post(request, DEVICE_RENEW_PATH);
      if (!response.ok) return null;
      return Option.getOrNull(decodeSession(await readJson(response)));
    } catch {
      return null;
    }
  },
  signOut: async () => {
    try {
      const response = await post(request, DEVICE_SIGN_OUT_PATH);
      return response.ok || response.status === 401;
    } catch {
      return false;
    }
  },
});
