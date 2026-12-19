import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { MessageDetail, MessageId, UnsubscribeInfo } from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { ExternalLink, MailX } from "lucide-react";
import { useState } from "react";
import { useChangesBlocked } from "../../hooks/useConnection.ts";
import { formatListDate } from "../../lib/format.ts";
import { accountsAtom, unsubscribeAtom } from "../../state/mail.ts";
import { ConfirmDialog } from "../ui/ConfirmDialog.tsx";

const actionClass =
  "inline-flex items-center gap-1 rounded text-xs text-muted underline-offset-2 hover:text-foreground hover:underline disabled:pointer-events-none disabled:opacity-50";

export const unsubscribeConfirmation = (from: string, to: string) =>
  `Kinglet sends an email from ${from === "" ? "your account" : from} to ${to} asking to stop this mail. A copy is kept in Sent.`;

export function UnsubscribeControl(props: {
  readonly info: UnsubscribeInfo;
  readonly from: string;
  readonly onUnsubscribe: () => Promise<string | null>;
}) {
  const { info } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const blocked = useChangesBlocked();

  const run = async () => {
    setBusy(true);
    setError(null);
    const failure = await props.onUnsubscribe();
    setBusy(false);
    setError(failure);
    return failure;
  };

  if (info.method === "link") {
    return (
      <p className="text-xs">
        <a href={info.target} target="_blank" rel="noreferrer noopener" className={actionClass}>
          <MailX className="size-3.5" />
          Unsubscribe on the sender's page
          <ExternalLink className="size-3" />
        </a>
      </p>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      {info.requestedAt === null ? null : (
        <span className="text-muted" role="status">
          Unsubscribe requested {formatListDate(info.requestedAt)}
        </span>
      )}
      <button
        type="button"
        className={actionClass}
        disabled={busy || blocked}
        title={
          info.method === "mail"
            ? `Sends an unsubscribe email to ${info.target}`
            : `Asks ${info.target} to stop this mail`
        }
        onClick={() => {
          if (info.method === "mail") setConfirming(true);
          else void run();
        }}
      >
        <MailX className="size-3.5" />
        {busy ? "Unsubscribing…" : info.requestedAt === null ? "Unsubscribe" : "Unsubscribe again"}
      </button>
      {error === null ? null : (
        <span className="text-danger" role="alert">
          {error}
        </span>
      )}
      {info.method === "mail" ? (
        <ConfirmDialog
          open={confirming}
          onOpenChange={setConfirming}
          title="Send an unsubscribe email?"
          description={unsubscribeConfirmation(props.from, info.target)}
          confirmLabel="Send"
          onConfirm={run}
        />
      ) : null}
    </div>
  );
}

export function MessageUnsubscribe(props: {
  readonly messageId: MessageId;
  readonly detail: MessageDetail;
}) {
  const accounts = AsyncResult.getOrElse(useAtomValue(accountsAtom), () => []);
  const unsubscribe = useAtomSet(unsubscribeAtom, { mode: "promiseExit" });
  const info = props.detail.unsubscribe;
  if (info === null) return null;
  const from = accounts.find((account) => account.id === props.detail.summary.accountId)?.email;
  return (
    <UnsubscribeControl
      info={info}
      from={from ?? ""}
      onUnsubscribe={async () => {
        const exit = await unsubscribe({
          payload: { messageId: props.messageId },
          reactivityKeys: [`message:${props.messageId}`],
        });
        if (Exit.isSuccess(exit)) return null;
        const failure = Cause.findErrorOption(exit.cause);
        return failure._tag === "Some" ? failure.value.message : "Could not unsubscribe";
      }}
    />
  );
}
