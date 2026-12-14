import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  ASSISTANT_INSTRUCTIONS_MAX,
  ASSISTANT_WRITING_STYLE_MAX,
  type ServerSettingsPatch,
} from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Sparkles } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useDefaultProvider } from "../../hooks/useStartThread.ts";
import { learnWritingStyleAtom, settingsAtom, updateSettingsAtom } from "../../state/settings.ts";
import { Button } from "../ui/Button.tsx";

export type GenerateResult =
  | { readonly text: string; readonly notice: string }
  | { readonly error: string };

export interface GenerateAction {
  readonly label: string;
  readonly busyLabel: string;
  readonly unavailable: string | null;
  readonly run: () => Promise<GenerateResult>;
}

export function TextSettingForm(props: {
  readonly id: string;
  readonly label: string;
  readonly note: ReactNode;
  readonly placeholder: string;
  readonly max: number;
  readonly saved: string | null;
  readonly onSave: (text: string) => Promise<string | null>;
  readonly generate?: GenerateAction;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [committed, setCommitted] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "generating">("idle");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (props.saved === null) return <p className="text-sm text-muted">Loading…</p>;
  const text = draft ?? props.saved;
  const dirty = text !== (committed ?? props.saved);
  const busy = status === "saving" || status === "generating";
  const { generate } = props;

  const save = async () => {
    setStatus("saving");
    setError(null);
    setNotice(null);
    const failure = await props.onSave(text);
    if (failure === null) {
      setCommitted(text);
      setStatus("saved");
    } else {
      setError(failure);
      setStatus("idle");
    }
  };

  const runGenerate = async (action: GenerateAction) => {
    setStatus("generating");
    setError(null);
    setNotice(null);
    const result = await action.run();
    if ("error" in result) {
      setError(result.error);
    } else {
      setDraft(result.text.slice(0, props.max));
      setNotice(result.notice);
    }
    setStatus("idle");
  };

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty && !busy) void save();
      }}
    >
      <label htmlFor={props.id} className="text-sm font-semibold">
        {props.label}
      </label>
      <p id={`${props.id}-note`} className="text-sm text-muted">
        {props.note}
      </p>
      <textarea
        id={props.id}
        aria-describedby={`${props.id}-note ${props.id}-count`}
        className="min-h-48 rounded-md border border-border bg-surface-raised px-2.5 py-2 text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
        rows={8}
        maxLength={props.max}
        value={text}
        placeholder={props.placeholder}
        disabled={busy}
        onChange={(event) => {
          setDraft(event.target.value);
          setStatus("idle");
          setNotice(null);
        }}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" disabled={!dirty || busy}>
          {status === "saving" ? "Saving…" : "Save"}
        </Button>
        {generate === undefined ? null : (
          <Button
            disabled={busy || generate.unavailable !== null}
            onClick={() => void runGenerate(generate)}
          >
            <Sparkles className="size-3.5 text-accent" />
            {status === "generating" ? generate.busyLabel : generate.label}
          </Button>
        )}
        {status === "saved" && !dirty ? (
          <span className="text-sm text-muted" role="status">
            Saved
          </span>
        ) : null}
        <span id={`${props.id}-count`} className="ml-auto text-xs text-muted">
          {text.length} / {props.max}
        </span>
      </div>
      {notice === null ? null : (
        <p className="text-sm" role="status">
          {notice}
        </p>
      )}
      {generate === undefined || generate.unavailable === null ? null : (
        <p className="text-sm text-muted">{generate.unavailable}</p>
      )}
      {error === null ? null : (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

const instructionsPlaceholder = [
  "Answer senders with a .be address in Dutch.",
  "Never draft replies to recruiters.",
  "Sign off with my first name only.",
].join("\n");

export function AssistantInstructionsForm(props: {
  readonly saved: string | null;
  readonly onSave: (instructions: string) => Promise<string | null>;
}) {
  return (
    <TextSettingForm
      id="assistant-instructions"
      label="Standing instructions"
      note="Tell the assistant once how you want your mail handled. Kinglet adds these instructions to every assistant conversation, triage run, reply draft and sender suggestion, so they use a few of your agent's tokens each time."
      placeholder={instructionsPlaceholder}
      max={ASSISTANT_INSTRUCTIONS_MAX}
      saved={props.saved}
      onSave={props.onSave}
    />
  );
}

const stylePlaceholder = [
  "- Writes Dutch to colleagues, English to everyone else",
  '- Starts with "Hi <first name>," and signs off with "Groeten, Jane"',
  "- Two or three short sentences, no small talk",
].join("\n");

export const learnedNotice = (samples: number) =>
  `Read ${samples === 1 ? "1 sent message" : `${samples} sent messages`}. Check the style and press Save to use it.`;

export function WritingStyleForm(props: {
  readonly saved: string | null;
  readonly agentAvailable: boolean;
  readonly onSave: (style: string) => Promise<string | null>;
  readonly onLearn: () => Promise<GenerateResult>;
}) {
  return (
    <TextSettingForm
      id="assistant-writing-style"
      label="Writing style"
      note="How you write, so reply drafts and mail the assistant writes for you sound like you. Write it yourself, or let your agent read up to 20 of your latest sent messages in one turn and describe your style. Nothing is saved until you press Save."
      placeholder={stylePlaceholder}
      max={ASSISTANT_WRITING_STYLE_MAX}
      saved={props.saved}
      onSave={props.onSave}
      generate={{
        label: "Learn from sent mail",
        busyLabel: "Reading sent mail…",
        unavailable: props.agentAvailable ? null : "Sign in to an agent to learn from sent mail.",
        run: props.onLearn,
      }}
    />
  );
}

const messageOf = (cause: Cause.Cause<{ readonly message: string }>, fallback: string) => {
  const failure = Cause.findErrorOption(cause);
  return failure._tag === "Some" ? failure.value.message : fallback;
};

export function AssistantSection() {
  const settings = AsyncResult.getOrElse(useAtomValue(settingsAtom), () => null);
  const update = useAtomSet(updateSettingsAtom, { mode: "promiseExit" });
  const learn = useAtomSet(learnWritingStyleAtom, { mode: "promiseExit" });
  const provider = useDefaultProvider();

  const save = async (patch: NonNullable<ServerSettingsPatch["assistant"]>, fallback: string) => {
    const exit = await update({
      payload: { patch: { assistant: patch } },
      reactivityKeys: ["settings"],
    });
    return Exit.isSuccess(exit) ? null : messageOf(exit.cause, fallback);
  };

  const learnStyle = async (): Promise<GenerateResult> => {
    if (provider === null) return { error: "Sign in to an agent to learn from sent mail." };
    const exit = await learn({ payload: { provider } });
    return Exit.isSuccess(exit)
      ? { text: exit.value.style, notice: learnedNotice(exit.value.samples) }
      : { error: messageOf(exit.cause, "Could not learn the writing style") };
  };

  return (
    <div className="flex flex-col gap-8">
      <AssistantInstructionsForm
        saved={settings?.assistant.instructions ?? null}
        onSave={(instructions) => save({ instructions }, "Could not save the instructions")}
      />
      <WritingStyleForm
        saved={settings?.assistant.writingStyle ?? null}
        agentAvailable={provider !== null}
        onSave={(writingStyle) => save({ writingStyle }, "Could not save the writing style")}
        onLearn={learnStyle}
      />
    </div>
  );
}
