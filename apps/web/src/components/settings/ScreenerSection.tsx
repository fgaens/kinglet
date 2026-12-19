import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { ScreenerSettings, ScreenerSummary, ServerSettingsPatch } from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { useManagedOn } from "../../hooks/useDevice.ts";
import { settingsHash } from "../../lib/settingsRoute.ts";
import { screenerSummaryAtom } from "../../state/screener.ts";
import { settingsAtom, updateSettingsAtom } from "../../state/settings.ts";
import { Switch } from "../ui/Switch.tsx";
import { ManagedNote } from "./ManagedNote.tsx";

const senders = (n: number) => (n === 1 ? "1 sender" : `${n} senders`);

export function SettingRow(props: {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  return (
    <li className="flex items-start gap-4 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div id={`${props.id}-label`} className="text-sm font-medium">
          {props.title}
        </div>
        <p id={`${props.id}-description`} className="text-sm text-muted">
          {props.description}
        </p>
      </div>
      <Switch
        id={props.id}
        checked={props.checked}
        disabled={props.disabled ?? false}
        aria-labelledby={`${props.id}-label`}
        aria-describedby={`${props.id}-description`}
        onCheckedChange={props.onChange}
      />
    </li>
  );
}

export function ScreenerSettingsForm(props: {
  readonly settings: ScreenerSettings | null;
  readonly summary: ScreenerSummary | null;
  readonly saving: boolean;
  readonly error: string | null;
  readonly managedOn?: string | null;
  readonly onChange: (patch: NonNullable<ServerSettingsPatch["screener"]>) => void;
}) {
  if (props.settings === null) return <p className="text-sm text-muted">Loading…</p>;
  const { enabled, moveScreenedOut } = props.settings;
  const managedOn = props.managedOn ?? null;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted">
        The Screener asks once per first-time sender whether you want their mail. Until you allow
        them, their mail stays out of your inbox and you get no notification. Everyone already in
        your mail and everyone you have written to is allowed up front, and replies in your own
        conversations always come through. Kinglet only hides mail on this device: it stays on your
        server and is never deleted.
      </p>
      {managedOn !== null ? (
        <ManagedNote text={managedOn} />
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface-raised">
          <SettingRow
            id="screener-enabled"
            title="Screen first-time senders"
            description="Mail from new senders waits in the Screener until you allow or deny them."
            checked={enabled}
            disabled={props.saving}
            onChange={(checked) => props.onChange({ enabled: checked })}
          />
          <SettingRow
            id="screener-move"
            title="Move screened-out mail to a Screened Out folder"
            description="Also moves mail from denied senders to an IMAP folder named Screened Out, so other mail apps stop showing it. Allowing a sender moves it back."
            checked={moveScreenedOut}
            disabled={props.saving || !enabled}
            onChange={(checked) => props.onChange({ moveScreenedOut: checked })}
          />
        </ul>
      )}
      {enabled && props.summary !== null ? (
        <p className="text-sm" role="status">
          {props.summary.grandfathered === 0
            ? "No senders were allowed up front yet."
            : `${senders(props.summary.grandfathered)} you already knew ${
                props.summary.grandfathered === 1 ? "was" : "were"
              } allowed up front.`}{" "}
          {props.summary.pending > 0 ? `${senders(props.summary.pending)} waiting.` : null}
        </p>
      ) : null}
      <p className="text-sm">
        <a href={settingsHash("destinations")} className="text-accent hover:underline">
          Manage senders and destinations
        </a>
      </p>
      {props.error === null ? null : (
        <p className="text-sm text-danger" role="alert">
          {props.error}
        </p>
      )}
    </div>
  );
}

export function ScreenerSection() {
  const settings = AsyncResult.getOrElse(useAtomValue(settingsAtom), () => null);
  const summary = AsyncResult.getOrElse(useAtomValue(screenerSummaryAtom), () => null);
  const update = useAtomSet(updateSettingsAtom, { mode: "promiseExit" });
  const managedOn = useManagedOn();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = async (patch: NonNullable<ServerSettingsPatch["screener"]>) => {
    setSaving(true);
    setError(null);
    const exit = await update({
      payload: { patch: { screener: patch } },
      reactivityKeys: [
        "settings",
        "screener",
        "senders",
        "mailboxes",
        "messages:allInboxes",
        "messages:senderViews",
      ],
    });
    setSaving(false);
    if (Exit.isFailure(exit)) {
      const failure = Cause.findErrorOption(exit.cause);
      setError(failure._tag === "Some" ? failure.value.message : "Could not save the setting");
    }
  };

  return (
    <ScreenerSettingsForm
      settings={settings?.screener ?? null}
      summary={summary}
      saving={saving}
      error={error}
      managedOn={managedOn}
      onChange={(patch) => void change(patch)}
    />
  );
}
