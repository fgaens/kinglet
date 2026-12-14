import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  oauthGuideUrl,
  oauthProviderLabels,
  type Account,
  type OAuthProvider,
} from "@kinglet/contracts";
import { Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { ExternalLink } from "lucide-react";
import { useState, type FormEvent } from "react";
import { failureMessage, useOAuthSignIn } from "../../hooks/useOAuthSignIn.ts";
import { oauthProvidersAtom, setGoogleClientAtom } from "../../state/mail.ts";
import { Button } from "../ui/Button.tsx";
import { Field, Input, PasswordInput } from "../ui/Field.tsx";
import { OAuthLogo } from "./ProviderIcon.tsx";

export function GuideLink(props: { readonly label: string }) {
  return (
    <a
      href={oauthGuideUrl}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-0.5 text-accent"
    >
      {props.label} <ExternalLink className="size-3" />
    </a>
  );
}

export function GoogleClientForm(props: {
  readonly initialClientId?: string;
  readonly onSaved: () => void;
  readonly onCancel?: () => void;
}) {
  const [clientId, setClientId] = useState(props.initialClientId ?? "");
  const [clientSecret, setClientSecret] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = useAtomSet(setGoogleClientAtom, { mode: "promiseExit" });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const exit = await save({
      payload: { clientId, clientSecret },
      reactivityKeys: ["oauthProviders"],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) props.onSaved();
    else setError(failureMessage(exit, "Could not save the Google client"));
  };

  return (
    <form
      className="flex flex-col gap-2 rounded-lg border border-border p-3"
      onSubmit={submit}
      aria-label="Google OAuth client"
    >
      <Field label="Google client ID">
        <Input
          placeholder="1234567890-abc.apps.googleusercontent.com"
          value={clientId}
          onChange={(event) => setClientId(event.target.value)}
          autoComplete="off"
          required
        />
      </Field>
      <Field label="Google client secret">
        <PasswordInput
          value={clientSecret}
          onChange={(event) => setClientSecret(event.target.value)}
          autoComplete="off"
          required
        />
      </Field>
      {error === null ? null : (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        {props.onCancel === undefined ? null : (
          <Button variant="ghost" onClick={props.onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : "Save client"}
        </Button>
      </div>
    </form>
  );
}

const signInButtonStyles: Record<OAuthProvider, string> = {
  google:
    "border-(--google-button-border) bg-(--google-button) text-(color:--google-button-text) font-[family-name:'Roboto',var(--font-sans)] text-sm font-medium",
  microsoft:
    "border-(--microsoft-button-border) bg-(--microsoft-button) text-(color:--microsoft-button-text) font-[family-name:'Segoe_UI',var(--font-sans)] text-[15px] font-semibold",
};

export function SignInButton(props: {
  readonly provider: OAuthProvider;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={props.disabled === true}
      onClick={props.onClick}
      className={`inline-flex h-10 w-full items-center justify-center gap-2.5 rounded-md border px-3 transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-50 ${signInButtonStyles[props.provider]}`}
    >
      <OAuthLogo provider={props.provider} />
      Sign in with {oauthProviderLabels[props.provider]}
    </button>
  );
}

export function OAuthSignIn(props: {
  readonly provider: OAuthProvider;
  readonly displayName: string;
  readonly loginHint?: string;
  readonly onSignedIn: (account: Account) => void;
}) {
  const providers = AsyncResult.getOrElse(useAtomValue(oauthProvidersAtom), () => []);
  const status = providers.find((entry) => entry.provider === props.provider);
  const { signIn, abort, pending } = useOAuthSignIn();
  const [error, setError] = useState<string | null>(null);
  const [editingClient, setEditingClient] = useState(false);
  const label = oauthProviderLabels[props.provider];
  const configured = status?.configured === true;
  const showClientForm = status?.editable === true && (!configured || editingClient) && !pending;

  const start = async () => {
    setError(null);
    const outcome = await signIn({
      provider: props.provider,
      displayName: props.displayName,
      accountId: null,
      ...(props.loginHint === undefined || props.loginHint === ""
        ? {}
        : { loginHint: props.loginHint }),
    });
    if (outcome._tag === "success") props.onSignedIn(outcome.account);
    else setError(outcome.message);
  };

  return (
    <div className="flex flex-col gap-2">
      {pending ? (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-accent bg-accent-soft px-3 py-2 text-sm">
          <span>Finish signing in with {label} in your browser…</span>
          <Button variant="ghost" onClick={abort}>
            Cancel
          </Button>
        </div>
      ) : (
        <SignInButton
          provider={props.provider}
          disabled={!configured}
          onClick={() => void start()}
        />
      )}
      {status !== undefined && !configured && status.missing !== null ? (
        <p className="text-xs text-muted">
          {status.missing} <GuideLink label="Setup guide" />
        </p>
      ) : null}
      {configured && status?.source === "settings" && !editingClient && !pending ? (
        <p className="text-xs text-muted">
          Uses your Google OAuth client.{" "}
          <button type="button" className="text-accent" onClick={() => setEditingClient(true)}>
            Change client
          </button>
        </p>
      ) : null}
      {showClientForm ? <GoogleClientForm onSaved={() => setEditingClient(false)} /> : null}
      {error === null ? null : (
        <p role="alert" className="rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
