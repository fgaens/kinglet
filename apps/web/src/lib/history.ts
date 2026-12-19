import type { MessageId } from "@kinglet/contracts";
import { useSyncExternalStore } from "react";

export type Route =
  | { readonly _tag: "list" }
  | { readonly _tag: "mailboxes" }
  | { readonly _tag: "message"; readonly messageId: MessageId }
  | { readonly _tag: "assistant" }
  | { readonly _tag: "settings" }
  | { readonly _tag: "alert"; readonly arrivalId: string };

const listRoute: Route = { _tag: "list" };

export const MAILBOXES_HASH = "#/mailboxes";
export const ASSISTANT_HASH = "#/assistant";

export const messageHash = (messageId: MessageId) => `#/message/${encodeURIComponent(messageId)}`;

const decode = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
};

export const parseRoute = (hash: string): Route => {
  if (hash === MAILBOXES_HASH) return { _tag: "mailboxes" };
  if (hash === ASSISTANT_HASH) return { _tag: "assistant" };
  if (hash === "#/settings" || hash.startsWith("#/settings/")) return { _tag: "settings" };
  const message = /^#\/message\/([^/]+)$/.exec(hash);
  if (message !== null) {
    const id = decode(message[1]!);
    if (id !== "") return { _tag: "message", messageId: id as MessageId };
  }
  const alert = /^#\/alert\/([^/]+)$/.exec(hash);
  if (alert !== null) {
    const id = decode(alert[1]!);
    if (id !== "") return { _tag: "alert", arrivalId: id };
  }
  return listRoute;
};

export const kingletDepth = () => {
  const state: unknown = window.history.state;
  if (typeof state !== "object" || state === null) return 0;
  const depth: unknown = Reflect.get(state, "kinglet");
  return typeof depth === "number" && Number.isInteger(depth) && depth > 0 ? depth : 0;
};

const target = (hash: string) => `${window.location.pathname}${window.location.search}${hash}`;

const changed = () => window.dispatchEvent(new HashChangeEvent("hashchange"));

export const pushHash = (hash: string) => {
  window.history.pushState({ kinglet: kingletDepth() + 1 }, "", target(hash));
  changed();
};

export const replaceHash = (hash: string) => {
  window.history.replaceState({ kinglet: kingletDepth() }, "", target(hash));
  changed();
};

export const goBack = () => {
  if (kingletDepth() > 0) {
    window.history.back();
    return;
  }
  window.history.replaceState({ kinglet: 0 }, "", target(""));
  changed();
};

const subscribe = (onChange: () => void) => {
  window.addEventListener("hashchange", onChange);
  window.addEventListener("popstate", onChange);
  return () => {
    window.removeEventListener("hashchange", onChange);
    window.removeEventListener("popstate", onChange);
  };
};

const currentHash = () => window.location.hash;

export const useHash = () => useSyncExternalStore(subscribe, currentHash, () => "");

export const currentRoute = () => parseRoute(window.location.hash);
