import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  ACCESS_LEVEL_HINTS,
  ACCESS_LEVEL_LABELS,
  ACCESS_TOKEN_NAME_MAX,
  claudeAccessCommand,
  codexAccessCommands,
  type AccessLevel,
  type AccessTokenCreated,
  type AccessTokenId,
  type AccessTokenInfo,
  type AgentAccess,
} from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { useManagedOn } from "../../hooks/useDevice.ts";
import { useNow } from "../../hooks/useNow.ts";
import { formatListDate } from "../../lib/format.ts";
import {
  agentAccessAtom,
  createAccessTokenAtom,
  revokeAccessTokenAtom,
} from "../../state/settings.ts";
import { Button, IconButton } from "../ui/Button.tsx";
import { Input } from "../ui/Field.tsx";
import { ManagedNote } from "./ManagedNote.tsx";

const LEVELS: ReadonlyArray<AccessLevel> = ["read", "triage", "cleanup"];

export const lastUseLabel = (token: Pick<AccessTokenInfo, "lastUsedAt">, now: Date) =>
  token.lastUsedAt === null ? "never used" : `last used ${formatListDate(token.lastUsedAt, now)}`;

function CopyButton(props: { readonly text: string; readonly label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(props.text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <IconButton aria-label={props.label} title={props.label} className="shrink-0" onClick={copy}>
      {copied ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
    </IconButton>
  );
}

export function Snippet(props: { readonly title: string; readonly text: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted">{props.title}</span>
      <div className="flex items-start gap-1 rounded-md border border-border bg-surface px-2.5 py-1.5">
        <pre className="min-w-0 flex-1 overflow-x-auto py-1 font-mono text-xs whitespace-pre-wrap break-all">
          {props.text}
        </pre>
        <CopyButton text={props.text} label={`Copy ${props.title}`} />
      </div>
    </div>
  );
}

export function CreatedToken(props: {
  readonly created: AccessTokenCreated;
  readonly url: string | null;
  readonly onDone: () => void;
}) {
  const { token, info } = props.created;
  return (
    <section
      className="flex flex-col gap-3 rounded-lg border border-accent/40 bg-surface-raised p-4"
      aria-labelledby="access-created"
    >
      <h3 id="access-created" className="text-sm font-semibold">
        Token for {info.name}
      </h3>
      <p className="text-sm text-muted">
        Copy it now. Kinglet keeps only a fingerprint and will not show this token again.
      </p>
      <Snippet title="Token" text={token} />
      {props.url === null ? (
        <p className="text-sm text-warning" role="status">
          The mail endpoint is not available right now, so there is no command to show.
        </p>
      ) : (
        <>
          <Snippet title="Claude Code" text={claudeAccessCommand(props.url, token)} />
          <Snippet title="Codex" text={codexAccessCommands(props.url, token).join("\n")} />
        </>
      )}
      <div>
        <Button variant="primary" onClick={props.onDone}>
          Done
        </Button>
      </div>
    </section>
  );
}

export function CreateTokenForm(props: {
  readonly busy: boolean;
  readonly error: string | null;
  readonly onCreate: (name: string, level: AccessLevel) => void;
}) {
  const [name, setName] = useState("");
  const [level, setLevel] = useState<AccessLevel>("read");
  const trimmed = name.trim();
  return (
    <form
      className="flex flex-col gap-3"
      aria-labelledby="access-new"
      onSubmit={(event) => {
        event.preventDefault();
        if (trimmed !== "" && !props.busy) props.onCreate(trimmed, level);
      }}
    >
      <h3 id="access-new" className="text-sm font-semibold">
        New token
      </h3>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Name</span>
        <Input
          id="access-name"
          value={name}
          maxLength={ACCESS_TOKEN_NAME_MAX}
          placeholder="Claude Code on my laptop"
          disabled={props.busy}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <div
        role="radiogroup"
        aria-label="Level"
        className="divide-y divide-border rounded-lg border border-border bg-surface-raised"
      >
        {LEVELS.map((option) => (
          <label key={option} className="flex cursor-pointer items-start gap-3 px-4 py-3">
            <input
              type="radio"
              name="access-level"
              value={option}
              className="mt-1 accent-[var(--color-accent)]"
              checked={level === option}
              disabled={props.busy}
              onChange={() => setLevel(option)}
            />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-sm font-medium">{ACCESS_LEVEL_LABELS[option]}</span>
              <span className="text-sm text-muted">{ACCESS_LEVEL_HINTS[option]}</span>
            </span>
          </label>
        ))}
      </div>
      <div>
        <Button type="submit" variant="primary" disabled={trimmed === "" || props.busy}>
          {props.busy ? "Creating…" : "Create token"}
        </Button>
      </div>
      {props.error === null ? null : (
        <p className="text-sm text-danger" role="alert">
          {props.error}
        </p>
      )}
    </form>
  );
}

export function AgentAccessContent(props: {
  readonly access: AgentAccess | null;
  readonly created: AccessTokenCreated | null;
  readonly busy: boolean;
  readonly error: string | null;
  readonly now: Date;
  readonly onCreate: (name: string, level: AccessLevel) => void;
  readonly onRevoke: (id: AccessTokenId) => void;
  readonly onDone: () => void;
}) {
  const { access } = props;
  if (access === null) return <p className="text-sm text-muted">Loading…</p>;
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-3" aria-labelledby="access-intro">
        <h3 id="access-intro" className="text-sm font-semibold">
          Mail for your own agents
        </h3>
        <p className="text-sm text-muted">
          Let Claude Code or Codex on this computer search, read and organise your mail through
          Kinglet. Each agent gets its own token with a level you choose. No token can send mail or
          delete it for good, and the endpoint only answers on this computer while Kinglet is
          running.
        </p>
        {access.url === null ? (
          <p className="text-sm text-warning" role="status">
            The mail endpoint is not available right now.
          </p>
        ) : (
          <Snippet title="Endpoint" text={access.url} />
        )}
      </section>
      {props.created === null ? null : (
        <CreatedToken created={props.created} url={access.url} onDone={props.onDone} />
      )}
      <section className="flex flex-col gap-3" aria-labelledby="access-tokens">
        <h3 id="access-tokens" className="text-sm font-semibold">
          Tokens
        </h3>
        {access.tokens.length === 0 ? (
          <p className="text-sm text-muted">No agent has access.</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border bg-surface-raised">
            {access.tokens.map((token) => (
              <li key={token.id} className="flex items-center gap-3 px-4 py-2.5">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-medium">{token.name}</span>
                  <span className="text-xs text-muted">
                    {ACCESS_LEVEL_LABELS[token.level]} · {lastUseLabel(token, props.now)}
                  </span>
                </span>
                <Button
                  aria-label={`Revoke ${token.name}`}
                  disabled={props.busy}
                  onClick={() => props.onRevoke(token.id)}
                >
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <CreateTokenForm
        key={props.created?.info.id ?? "new"}
        busy={props.busy}
        error={props.error}
        onCreate={props.onCreate}
      />
    </div>
  );
}

const messageOf = (cause: Cause.Cause<{ readonly message: string }>, fallback: string) => {
  const failure = Cause.findErrorOption(cause);
  return failure._tag === "Some" ? failure.value.message : fallback;
};

export function AgentAccessSection() {
  const managedOn = useManagedOn();
  return managedOn === null ? <HostAgentAccessSection /> : <ManagedNote text={managedOn} />;
}

function HostAgentAccessSection() {
  const access = AsyncResult.getOrElse(useAtomValue(agentAccessAtom), () => null);
  const create = useAtomSet(createAccessTokenAtom, { mode: "promiseExit" });
  const revoke = useAtomSet(revokeAccessTokenAtom, { mode: "promiseExit" });
  const now = useNow(60_000);
  const [created, setCreated] = useState<AccessTokenCreated | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onCreate = async (name: string, level: AccessLevel) => {
    setBusy(true);
    setError(null);
    const exit = await create({ payload: { name, level }, reactivityKeys: ["agentAccess"] });
    if (Exit.isSuccess(exit)) setCreated(exit.value);
    else setError(messageOf(exit.cause, "Could not create the token"));
    setBusy(false);
  };

  const onRevoke = async (id: AccessTokenId) => {
    setBusy(true);
    setError(null);
    const exit = await revoke({ payload: { id }, reactivityKeys: ["agentAccess"] });
    if (Exit.isSuccess(exit)) setCreated((current) => (current?.info.id === id ? null : current));
    else setError("Could not revoke the token");
    setBusy(false);
  };

  return (
    <AgentAccessContent
      access={access}
      created={created}
      busy={busy}
      error={error}
      now={now}
      onCreate={(name, level) => void onCreate(name, level)}
      onRevoke={(id) => void onRevoke(id)}
      onDone={() => setCreated(null)}
    />
  );
}
