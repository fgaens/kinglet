import { useAtomValue } from "@effect/atom-react";
import type { MessageId } from "@nai/contracts";
import { AsyncResult } from "effect/reactivity";
import { ArrowLeft, Paperclip } from "lucide-react";
import { displayName, formatAddressList, formatBytes, formatFullDate } from "../../lib/format.ts";
import { messageDetailAtom, selectedMessageIdAtom } from "../../state/mail.ts";
import { IconButton } from "../ui/Button.tsx";
import { HtmlBody, PlainTextBody } from "./EmailBody.tsx";

function MessageView(props: { readonly messageId: MessageId; readonly onBack: () => void }) {
  const result = useAtomValue(messageDetailAtom(props.messageId));
  const detail = AsyncResult.getOrElse(result, () => null);
  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
        <IconButton
          aria-label="Back to messages"
          className="-ml-2 md:hidden"
          onClick={props.onBack}
        >
          <ArrowLeft className="size-5" />
        </IconButton>
        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">
          {detail?.summary.subject || "(no subject)"}
        </h1>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6">
        {detail === null ? (
          <p className="text-sm text-muted">
            {AsyncResult.isFailure(result) ? "Could not load this message." : "Loading…"}
          </p>
        ) : (
          <article className="mx-auto flex max-w-3xl flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h2 className="text-lg font-semibold">{detail.summary.subject || "(no subject)"}</h2>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 text-sm">
                <span>
                  <span className="font-medium">{displayName(detail.summary.from[0])}</span>{" "}
                  <span className="text-muted">{detail.summary.from[0]?.address}</span>
                </span>
                <time className="text-xs text-muted">{formatFullDate(detail.summary.date)}</time>
              </div>
              <p className="text-xs text-muted">To: {formatAddressList(detail.summary.to)}</p>
              {detail.summary.cc.length > 0 ? (
                <p className="text-xs text-muted">Cc: {formatAddressList(detail.summary.cc)}</p>
              ) : null}
            </div>
            {detail.html !== null ? (
              <HtmlBody html={detail.html} />
            ) : (
              <PlainTextBody text={detail.text ?? ""} />
            )}
            {detail.attachments.filter((a) => !a.inline).length > 0 ? (
              <ul className="flex flex-wrap gap-2">
                {detail.attachments
                  .filter((attachment) => !attachment.inline)
                  .map((attachment, index) => (
                    <li
                      key={`${attachment.filename}-${index}`}
                      className="flex items-center gap-2 rounded-md border border-border px-2.5 py-1.5 text-xs"
                    >
                      <Paperclip className="size-3.5 text-muted" />
                      <span className="max-w-48 truncate">{attachment.filename}</span>
                      <span className="text-muted">{formatBytes(attachment.size)}</span>
                    </li>
                  ))}
              </ul>
            ) : null}
          </article>
        )}
      </div>
    </>
  );
}

export function Reader(props: { readonly onBack: () => void }) {
  const messageId = useAtomValue(selectedMessageIdAtom);
  if (messageId === null) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted">
        Select a message to read it.
      </div>
    );
  }
  return <MessageView key={messageId} messageId={messageId} onBack={props.onBack} />;
}
