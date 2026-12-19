import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  FOLLOW_UP_CHOICES,
  parseAddressList,
  swapSignature,
  type Account,
  type ComposeError,
  type MessageId,
  type ReplyHeaders,
} from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Send } from "lucide-react";
import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { useChangesBlocked } from "../../hooks/useConnection.ts";
import { useCompact } from "../../hooks/useLayout.ts";
import { useVisualViewport } from "../../hooks/useVisualViewport.ts";
import { dictationSupported, useDictation } from "../../lib/dictation.ts";
import { loadChunk } from "../../lib/homeScreen.ts";
import {
  accountsAtom,
  composeAtom,
  noticeAtom,
  sendMailAtom,
  type ComposeState,
} from "../../state/mail.ts";
import { Button } from "../ui/Button.tsx";
import { ConfirmDialog } from "../ui/ConfirmDialog.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { Field, Input, Select } from "../ui/Field.tsx";
import { DictationPreview, MicButton } from "../ui/MicButton.tsx";

const modeClass = (active: boolean) =>
  `rounded px-2.5 py-1 text-xs font-medium transition-colors ${
    active ? "bg-surface-raised text-foreground shadow-sm" : "text-muted hover:text-foreground"
  }`;

const MarkdownPreview = lazy(() =>
  loadChunk(() => import("./MarkdownPreview.tsx")).then((module) => ({
    default: module.MarkdownPreview,
  })),
);

const textAreaLook =
  "rounded-md border border-border bg-surface-raised p-2.5 font-[inherit] text-sm compact:text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/20";

const textArea = `min-h-64 w-full resize-y ${textAreaLook}`;

const sheetTextArea = `min-h-40 w-full flex-1 resize-none ${textAreaLook}`;

const addressAttributes = {
  inputMode: "email",
  autoCapitalize: "off",
  autoCorrect: "off",
  spellCheck: false,
} as const;

export const switchAccount = (
  draft: ComposeState,
  accountId: ComposeState["accountId"],
  accounts: ReadonlyArray<Pick<Account, "id" | "signature">>,
): ComposeState => {
  const signatureOf = (id: ComposeState["accountId"]) =>
    accounts.find((account) => account.id === id)?.signature ?? "";
  return {
    ...draft,
    accountId,
    text: swapSignature(draft.text, signatureOf(draft.accountId), signatureOf(accountId)),
  };
};

export const sameCompose = (a: ComposeState, b: ComposeState) =>
  a.accountId === b.accountId &&
  a.to === b.to &&
  a.cc === b.cc &&
  a.bcc === b.bcc &&
  a.subject === b.subject &&
  a.text === b.text;

