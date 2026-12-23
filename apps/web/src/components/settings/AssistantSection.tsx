import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  ASSISTANT_INSTRUCTIONS_MAX,
  ASSISTANT_WRITING_STYLE_MAX,
  type AssistantSettings,
  type MailRule,
  type MailRuleId,
  type RuleFolderScope,
  type ServerSettingsPatch,
} from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Sparkles } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useManagedOn } from "../../hooks/useDevice.ts";
import { useAutomationState, type AutomationState } from "../../hooks/useAutomationState.ts";
import { useDefaultProvider } from "../../hooks/useStartThread.ts";
import { usePendingEdit } from "./PendingEdits.tsx";
import { closeSettings } from "../../lib/settingsRoute.ts";
import { SettingsLink } from "./SettingsLink.tsx";
import { assistantOpenAtom, selectedThreadIdAtom } from "../../state/agents.ts";
import { accountsAtom, mailboxesAtom } from "../../state/mail.ts";
import {
  learnWritingStyleAtom,
  runRuleAtom,
  settingsAtom,
  updateSettingsAtom,
} from "../../state/settings.ts";
import { Button } from "../ui/Button.tsx";
import { ManagedNote } from "./ManagedNote.tsx";
import { RulesForm } from "./RulesSection.tsx";
import { SettingRow } from "./ScreenerSection.tsx";

type AssistantPatch = NonNullable<ServerSettingsPatch["assistant"]>;

export function AutomationForm(props: {
  readonly settings: Pick<AssistantSettings, "autoTriage" | "autoDraft"> | null;
  readonly state: AutomationState;
  readonly saving: boolean;
  readonly error: string | null;
  readonly onChange: (patch: AssistantPatch) => void;
  readonly children?: ReactNode;
}) {
  if (props.settings === null) return <p className="text-sm text-muted">Loading…</p>;
  const { autoTriage, autoDraft } = props.settings;
  return (
    <section className="flex flex-col gap-3" aria-labelledby="assistant-automation">
      <h3 id="assistant-automation" className="text-sm font-semibold">
        New mail
      </h3>
      <p className="text-sm text-muted">
        Automatic triage uses your agent’s tokens. It enables automatic drafts and rules on new
        mail. When a rule handles a message, Kinglet skips the automatic draft.
      </p>
      <details className="text-sm text-muted">
        <summary className="cursor-pointer text-foreground">Usage limits and catch-up</summary>
        Automation pauses while a usage limit is 90% used or more than 10% ahead of its pace. Unread
        mail that arrives meanwhile, or while Kinglet is closed, is handled afterwards, up to 7 days
        back.
      </details>
      {!autoTriage && autoDraft ? (
        <p role="status" className="text-sm text-warning">
          Automatic drafts are paused until you turn on automatic triage.
        </p>
      ) : null}
      <ul className="divide-y divide-border rounded-lg border border-border bg-surface-raised">
        <SettingRow
          id="assistant-auto-triage"
          title="Triage new mail automatically"
          description="Labels new Inbox mail as Needs reply, To do, FYI, Updates or Promotions in one short turn."
          checked={autoTriage}
          disabled={props.saving}
          onChange={(checked) => props.onChange({ autoTriage: checked })}
        />
        <SettingRow
          id="assistant-auto-draft"
          title="Draft replies automatically"
          description="Prepares drafts in Reply later for mail labelled Needs reply, one turn per draft. Kinglet never sends them."
          checked={autoDraft}
          disabled={props.saving || !autoTriage}
          onChange={(checked) => props.onChange({ autoDraft: checked })}
        />
      </ul>
      {!autoTriage || props.state._tag === "ready" ? null : (
        <p className="text-sm text-warning" role="status">
          {props.state._tag === "noAgent"
            ? "Automation waits until an agent is signed in."
            : `Paused: ${props.state.reason}`}
        </p>
      )}
      {props.error === null ? null : (
        <p className="text-sm text-danger" role="alert">
          {props.error}
        </p>
      )}
      {autoTriage && props.state._tag === "noAgent" ? (
        <p className="text-sm text-muted">
          Sign in to Claude Code or Codex on the computer running Kinglet. Automation resumes when
          an agent is available.
        </p>
      ) : null}
      {props.children}
    </section>
  );
}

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

  if (committed !== null && props.saved === committed) {
    setCommitted(null);
    if (draft === committed) setDraft(null);
  }

  const text = draft ?? props.saved ?? "";
  const dirty = draft !== null && text !== (committed ?? props.saved);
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
    return failure;
  };

  usePendingEdit(props.label, dirty, busy, save);
  if (props.saved === null) return <p className="text-sm text-muted">Loading…</p>;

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

