import { useAtomSet } from "@effect/atom-react";
import {
  findPreset,
  guessPreset,
  providerPresets,
  type AccountDiscovery,
  type ConnectionSecurity,
  type PresetId,
  type ServerEndpoint,
} from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { ChevronRight, ExternalLink } from "lucide-react";
import { lazy, Suspense, useRef, useState, type FormEvent } from "react";
import { discoveryNotice, presetSignInHint } from "../../lib/accounts.ts";
import { loadChunk } from "../../lib/homeScreen.ts";
import { addAccountAtom, discoverAccountAtom } from "../../state/mail.ts";
import { Button } from "../ui/Button.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { Field, Input, PasswordInput, Select } from "../ui/Field.tsx";
import { ProviderIcon } from "./ProviderIcon.tsx";

const OAuthSignIn = lazy(() =>
  loadChunk(() => import("./OAuthSignIn.tsx")).then((module) => ({ default: module.OAuthSignIn })),
);

const emptyEndpoint = (port: number, security: ConnectionSecurity): ServerEndpoint => ({
  host: "",
  port,
  security,
});

function EndpointFields(props: {
  readonly label: string;
  readonly value: ServerEndpoint;
  readonly onChange: (value: ServerEndpoint) => void;
}) {
  return (
    <fieldset className="grid grid-cols-[1fr_88px_120px] gap-2">
      <legend className="mb-1 text-sm font-medium">{props.label}</legend>
      <Input
        aria-label={`${props.label} host`}
        placeholder="mail.example.com"
        value={props.value.host}
        onChange={(event) => props.onChange({ ...props.value, host: event.target.value })}
        required
      />
      <Input
        aria-label={`${props.label} port`}
        type="number"
        value={props.value.port}
        onChange={(event) => props.onChange({ ...props.value, port: Number(event.target.value) })}
        required
      />
      <Select
        aria-label={`${props.label} security`}
        value={props.value.security}
        onChange={(event) =>
          props.onChange({ ...props.value, security: event.target.value as ConnectionSecurity })
        }
      >
        <option value="tls">TLS</option>
        <option value="starttls">STARTTLS</option>
        <option value="none">None</option>
      </Select>
    </fieldset>
  );
}

export function EmailStart(props: {
  readonly initial: string;
  readonly busy: boolean;
  readonly onSubmit: (email: string) => void;
}) {
  const [email, setEmail] = useState(props.initial);
  return (
    <form
      className="flex items-end gap-2"
      aria-label="Find my provider"
      onSubmit={(event) => {
        event.preventDefault();
        props.onSubmit(email.trim());
      }}
    >
      <div className="flex min-w-0 flex-1 flex-col">
        <Field label="Email address">
          <Input
            type="email"
            autoComplete="email"
            placeholder="jane@example.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
            autoFocus
          />
        </Field>
      </div>
      <Button variant="primary" type="submit" className="h-9" disabled={props.busy}>
        {props.busy ? "Looking up…" : "Continue"}
      </Button>
    </form>
  );
}

