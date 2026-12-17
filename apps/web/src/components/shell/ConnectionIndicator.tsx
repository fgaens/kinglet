import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { connectionStateAtom, KingletClient, type ConnectionState } from "../../rpc/client.ts";

const labels: Record<ConnectionState, string> = {
  connecting: "Connecting",
  connected: "Connected",
  disconnected: "Reconnecting",
  signedOut: "Not signed in",
};

const dotClass: Record<ConnectionState, string> = {
  connecting: "bg-warning",
  connected: "bg-success",
  disconnected: "bg-danger",
  signedOut: "bg-danger",
};

export function ConnectionIndicator() {
  useAtomMount(KingletClient.runtime);
  const state = useAtomValue(connectionStateAtom);
  return (
    <div className="flex items-center gap-2 text-xs text-muted" role="status" aria-live="polite">
      <span className={`size-2 rounded-full ${dotClass[state]}`} />
      {labels[state]}
    </div>
  );
}