function useSaveAssistant() {
  const update = useAtomSet(updateSettingsAtom, { mode: "promiseExit" });
  const save = async (patch: AssistantPatch, fallback: string) => {
    const exit = await update({
      payload: { patch: { assistant: patch } },
      reactivityKeys: ["settings"],
    });
    return Exit.isSuccess(exit) ? null : messageOf(exit.cause, fallback);
  };

  return save;
}

export function AutomationSection() {
  const managedOn = useManagedOn();
  return managedOn === null ? <HostAutomationSection /> : <ManagedNote text={managedOn} />;
}

function HostAutomationSection() {
  const save = useSaveAssistant();
  const { automationState, provider, now } = useAutomationState();
  const settings = AsyncResult.getOrElse(useAtomValue(settingsAtom), () => null);
  const runRule = useAtomSet(runRuleAtom, { mode: "promiseExit" });
  const setSelectedThread = useAtomSet(selectedThreadIdAtom);
  const setAssistantOpen = useAtomSet(assistantOpenAtom);
  const accounts = AsyncResult.getOrElse(useAtomValue(accountsAtom), () => []);
  const mailboxes = AsyncResult.getOrElse(useAtomValue(mailboxesAtom), () => []);
  const [saving, setSaving] = useState(false);
  const [automationError, setAutomationError] = useState<string | null>(null);

  const changeAutomation = async (patch: AssistantPatch) => {
    setSaving(true);
    setAutomationError(await save(patch, "Could not save the setting"));
    setSaving(false);
  };

  const saveRules = (rules: ReadonlyArray<MailRule>) => save({ rules }, "Could not save the rules");

  const startRun = async (ruleId: MailRuleId, scope: RuleFolderScope) => {
    const exit = await runRule({ payload: { ruleId, scope }, reactivityKeys: ["threads"] });
    if (Exit.isFailure(exit)) return messageOf(exit.cause, "Could not start the rule");
    setSelectedThread(exit.value.threadId);
    setAssistantOpen(true);
    closeSettings();
    return null;
  };

  return (
    <div className="flex flex-col gap-8">
      <AutomationForm
        settings={settings?.assistant ?? null}
        state={automationState}
        saving={saving}
        error={automationError}
        onChange={(patch) => void changeAutomation(patch)}
      >
        <RulesForm
          rules={settings?.assistant.rules ?? null}
          accounts={accounts}
          mailboxes={mailboxes}
          agentAvailable={provider !== null}
          autoTriage={settings?.assistant.autoTriage ?? false}
          today={now}
          newId={() => crypto.randomUUID() as MailRuleId}
          onSave={saveRules}
          onRun={startRun}
        />
      </AutomationForm>
      <SettingsLink section="notifications" className="text-sm text-accent hover:underline">
        Manage Smart notifications separately
      </SettingsLink>
    </div>
  );
}

export function AssistantSection() {
  const managedOn = useManagedOn();
  return managedOn === null ? <HostAssistantSection /> : <ManagedNote text={managedOn} />;
}

function HostAssistantSection() {
  const save = useSaveAssistant();
  const provider = useDefaultProvider();
  const settings = AsyncResult.getOrElse(useAtomValue(settingsAtom), () => null);
  const learn = useAtomSet(learnWritingStyleAtom, { mode: "promiseExit" });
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
