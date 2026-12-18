import { useAtomMount } from "@effect/atom-react";
import type { Environment } from "@kinglet/contracts";
import { useEnvironment } from "../../hooks/useEnvironment.ts";
import { environmentStatusView, statusDotClass } from "../../lib/environment.ts";
import { openSettings } from "../../lib/settingsRoute.ts";
import { KingletClient, type ConnectionState } from "../../rpc/client.ts";

export function EnvironmentStatusButton(props: {
  readonly environment: Environment | null;
  readonly connection: ConnectionState;
  readonly onOpen: () => void;
}) {
  const view = environmentStatusView(props.environment, props.connection);
  return (
    <div role="status" aria-live="polite" className="min-w-0">
      <button
        type="button"
        aria-label={view.label}
        title={view.label}
        onClick={props.onOpen}
        className="-ml-2 flex min-w-0 items-center gap-2 rounded-md px-2 py-1 text-xs text-muted hover:bg-surface-raised hover:text-foreground"
      >
        <span
          aria-hidden="true"
          className={`size-2 shrink-0 rounded-full ${statusDotClass[view.tone]}`}
        />
        <span className="truncate">{view.name}</span>
        {view.state !== null && <span className="shrink-0">· {view.state}</span>}
      </button>
    </div>
  );
}

export function EnvironmentStatus() {
  useAtomMount(KingletClient.runtime);
  const { environment, connection } = useEnvironment();
  return (
    <EnvironmentStatusButton
      environment={environment}
      connection={connection}
      onOpen={() => openSettings("environments")}
    />
  );
}
