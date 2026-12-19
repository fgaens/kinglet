import type { MenuItemConstructorOptions } from "electron";
import { hostLabel, type SavedHost } from "./remoteHost.ts";

export const backgroundHint = "Turn off Run in Background to connect to another host";

export const remoteMenuItems = (input: {
  readonly remote: boolean;
  readonly host: SavedHost | null;
  readonly background: boolean;
  readonly enabled: boolean;
  readonly onThisMac: () => void;
  readonly onSavedHost: () => void;
  readonly onConnect: () => void;
  readonly onForget: () => void;
}): MenuItemConstructorOptions[] => [
  {
    label: "This Mac",
    type: "radio",
    checked: !input.remote,
    enabled: input.enabled,
    click: input.onThisMac,
  },
  ...(input.host
    ? [
        {
          label: hostLabel(input.host),
          type: "radio" as const,
          checked: input.remote,
          enabled: input.enabled && !input.background,
          click: input.onSavedHost,
        },
      ]
    : []),
  {
    label: "Connect to Existing Host…",
    enabled: input.enabled && !input.background,
    click: input.onConnect,
  },
  ...(input.background ? [{ label: backgroundHint, enabled: false }] : []),
  ...(input.host
    ? [
        {
          label: "Forget " + hostLabel(input.host) + "…",
          enabled: input.enabled,
          click: input.onForget,
        },
      ]
    : []),
];

export type Recovery = "Retry" | "Use This Mac" | "Turn Off…" | "Quit";

export const recoveryActions = (state: {
  readonly remote: boolean;
  readonly background: boolean;
}): Recovery[] =>
  state.remote
    ? ["Retry", "Use This Mac", "Quit"]
    : state.background
      ? ["Retry", "Turn Off…", "Quit"]
      : ["Retry", "Quit"];
