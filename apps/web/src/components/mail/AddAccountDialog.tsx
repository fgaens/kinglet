import { useAtomSet } from "@effect/atom-react";
import {
  findPreset,
  guessPreset,
  providerPresets,
  type ConnectionSecurity,
  type PresetId,
  type ServerEndpoint,
} from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { ChevronRight, ExternalLink } from "lucide-react";
import { useState, type FormEvent } from "react";
import { presetSignInHint } from "../../lib/accounts.ts";
import { addAccountAtom } from "../../state/mail.ts";
import { Button } from "../ui/Button.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { Field, Input, PasswordInput, Select } from "../ui/Field.tsx";
import { OAuthSignIn } from "./OAuthSignIn.tsx";
import { ProviderIcon } from "./ProviderIcon.tsx";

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
  const addAccount = useAtomSet(addAccountAtom, { mode: "promiseExit" });

  const preset = presetId === null ? null : findPreset(presetId);
  const custom = presetId === "custom";

  const leaveStep = () => {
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
        autoFocus={preset !== null && preset.oauth !== null}
      />
    </Field>
  );

  return (
    <Dialog
      open={props.open}
      onOpenChange={close}
      title="Add mail account"
      {...(preset === null ? { description: "Choose your mail provider." } : {})}
    >
      {preset === null ? (
        <ProviderPicker onPick={setPresetId} />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <ProviderIcon preset={preset.id} />
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{preset.label}</span>
            <Button variant="ghost" onClick={back} disabled={busy}>
              Change
            </Button>
          </div>
          {preset.oauth === null ? null : (
            <>
              {nameField}
              <OAuthSignIn
                provider={preset.oauth}
                displayName={name}
                onSignedIn={() => close(false)}
              />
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
                  required
                  autoFocus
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
