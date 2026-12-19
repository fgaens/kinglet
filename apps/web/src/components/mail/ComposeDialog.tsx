import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  DRAFT_UNCERTAIN_MESSAGE,
  FOLLOW_UP_CHOICES,
  parseAddressList,
  swapSignature,
  type Account,
  type ComposeError,
  type DraftId,
  type MessageId,
  type ReplyHeaders,
  type SavedDraft,
  type SendResult,
} from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Send } from "lucide-react";
import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { useChangesBlocked } from "../../hooks/useConnection.ts";
import { useDraftLifecycle, useDraftStore } from "../../hooks/useDrafts.ts";
import { useCompact } from "../../hooks/useLayout.ts";
import { useVisualViewport } from "../../hooks/useVisualViewport.ts";
import { dictationSupported, useDictation } from "../../lib/dictation.ts";
import { sameContent } from "../../lib/drafts.ts";
import { loadChunk } from "../../lib/homeScreen.ts";
import {
  ENDED_NOTICE,
  composeFromSaved,
  draftContent,
  draftViewAtom,
  forgetOpenDraft,
  newDraftId,
  rememberOpenDraft,
  statusText,
  type DraftStatus,
} from "../../state/drafts.ts";
import {
  accountsAtom,
  composeAtom,
  draftAtom,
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

const sentNotice = (result: SendResult) =>
  result.rejected.length === 0
    ? "Message sent"
    : `Message sent, but the mail server refused ${result.rejected.join(", ")}`;

const SEND_FAILED = "Sending failed. Check your connection and try again.";

function DraftWatch(props: {
  readonly id: DraftId;
  readonly onUpdate: (saved: SavedDraft) => void;
  readonly onEnded: () => void;
}) {
  const store = useDraftStore();
  const result = useAtomValue(draftAtom(props.id));
  const apply = useEffectEvent((saved: SavedDraft | null) => {
    const outcome = store.remote(props.id, saved);
    if (outcome === "updated" && saved !== null) props.onUpdate(saved);
    if (outcome === "ended") props.onEnded();
  });
  const value = AsyncResult.isSuccess(result) ? result.value : undefined;
  useEffect(() => {
    if (value !== undefined) apply(value);
  }, [value]);
  return null;
}

export function ComposeForm(props: {
  readonly initial: ComposeState;
  readonly onClose: () => void;
  readonly onSent?: () => void;
  readonly onChange?: (draft: ComposeState) => void;
  readonly onBusyChange?: (busy: boolean) => void;
  readonly showDiscard?: boolean;
  readonly saving?: boolean;
  readonly onDelete?: () => void;
  readonly onEnded?: (notice: string) => void;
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
  const target = props.replyTo;
  if (props.saving === true && target !== undefined && draft.replyToMessageId !== target.messageId)
    setDraft({ ...draft, replyToMessageId: target.messageId, replyHeaders: target.headers });
  const [showCopies, setShowCopies] = useState(props.initial.cc !== "" || props.initial.bcc !== "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const store = useDraftStore();
  const saving = props.saving === true;
  const draftId = draft.draftId ?? null;
  const view = useAtomValue(draftViewAtom(draftId ?? ""));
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

  const withDraftId = (value: ComposeState): ComposeState =>
    !saving ||
    (value.draftId !== undefined && value.draftId !== null) ||
    sameContent(draftContent(value), draftContent(props.initial))
      ? value
      : { ...value, draftId: newDraftId() };
  const update = (patch: Partial<ComposeState>) =>
    setDraft((value) => withDraftId({ ...value, ...patch }));
  const changed = useEffectEvent((value: ComposeState) => {
    props.onChange?.(value);
    if (saving && value.draftId !== undefined && value.draftId !== null)
      store.change(value.draftId, draftContent(value));
  });
  useEffect(() => changed(draft), [draft]);
  useEffect(
    () =>
      store.onRename((from, to) =>
        setDraft((current) => (current.draftId === from ? { ...current, draftId: to } : current)),
      ),
    [store],
  );
  const takeUpdate = (saved: SavedDraft) => {
    const next = composeFromSaved(saved);
    setDraft(next);
    if (next.cc !== "" || next.bcc !== "") setShowCopies(true);
  };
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
    if (saving) {
      await submitDraft();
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
    setNotice({ id: Date.now(), text: sentNotice(exit.value) });
    if (mounted.current) finish.current();
  };

  const submitDraft = async () => {
    const id = draftId ?? newDraftId();
    if (draftId === null) setDraft((current) => ({ ...current, draftId: id }));
    markBusy(true);
    setError(null);
    const exit = await store.send(id, draftContent(draft));
    markBusy(false);
    if (Exit.isFailure(exit)) {
      const failure = Cause.findErrorOption(exit.cause);
      const known =
        failure._tag === "Some" &&
        (failure.value._tag === "DraftSendError" || failure.value._tag === "DraftError");
      const reason = known && "reason" in failure.value ? failure.value.reason : null;
      const message = !known
        ? SEND_FAILED
        : reason === "uncertain"
          ? DRAFT_UNCERTAIN_MESSAGE
          : (failure.value.message ?? SEND_FAILED);
      if (mounted.current) setError(message);
      else setNotice({ id: Date.now(), text: `Message not sent: ${message}` });
      return;
    }
    setNotice({ id: Date.now(), text: sentNotice(exit.value.result) });
    if (mounted.current) finish.current();
  };

  const status = saving ? (
    <span aria-live="polite" data-draft-status="" className="text-xs text-muted">
      {statusText(view.status)}
    </span>
  ) : null;

  const deleteButton =
    props.onDelete === undefined ? null : (
      <Button disabled={busy} onClick={props.onDelete}>
        Delete draft
      </Button>
    );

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
            setDraft((value) => withDraftId(switchAccount(value, accountId, accounts)));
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
      {saving && view.uncertain ? (
        <p className="text-sm text-warning">{DRAFT_UNCERTAIN_MESSAGE}</p>
      ) : null}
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

  const watch =
    saving && draftId !== null && view.version > 0 ? (
      <DraftWatch
        id={draftId}
        onUpdate={takeUpdate}
        onEnded={() => props.onEnded?.(ENDED_NOTICE)}
      />
    ) : null;

  if (sheet !== undefined)
    return (
      <>
        {watch}
        {sheet(sendButton)}
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-4">
          {fields}
          <div className="flex flex-wrap items-center gap-2">
            {extras}
            {status}
            {deleteButton}
          </div>
        </div>
      </>
    );

  return (
    <div className="flex flex-col gap-3">
      {watch}
      {fields}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {extras}
        {status}
        {deleteButton ??
          (props.showDiscard === false ? null : (
            <Button disabled={busy} onClick={props.onClose}>
              Discard
            </Button>
          ))}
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

export const NOT_SAVED_YET = "Draft not saved yet. Kinglet keeps trying while it stays open.";

export const closedNotice = (status: DraftStatus, saved: string | null) => {
  switch (status._tag) {
    case "failed":
      return `Draft not saved: ${status.message}`;
    case "kept":
      return `Draft saved on ${status.place}`;
    case "retrying":
    case "unkept":
    case "saving":
      return NOT_SAVED_YET;
    default:
      return saved;
  }
};

export function ComposeDialog() {
  useDraftLifecycle();
  const [compose, setCompose] = useAtom(composeAtom);
  const store = useDraftStore();
  const setNotice = useAtomSet(noticeAtom);
  const [deleting, setDeleting] = useState(false);
  const [latest, setLatest] = useState<ComposeState | null>(null);
  const busy = useRef(false);
  const compact = useCompact();
  const [shownCompact, setShownCompact] = useState(compact);
  const [resumed, setResumed] = useState<ComposeState | null>(null);
  if (shownCompact !== compact) {
    setShownCompact(compact);
    setResumed(latest);
  }
  const draftId = latest?.draftId ?? compose?.draftId ?? null;
  const version = useAtomValue(draftViewAtom(draftId ?? "")).version;
  const open = compose !== null;
  useEffect(() => {
    if (open && draftId !== null && version > 0) rememberOpenDraft(draftId);
  }, [open, draftId, version]);
  useEffect(() => {
    if (compose === null || draftId === null || compose.draftId === draftId) return;
    setCompose({ ...compose, draftId });
  }, [compose, draftId, setCompose]);
  const notify = (text: string) => setNotice({ id: Date.now(), text });
  const close = () => {
    setLatest(null);
    setResumed(null);
    setDeleting(false);
    setCompose(null);
    forgetOpenDraft();
  };
  const dismiss = () => {
    if (busy.current) return;
    const changed =
      compose !== null &&
      latest !== null &&
      !sameContent(draftContent(compose), draftContent(latest));
    close();
    if (draftId === null) return;
    void store.close(draftId).then((status) => {
      const text = closedNotice(status, changed ? "Draft saved" : null);
      if (text !== null) notify(text);
    });
  };
  const onOpenChange = (next: boolean) => {
    if (!next) dismiss();
  };
  const remove = async () => {
    if (draftId === null) {
      close();
      return null;
    }
    const exit = await store.discard(draftId);
    if (Exit.isFailure(exit)) {
      const failure = Cause.findErrorOption(exit.cause);
      return failure._tag === "Some" && failure.value instanceof Error
        ? failure.value.message
        : "Could not delete the draft. Check your connection and try again.";
    }
    close();
    notify("Draft deleted");
    return null;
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
          saving
          onClose={close}
          onChange={setLatest}
          onDelete={() => {
            if (draftId === null) close();
            else setDeleting(true);
          }}
          onEnded={(text) => {
            close();
            notify(text);
          }}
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
          open={deleting}
          onOpenChange={setDeleting}
          title="Delete this draft?"
          description="It is removed from Drafts on every device."
          confirmLabel="Delete draft"
          onConfirm={remove}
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
