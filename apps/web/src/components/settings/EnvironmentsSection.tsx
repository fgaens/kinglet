import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { agentAvailable, environmentNameProblem, type Environment } from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { useState, type ReactNode } from "react";
import { useEnvironment } from "../../hooks/useEnvironment.ts";
import { useNow } from "../../hooks/useNow.ts";
import {
  accountErrorLabel,
  agoLabel,
  automationLabel,
  durationLabel,
  environmentStatusView,
  runModeLabels,
  statusDotClass,
  systemLabel,
} from "../../lib/environment.ts";
import { formatFullDate } from "../../lib/format.ts";
import { SettingsLink } from "./SettingsLink.tsx";
import type { ConnectionState } from "../../rpc/client.ts";
import { deviceSessionAtom } from "../../state/devices.ts";
import { environmentAtom, renameEnvironmentAtom } from "../../state/environment.ts";
import { Input } from "../ui/Field.tsx";
import { DevicesBlock } from "./DevicesBlock.tsx";
import { RemoteAccessBlock } from "./RemoteAccessBlock.tsx";

function Row(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5">
      <dt className="text-sm text-muted">{props.label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-1 text-sm break-words">
        {props.children}
      </dd>
    </div>
  );
}

function Group(props: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">{props.title}</h3>
      {props.children}
    </section>
  );
}

export function EnvironmentName(props: {
  readonly name: string;
  readonly onRename: (name: string) => Promise<string | null>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const cancel = () => {
    setDraft(null);
    setError(null);
  };

  const save = async (value: string) => {
    const problem = environmentNameProblem(value);
    if (problem !== null) {
      setError(problem);
      return;
    }
    if (value.trim() === props.name) {
      cancel();
      return;
    }
    setBusy(true);
    const failure = await props.onRename(value);
    setBusy(false);
    if (failure === null) cancel();
    else setError(failure);
  };

  return (
    <div className="flex flex-col gap-1">
      <Input
        id="environment-name"
        aria-label="Environment name"
        aria-invalid={error !== null}
        aria-describedby={error === null ? undefined : "environment-name-error"}
        className="w-full min-w-0 text-base font-semibold"
        disabled={busy}
        value={draft ?? props.name}
        onChange={(event) => {
          setDraft(event.target.value);
          setError(null);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && draft !== null) {
            event.preventDefault();
            void save(draft);
          } else if (event.key === "Escape" && draft !== null) {
            event.preventDefault();
            event.stopPropagation();
            cancel();
          }
        }}
      />
      {error === null ? (
        <p className="text-xs text-muted">Press Enter to save the name, Esc to undo.</p>
      ) : (
        <p id="environment-name-error" className="text-xs text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function EnvironmentsContent(props: {
  readonly environment: Environment | null;
  readonly connection: ConnectionState;
  readonly now: Date;
  readonly onRename: ((name: string) => Promise<string | null>) | null;
  readonly children?: ReactNode;
}) {
  const status = environmentStatusView(props.environment, props.connection);
  if (props.environment === null) {
    return (
      <p className="text-sm text-muted" role="status">
        {props.connection === "connected" || props.connection === "connecting"
          ? "Loading…"
          : `Not connected: ${status.label}.`}
      </p>
    );
  }
  const { description, health } = props.environment;
  const noAgent = health.autoTriage && !health.agents.some(agentAvailable);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <div className="flex min-w-0 items-center gap-2 text-sm text-muted">
          <span className={`size-2 shrink-0 rounded-full ${statusDotClass[status.tone]}`} />
          <span role="status">{status.label}</span>
        </div>
        {props.onRename === null ? (
          <p className="text-base font-semibold break-words">{description.name}</p>
        ) : (
          <EnvironmentName
            key={description.name}
            name={description.name}
            onRename={props.onRename}
          />
        )}
      </div>
      <dl className="divide-y divide-border rounded-lg border border-border bg-surface-raised">
        <Row label="Runs">{runModeLabels[description.runMode]}</Row>
        <Row label="Version">
          <span className="tabular-nums">{description.version}</span>
        </Row>
        <Row label="System">{systemLabel(description.os, description.arch)}</Row>
        <Row label="Running for">
          <span title={`Started ${formatFullDate(description.startedAt)}`}>
            {durationLabel(description.startedAt, props.now)}
          </span>
        </Row>
      </dl>
      <Group title="Accounts">
        {health.accounts.length === 0 ? (
          <p className="text-sm text-muted">No accounts yet.</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border bg-surface-raised">
            {health.accounts.map((account) => {
              const error = accountErrorLabel(account);
              return (
                <li key={account.accountId} className="flex flex-col gap-0.5 px-4 py-3">
                  <span className="truncate text-sm font-medium">{account.email}</span>
                  <span className="text-xs text-muted">
                    Last check {agoLabel(account.lastPassAt, props.now)} · Last successful sync{" "}
                    {agoLabel(account.lastSyncedAt, props.now)}
                  </span>
                  {error === null ? null : (
                    <span className="text-xs break-words text-danger">{error}</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Group>
      <Group title="Agents">
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface-raised">
          {health.agents.map((agent) => (
            <li
              key={agent.kind}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm"
            >
              <span className="font-medium">{agent.label}</span>
              <span className={agentAvailable(agent) ? "text-success" : "text-muted"}>
                {agentAvailable(agent) ? "Available" : (agent.message ?? "Not available")}
              </span>
            </li>
          ))}
        </ul>
      </Group>
      <Group title="Automation">
        <dl className="divide-y divide-border rounded-lg border border-border bg-surface-raised">
          <Row label="Automatic triage">{automationLabel(health.automation.state)}</Row>
          <Row label="Last automatic triage">
            {health.automation.lastTriageAt === null
              ? "None since the host started"
              : `${agoLabel(health.automation.lastTriageAt, props.now)}, since the host started`}
          </Row>
        </dl>
        {noAgent ? (
          <p className="text-sm text-danger" role="alert">
            No agent is available for automatic triage.{" "}
            <SettingsLink section="automation" className="text-accent hover:underline">
              Settings → Automation
            </SettingsLink>
          </p>
        ) : null}
      </Group>
      {props.children}
    </div>
  );
}

export function EnvironmentsSection() {
  const { environment, connection } = useEnvironment();
  const rename = useAtomSet(renameEnvironmentAtom, { mode: "promiseExit" });
  const setEnvironment = useAtomSet(environmentAtom);
  const now = useNow(60_000);
  const device = useAtomValue(deviceSessionAtom);
  const onRename = async (name: string) => {
    const exit = await rename({ payload: { name } });
    if (Exit.isSuccess(exit)) {
      setEnvironment((current) =>
        current === null ? null : { ...current, description: exit.value },
      );
      return null;
    }
    const failure = Cause.findErrorOption(exit.cause);
    return failure._tag === "Some" && "message" in failure.value
      ? String(failure.value.message)
      : "Could not save the name";
  };
  return (
    <EnvironmentsContent
      environment={environment}
      connection={connection}
      now={now}
      onRename={device === null ? onRename : null}
    >
      {device === null ? <RemoteAccessBlock /> : null}
      <DevicesBlock />
    </EnvironmentsContent>
  );
}
