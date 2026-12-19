import { describeUserAgent } from "@kinglet/contracts";
import type { Listener } from "../rpc/device.ts";
import {
  BUILD_META,
  LAUNCH_MESSAGE,
  WORKER_CACHE_PREFIX,
  WORKER_PATH,
  type UnreachableReason,
} from "../worker/serviceWorker.ts";
import { forgetHost } from "./connection.ts";
import { forgetDrafts } from "./drafts.ts";

export interface Platform {
  readonly userAgent: string;
  readonly touchPoints: number;
  readonly installed: boolean;
  readonly appleStandalone: boolean;
  readonly secure: boolean;
}

export type InstallHint = "safari" | "otherBrowser" | "inApp";

export const LAUNCH_ANSWER_MS = 500;
export const CHUNK_RELOAD_KEY = "kinglet.chunkReload";

export const INSTALL_HINTS: Record<InstallHint, string> = {
  safari:
    "Add Kinglet to your Home Screen first: tap Share, then Add to Home Screen. Open it from the Home Screen and link it there. Don't see Add to Home Screen? Open this page in Safari.",
  otherBrowser:
    "Add Kinglet to your Home Screen first: open the browser's Share menu and choose Add to Home Screen. Open it from the Home Screen and link it there.",
  inApp: "This view can't add Kinglet to the Home Screen. Open this address in Safari.",
};

const displayModeStandalone = () =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(display-mode: standalone)").matches;

export const currentPlatform = (): Platform => {
  const agent = navigator as Navigator & { readonly standalone?: boolean };
  return {
    userAgent: agent.userAgent,
    touchPoints: agent.maxTouchPoints ?? 0,
    installed: agent.standalone === true || displayModeStandalone(),
    appleStandalone: "standalone" in agent,
    secure: window.location.protocol === "https:",
  };
};

export const isElectron = (platform: Platform) => /\bElectron\//.test(platform.userAgent);

export const appleDevice = (platform: Platform): "iPhone" | "iPad" | null => {
  if (platform.touchPoints <= 1) return null;
  if (/\biPhone\b/.test(platform.userAgent)) return "iPhone";
  if (/\b(iPad|Macintosh)\b/.test(platform.userAgent)) return "iPad";
  return null;
};

export const devicePlace = (platform: Platform) => {
  const device = appleDevice(platform);
  if (device !== null) return `this ${device}`;
  return /\bMacintosh\b/.test(platform.userAgent) ? "this Mac" : "this device";
};

export const isAppleTouch = (platform: Platform) =>
  platform.appleStandalone && platform.touchPoints > 1;

export const installHint = (platform: Platform): InstallHint | null => {
  if (platform.installed || appleDevice(platform) === null) return null;
  if (/\b(CriOS|EdgiOS|FxiOS)\//.test(platform.userAgent)) return "otherBrowser";
  if (/\bSafari\//.test(platform.userAgent)) return "safari";
  return "inApp";
};

export const defaultDeviceName = (platform: Platform) => {
  const device = appleDevice(platform);
  if (device !== null && platform.installed) return `Kinglet on ${device}`;
  const described = describeUserAgent(platform.userAgent);
  return device === "iPad" ? described.replace(/\bmacOS\b/, "iPad") : described;
};

export const workerAllowed = (platform: Platform) =>
  platform.secure && platform.installed && !isElectron(platform);

const workers = (): ServiceWorkerContainer | null =>
  typeof navigator !== "undefined" && "serviceWorker" in navigator ? navigator.serviceWorker : null;

export const registerWorker = async (): Promise<ServiceWorkerRegistration | null> => {
  const container = workers();
  if (container === null) return null;
  try {
    return await container.register(WORKER_PATH, { scope: "/", updateViaCache: "none" });
  } catch {
    return null;
  }
};

export const hasWorker = () => (workers()?.controller ?? null) !== null;

export const onWorkerChange = (listener: () => void) => {
  const container = workers();
  if (container === null) return () => undefined;
  container.addEventListener("controllerchange", listener);
  return () => container.removeEventListener("controllerchange", listener);
};

export const removeWorker = async () => {
  const container = workers();
  const registrations =
    container === null ? [] : await container.getRegistrations().catch(() => []);
  await Promise.all(
    registrations.map((registration) => registration.unregister().catch(() => false)),
  );
  if (typeof caches === "undefined") return;
  const names = await caches.keys().catch((): ReadonlyArray<string> => []);
  await Promise.all(
    names
      .filter((name) => name.startsWith(WORKER_CACHE_PREFIX))
      .map((name) => caches.delete(name).catch(() => false)),
  );
};

export const forgetDevice = () => {
  forgetHost();
  forgetDrafts();
  return removeWorker();
};

export const pageBuild = (doc: Document = document) =>
  doc.querySelector<HTMLMetaElement>(`meta[name="${BUILD_META}"]`)?.content ?? null;

const isReason = (value: unknown): value is UnreachableReason => {
  if (typeof value !== "object" || value === null || !("_tag" in value)) return false;
  if (value._tag === "network" || value._tag === "timeout") return true;
  return value._tag === "status" && "status" in value && typeof value.status === "number";
};

const launchAnswer = (data: unknown) => {
  if (typeof data !== "object" || data === null) return undefined;
  if (!("type" in data) || data.type !== LAUNCH_MESSAGE || !("reason" in data)) return undefined;
  return isReason(data.reason) ? data.reason : null;
};

export const launchReason = (waitMs: number = LAUNCH_ANSWER_MS) => {
  const container = workers();
  const controller = container?.controller ?? null;
  if (container === null || controller === null) return Promise.resolve(null);
  return new Promise<UnreachableReason | null>((resolve) => {
    const finish = (reason: UnreachableReason | null) => {
      clearTimeout(timer);
      container.removeEventListener("message", onMessage);
      resolve(reason);
    };
    const onMessage = (event: MessageEvent) => {
      const answer = launchAnswer(event.data);
      if (answer !== undefined) finish(answer);
    };
    const timer = setTimeout(() => finish(null), waitMs);
    container.addEventListener("message", onMessage);
    container.startMessages();
    controller.postMessage({ type: LAUNCH_MESSAGE }, []);
  });
};

export const launchListener = async (input: {
  readonly reason: () => Promise<UnreachableReason | null>;
  readonly detect: () => Promise<Listener>;
}): Promise<Listener> => {
  const reason = await input.reason();
  return reason === null ? input.detect() : { _tag: "unavailable", reason, cached: true };
};

const chunkReloaded = () => {
  try {
    return window.sessionStorage.getItem(CHUNK_RELOAD_KEY) !== null;
  } catch {
    return true;
  }
};

const markChunkReload = (on: boolean) => {
  try {
    if (on) window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
    else window.sessionStorage.removeItem(CHUNK_RELOAD_KEY);
    return true;
  } catch {
    return false;
  }
};

export const loadChunk = <T>(
  load: () => Promise<T>,
  reload: () => void = () => window.location.reload(),
): Promise<T> =>
  load().then(
    (module) => {
      markChunkReload(false);
      return module;
    },
    (error: unknown) => {
      if (chunkReloaded() || !markChunkReload(true)) {
        markChunkReload(false);
        throw error;
      }
      reload();
      return new Promise<T>(() => undefined);
    },
  );