export function ComposeForm(props: {
  readonly initial: ComposeState;
  readonly onClose: () => void;
  readonly onSent?: () => void;
  readonly onChange?: (draft: ComposeState) => void;
  readonly onBusyChange?: (busy: boolean) => void;
  readonly showDiscard?: boolean;
  readonly replyTo?: { readonly messageId: MessageId; readonly headers: ReplyHeaders };
  readonly sheetHeader?: (send: ReactNode) => ReactNode;
}) {
  const compact = useCompact();
  const offline = useChangesBlocked();
  const sheet = props.sheetHeader;
  const addressProps = compact ? addressAttributes : {};
  const accounts = AsyncResult.getOrElse(useAtomValue(accountsAtom), () => []);
  const send = useAtomSet(sendMailAtom, { mode: "promiseExit" });
  const setNotice = useAtomSet(noticeAtom);
  const [draft, setDraft] = useState(props.initial);
  const [showCopies, setShowCopies] = useState(props.initial.cc !== "" || props.initial.bcc !== "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const followUpDays = draft.followUpDays ?? null;
  const [previewing, setPreviewing] = useState(false);
  const sending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const finish = useRef(props.onSent ?? props.onClose);
  const reportBusy = useRef(props.onBusyChange);
  useEffect(() => {
    finish.current = props.onSent ?? props.onClose;
    reportBusy.current = props.onBusyChange;
  });
  const markBusy = (value: boolean) => {
    sending.current = value;
    reportBusy.current?.(value);
    if (mounted.current) setBusy(value);
  };
  const replying = props.initial.replyToMessageId !== null;

  const update = (patch: Partial<ComposeState>) => setDraft((value) => ({ ...value, ...patch }));
  const changed = useEffectEvent((value: ComposeState) => props.onChange?.(value));
  useEffect(() => changed(draft), [draft]);
  const body = useRef<HTMLTextAreaElement>(null);
  const dictation = useDictation(body, draft.text, (text) => update({ text }));

  const submit = async () => {
    if (sending.current || offline) return;
    dictation.stop();
    const to = parseAddressList(draft.to);
    const cc = parseAddressList(draft.cc);
    const bcc = parseAddressList(draft.bcc);
    const invalid = [...to.invalid, ...cc.invalid, ...bcc.invalid];
    if (invalid.length > 0) {
      setError(`Invalid address: ${invalid.join(", ")}`);
      return;
    }
    if (to.addresses.length + cc.addresses.length + bcc.addresses.length === 0) {
      setError("Add at least one recipient");
      return;
    }
    const replyHeaders = props.replyTo?.headers ?? draft.replyHeaders;
    markBusy(true);
    setError(null);
    const exit = await send({
      payload: {
        draft: {
          accountId: draft.accountId,
          to: to.addresses,
          cc: cc.addresses,
          bcc: bcc.addresses,
          subject: draft.subject,
          text: draft.text,
          replyToMessageId: props.replyTo?.messageId ?? draft.replyToMessageId,
          ...(replyHeaders === undefined ? {} : { replyHeaders }),
          ...(followUpDays === null ? {} : { followUpDays }),
        },
      },
    });
    markBusy(false);
    if (Exit.isFailure(exit)) {
      const failure = Cause.findErrorOption(exit.cause);
      const message =
        failure._tag === "Some"
          ? (failure.value as ComposeError).message
          : "Sending failed. Check your connection and try again.";
      if (mounted.current) setError(message);
      else setNotice({ id: Date.now(), text: `Message not sent: ${message}` });
      return;
    }
    const refused = exit.value.rejected;
    setNotice({
      id: Date.now(),
      text:
        refused.length === 0
          ? "Message sent"
          : `Message sent, but the mail server refused ${refused.join(", ")}`,
    });
    if (mounted.current) finish.current();
  };

  const sendButton = (
    <Button variant="primary" disabled={busy || offline} onClick={() => void submit()}>
      <Send className="size-4" />
      {offline ? "Offline" : busy ? "Sending…" : "Send"}
    </Button>
  );

  const fields = (
    <>
      <Field label="From">
        <Select
          value={draft.accountId}
          disabled={replying}
          onChange={(event) => {
            const accountId = event.target.value as ComposeState["accountId"];
            setDraft((value) => switchAccount(value, accountId, accounts));
          }}
        >
          {accounts.map((account) => (
            <option key={account.id} value={account.id}>
              {account.displayName === ""
                ? account.email
                : `${account.displayName} <${account.email}>`}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="To">
        <div className="flex gap-2">
          <Input
            className="flex-1"
            value={draft.to}
            placeholder="name@example.com, …"
            autoFocus={draft.to === ""}
            {...addressProps}
            onChange={(event) => update({ to: event.target.value })}
          />
          {showCopies ? null : (
            <Button variant="ghost" onClick={() => setShowCopies(true)}>
              Cc/Bcc
            </Button>
          )}
        </div>
      </Field>
      {showCopies ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Cc">
            <Input
              value={draft.cc}
              {...addressProps}
              onChange={(event) => update({ cc: event.target.value })}
            />
          </Field>
          <Field label="Bcc">
            <Input
              value={draft.bcc}
              {...addressProps}
              onChange={(event) => update({ bcc: event.target.value })}
            />
          </Field>
        </div>
      ) : null}
      <Field label="Subject">
        <Input
          value={draft.subject}
          onChange={(event) => update({ subject: event.target.value })}
        />
      </Field>
      <div className="flex items-center gap-2">
        <div
          role="group"
          aria-label="Message mode"
          className="flex gap-0.5 rounded-md bg-surface p-0.5"
        >
          <button
            type="button"
            className={modeClass(!previewing)}
            aria-pressed={!previewing}
            onClick={() => setPreviewing(false)}
          >
            Write
          </button>
          <button
            type="button"
            className={modeClass(previewing)}
            aria-pressed={previewing}
            onClick={() => {
              dictation.stop();
              setPreviewing(true);
            }}
          >
            Preview
          </button>
        </div>
        <span className="text-xs text-muted">Markdown supported</span>
      </div>
      {previewing ? (
        <div className="min-h-64 rounded-md border border-border">
          <Suspense fallback={null}>
            <MarkdownPreview text={draft.text} />
          </Suspense>
        </div>
      ) : null}
      <textarea
        ref={body}
        hidden={previewing}
        aria-label="Message"
        className={sheet === undefined ? textArea : sheetTextArea}
        value={draft.text}
        autoFocus={draft.to !== ""}
        onChange={(event) => update({ text: event.target.value })}
        onFocus={(event) => {
          if (
            (replying || props.initial.text.startsWith("\n")) &&
            event.target.selectionStart === event.target.value.length
          ) {
            event.target.setSelectionRange(0, 0);
          }
        }}
      />
      <DictationPreview text={dictation.interim} />
      {error === null ? null : (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </>
  );

  const extras = (
    <>
      <label className="mr-auto flex items-center gap-2 text-sm text-muted">
        Remind me if no reply
        <Select
          aria-label="Remind me if no reply"
          value={followUpDays ?? ""}
          onChange={(event) =>
            update({
              followUpDays: event.target.value === "" ? null : Number(event.target.value),
            })
          }
        >
          <option value="">Off</option>
          {FOLLOW_UP_CHOICES.map((choice) => (
            <option key={choice.days} value={choice.days}>
              {choice.label}
            </option>
          ))}
        </Select>
      </label>
      {dictationSupported ? (
        previewing ? null : (
          <MicButton listening={dictation.listening} onToggle={dictation.toggle} />
        )
      ) : null}
    </>
  );

  if (sheet !== undefined)
    return (
      <>
        {sheet(sendButton)}
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-4">
          {fields}
          <div className="flex flex-wrap items-center gap-2">{extras}</div>
        </div>
      </>
    );

  return (
    <div className="flex flex-col gap-3">
      {fields}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {extras}
        {props.showDiscard === false ? null : (
          <Button disabled={busy} onClick={props.onClose}>
            Discard
          </Button>
        )}
        {sendButton}
      </div>
    </div>
  );
}

function ComposeSheet(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly children: ReactNode;
}) {
  const area = useVisualViewport(props.open);
  return (
    <BaseDialog.Root open={props.open} onOpenChange={props.onOpenChange}>
      <BaseDialog.Portal>
        <BaseDialog.Popup
          data-sheet="compose"
          style={area === null ? undefined : { top: area.top, height: area.height }}
          className="fixed inset-x-0 top-0 z-50 flex h-dvh flex-col overflow-hidden bg-background pt-safe px-safe pb-safe text-foreground outline-none"
        >
          {props.children}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

export function ComposeDialog() {
  const [compose, setCompose] = useAtom(composeAtom);
  const [confirming, setConfirming] = useState(false);
  const [latest, setLatest] = useState<ComposeState | null>(null);
  const busy = useRef(false);
  const compact = useCompact();
  const [shownCompact, setShownCompact] = useState(compact);
  const [resumed, setResumed] = useState<ComposeState | null>(null);
  if (shownCompact !== compact) {
    setShownCompact(compact);
    setResumed(latest);
  }
  const close = () => {
    setLatest(null);
    setResumed(null);
    setConfirming(false);
    setCompose(null);
  };
  const dismiss = () => {
    if (busy.current) return;
    if (compose !== null && latest !== null && !sameCompose(compose, latest)) {
      setConfirming(true);
      return;
    }
    close();
  };
  const onOpenChange = (open: boolean) => {
    if (!open) dismiss();
  };
  const title =
    compose === null
      ? "New message"
      : compose.replyToMessageId !== null
        ? "Reply"
        : compose.subject.startsWith("Fwd:")
          ? "Forward"
          : "New message";
  const content =
    compose === null ? null : (
      <>
        <ComposeForm
          initial={resumed ?? compose}
          onClose={close}
          onChange={setLatest}
          onBusyChange={(value) => {
            busy.current = value;
          }}
          {...(compact
            ? {
                sheetHeader: (send: ReactNode) => (
                  <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-2">
                    <Button variant="ghost" className="shrink-0 px-2 text-accent" onClick={dismiss}>
                      Cancel
                    </Button>
                    <BaseDialog.Title className="min-w-0 flex-1 truncate text-center text-base font-semibold">
                      {title}
                    </BaseDialog.Title>
                    {send}
                  </header>
                ),
              }
            : {})}
        />
        <ConfirmDialog
          open={confirming}
          onOpenChange={setConfirming}
          title="Discard this message?"
          description="What you wrote is not saved anywhere."
          confirmLabel="Discard message"
          onConfirm={() => {
            close();
            return Promise.resolve(null);
          }}
        />
      </>
    );
  if (compact)
    return (
      <ComposeSheet open={compose !== null} onOpenChange={onOpenChange}>
        {content}
      </ComposeSheet>
    );
  return (
    <Dialog open={compose !== null} onOpenChange={onOpenChange} title={title} width="max-w-2xl">
      {content}
    </Dialog>
  );
}
