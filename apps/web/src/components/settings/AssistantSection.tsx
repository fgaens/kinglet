import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { ASSISTANT_INSTRUCTIONS_MAX } from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { settingsAtom, updateSettingsAtom } from "../../state/settings.ts";
import { Button } from "../ui/Button.tsx";

const placeholder = [
  "Answer senders with a .be address in Dutch.",
  "Never draft replies to recruiters.",
  "Sign off with my first name only.",
].join("\n");

export function AssistantInstructionsForm(props: {
  readonly saved: string | null;
  readonly onSave: (instructions: string) => Promise<string | null>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [committed, setCommitted] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);

  if (props.saved === null) return <p className="text-sm text-muted">Loading…</p>;
  const text = draft ?? props.saved;
  const dirty = text !== (committed ?? props.saved);

  const save = async () => {
    setStatus("saving");
    setError(null);
    const failure = await props.onSave(text);
    if (failure === null) {
      setCommitted(text);
      setStatus("saved");
    } else {
      setError(failure);
      setStatus("idle");
    }
  };

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty && status !== "saving") void save();
      }}
    >
      <label htmlFor="assistant-instructions" className="text-sm font-semibold">
        Standing instructions
      </label>
      <p id="assistant-instructions-note" className="text-sm text-muted">
        Tell the assistant once how you want your mail handled. Kinglet adds these instructions to
        every assistant conversation, triage run, reply draft and sender suggestion, so they use a
        few of your agent's tokens each time.
      </p>
      <textarea
        id="assistant-instructions"
        aria-describedby="assistant-instructions-note assistant-instructions-count"
        className="min-h-48 rounded-md border border-border bg-surface-raised px-2.5 py-2 text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
        rows={8}
        maxLength={ASSISTANT_INSTRUCTIONS_MAX}
        value={text}
        placeholder={placeholder}
        disabled={status === "saving"}
        onChange={(event) => {
          setDraft(event.target.value);
          setStatus("idle");
        }}
      />
      <div className="flex items-center gap-3">
        <Button type="submit" variant="primary" disabled={!dirty || status === "saving"}>
          {status === "saving" ? "Saving…" : "Save"}
        </Button>
        {status === "saved" && !dirty ? (
          <span className="text-sm text-muted" role="status">
            Saved
          </span>
        ) : null}
        <span id="assistant-instructions-count" className="ml-auto text-xs text-muted">
          {text.length} / {ASSISTANT_INSTRUCTIONS_MAX}
        </span>
      </div>
      {error === null ? null : (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

export function AssistantSection() {
  const settings = AsyncResult.getOrElse(useAtomValue(settingsAtom), () => null);
  const update = useAtomSet(updateSettingsAtom, { mode: "promiseExit" });

  const save = async (instructions: string) => {
    const exit = await update({
      payload: { patch: { assistant: { instructions } } },
      reactivityKeys: ["settings"],
    });
    if (Exit.isSuccess(exit)) return null;
    const failure = Cause.findErrorOption(exit.cause);
    return failure._tag === "Some" ? failure.value.message : "Could not save the instructions";
  };

  return (
    <AssistantInstructionsForm saved={settings?.assistant.instructions ?? null} onSave={save} />
  );
}