function Divider(props: { readonly label: string }) {
  return (
    <div className="flex items-center gap-3 text-xs text-muted">
      <span className="h-px flex-1 bg-border" />
      {props.label}
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

export function ProviderPicker(props: { readonly onPick: (preset: PresetId) => void }) {
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
      {providerPresets.map((option) => (
        <li key={option.id}>
          <button
            type="button"
            onClick={() => props.onPick(option.id)}
            className="flex w-full items-center gap-3 px-3 py-2.5 text-left outline-none hover:bg-surface focus-visible:bg-accent-soft"
          >
            <ProviderIcon preset={option.id} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{option.label}</span>
              <span className="block truncate text-xs text-muted">{presetSignInHint(option)}</span>
            </span>
            <ChevronRight aria-hidden className="size-4 shrink-0 text-muted" />
          </button>
        </li>
      ))}
    </ul>
  );
}

export function AddAccountDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const [presetId, setPresetId] = useState<PresetId | null>(null);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  const [imap, setImap] = useState(emptyEndpoint(993, "tls"));
  const [smtp, setSmtp] = useState(emptyEndpoint(587, "starttls"));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [looking, setLooking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [emailFirst, setEmailFirst] = useState(false);
  const lookup = useRef({ run: 0, address: "" });
  const addAccount = useAtomSet(addAccountAtom, { mode: "promiseExit" });
  const discover = useAtomSet(discoverAccountAtom, { mode: "promiseExit" });

  const preset = presetId === null ? null : findPreset(presetId);
  const custom = presetId === "custom";

  const leaveStep = () => {
    lookup.current = { run: lookup.current.run + 1, address: "" };
    setLooking(false);
    setNotice(null);
    setEmailFirst(false);
    setError(null);
    setPasswordOpen(false);
  };

  const reset = () => {
    leaveStep();
    setPresetId(null);
    setEmail("");
    setName("");
    setPassword("");
    setUsername("");
    setImap(emptyEndpoint(993, "tls"));
    setSmtp(emptyEndpoint(587, "starttls"));
  };

  const back = () => {
    leaveStep();
    setPresetId(null);
  };

  const pick = (id: PresetId) => {
    leaveStep();
    setPresetId(id);
  };

  const lookUp = async (address: string): Promise<AccountDiscovery | null | "stale"> => {
    const run = lookup.current.run + 1;
    lookup.current = { run, address };
    setLooking(true);
    const exit = await discover({ payload: { email: address } });
    if (lookup.current.run !== run) return "stale";
    setLooking(false);
    return Exit.isSuccess(exit) ? exit.value : null;
  };

  const startWithEmail = async (address: string) => {
    const found = await lookUp(address);
    if (found === "stale") return;
    setEmail(address);
    setEmailFirst(true);
    setImap(found?.imap ?? emptyEndpoint(993, "tls"));
    setSmtp(found?.smtp ?? emptyEndpoint(587, "starttls"));
    setUsername(found?.username ?? "");
    setNotice(discoveryNotice(found, address));
    setPresetId(found?.preset ?? "custom");
  };

  const lookUpServers = async () => {
    const address = email.trim();
    if (!custom || imap.host !== "" || smtp.host !== "") return;
    if (!address.includes("@") || address === lookup.current.address) return;
    const found = await lookUp(address);
    if (found === "stale") return;
    setNotice(discoveryNotice(found, address));
    if (found === null || found.source === "none") return;
    const { imap: foundImap, smtp: foundSmtp, username: foundUsername } = found;
    if (foundImap !== null) setImap((current) => (current.host === "" ? foundImap : current));
    if (foundSmtp !== null) setSmtp((current) => (current.host === "" ? foundSmtp : current));
    setUsername((current) => (current === "" ? foundUsername : current));
    setPresetId(found.preset);
  };

  const close = (open: boolean) => {
    if (!open) reset();
    props.onOpenChange(open);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (preset === null) return;
    setBusy(true);
    setError(null);
    const exit = await addAccount({
      payload: {
        preset: preset.id,
        email,
        displayName: name,
        username,
        password,
        imap: preset.imap ?? imap,
        smtp: preset.smtp ?? smtp,
      },
      reactivityKeys: ["accounts", "mailboxes"],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      close(false);
      return;
    }
    const failure = Cause.findErrorOption(exit.cause);
    setError(
      failure._tag === "Some" && "message" in failure.value
        ? String(failure.value.message)
        : "Could not add the account",
    );
  };

  const nameField = (
    <Field label="Your name" hint="Shown to recipients when you send mail.">
      <Input
        autoComplete="name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        autoFocus={emailFirst || (preset !== null && preset.oauth !== null)}
      />
    </Field>
  );

  return (
    <Dialog
      open={props.open}
      onOpenChange={close}
      title="Add mail account"
      {...(preset === null
        ? { description: "Enter your email address or choose your provider." }
        : {})}
    >
      {preset === null ? (
        <div className="flex flex-col gap-4">
          <EmailStart
            initial={email}
            busy={looking}
            onSubmit={(address) => void startWithEmail(address)}
          />
          <Divider label="or choose your provider" />
          <ProviderPicker onPick={pick} />
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <ProviderIcon preset={preset.id} />
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{preset.label}</span>
            <Button variant="ghost" onClick={back} disabled={busy}>
              Change
            </Button>
          </div>
          {looking || notice !== null ? (
            <p role="status" className="rounded-md bg-surface px-3 py-2 text-xs text-muted">
              {looking ? "Looking up server settings…" : notice}
            </p>
          ) : null}
          {preset.oauth === null ? null : (
            <>
              {nameField}
              <Suspense
                fallback={
                  <p className="text-sm text-muted" role="status">
                    Loading…
                  </p>
                }
              >
                <OAuthSignIn
                  provider={preset.oauth}
                  displayName={name}
                  loginHint={email.trim()}
                  onSignedIn={() => close(false)}
                />
              </Suspense>
              {passwordOpen ? (
                <Divider label="or use an app password" />
              ) : (
                <Button
                  variant="ghost"
                  className="self-center"
                  onClick={() => setPasswordOpen(true)}
                >
                  Use an app password instead
                </Button>
              )}
            </>
          )}
          {preset.oauth !== null && !passwordOpen ? null : (
            <form className="flex flex-col gap-3" onSubmit={submit}>
              <Field label="Email address">
                <Input
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    if (custom && guessPreset(event.target.value) !== "custom")
                      setPresetId(guessPreset(event.target.value));
                  }}
                  onBlur={() => void lookUpServers()}
                  required
                  autoFocus={!emailFirst}
                />
              </Field>
              {preset.oauth === null ? nameField : null}
              {custom ? (
                <>
                  <Field label="Username" hint="Leave empty to use the email address.">
                    <Input
                      autoComplete="username"
                      value={username}
                      onChange={(event) => setUsername(event.target.value)}
                    />
                  </Field>
                  <EndpointFields label="Incoming (IMAP)" value={imap} onChange={setImap} />
                  <EndpointFields label="Outgoing (SMTP)" value={smtp} onChange={setSmtp} />
                </>
              ) : null}
              <Field
                label={preset.passwordLabel}
                hint={
                  <>
                    {preset.passwordHelp}{" "}
                    {preset.passwordHelpUrl === null ? null : (
                      <a
                        href={preset.passwordHelpUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-0.5 text-accent"
                      >
                        How <ExternalLink className="size-3" />
                      </a>
                    )}
                  </>
                }
              >
                <PasswordInput
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
              </Field>
              {error === null ? null : (
                <p role="alert" className="rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">
                  {error}
                </p>
              )}
              <div className="mt-2 flex justify-end">
                <Button variant="primary" type="submit" disabled={busy}>
                  {busy ? "Connecting…" : "Add account"}
                </Button>
              </div>
            </form>
          )}
        </div>
      )}
    </Dialog>
  );
}
