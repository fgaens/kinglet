import { useAtomValue } from "@effect/atom-react";
import type { DeviceSession } from "@kinglet/contracts";
import { deviceSessionAtom } from "../state/devices.ts";
import { environmentAtom } from "../state/environment.ts";

export const allowsAssistant = (session: DeviceSession | null) =>
  session === null || session.device.permissions.includes("assistant");

export const managedOnText = (hostName: string) => `Managed on ${hostName}`;

export const ASSISTANT_NOT_ALLOWED_TEXT =
  "The assistant is off for this device. The host can allow it in Settings → Environments.";

export const useDeviceSession = () => useAtomValue(deviceSessionAtom);

export const useAssistantAllowed = () => allowsAssistant(useDeviceSession());

export const useManagedOn = () => {
  const session = useDeviceSession();
  const environment = useAtomValue(environmentAtom);
  if (session === null) return null;
  return managedOnText(environment?.description.name ?? session.environment.name);
};
