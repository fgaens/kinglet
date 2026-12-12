import { useAtomValue } from "@effect/atom-react";
import {
  suggestedPrompts,
  type MessageId,
  type RuntimeMode,
  type AgentProviderKind,
} from "@kinglet/contracts";
import { AsyncResult } from "effect/reactivity";
import { Sparkles } from "lucide-react";
import { useState } from "react";
import { useDefaultProvider, useStartThread } from "../../hooks/useStartThread.ts";
import { messageDetailAtom } from "../../state/mail.ts";

function Chips(props: {
  readonly messageId: MessageId | null;
  readonly detail: Parameters<typeof suggestedPrompts>[0];
  readonly provider?: AgentProviderKind | null;
  readonly mode?: RuntimeMode;
  readonly className?: string;
}) {
  const start = useStartThread();
  const fallback = useDefaultProvider();
  const [busy, setBusy] = useState<string | null>(null);
  if ((props.provider ?? fallback) === null) return null;
  return (
    <div className={`flex flex-wrap gap-1.5 ${props.className ?? ""}`}>
      {suggestedPrompts(props.detail).map((suggestion) => (
        <button
          key={suggestion.id}
          type="button"
          disabled={busy !== null}
          className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-xs text-muted transition-colors hover:border-accent hover:text-foreground disabled:opacity-50"
          onClick={async () => {
            setBusy(suggestion.id);
            await start({
              text: suggestion.prompt,
              contextMessageId: props.messageId,
              provider: props.provider ?? null,
              ...(props.mode === undefined ? {} : { mode: props.mode }),
            });
            setBusy(null);
          }}
        >
          <Sparkles className="size-3 text-accent" />
          {busy === suggestion.id ? "Starting…" : suggestion.label}
        </button>
      ))}
    </div>
  );
}

function MessageChips(props: {
  readonly messageId: MessageId;
  readonly provider?: AgentProviderKind | null;
  readonly mode?: RuntimeMode;
  readonly className?: string;
}) {
  const detail = AsyncResult.getOrElse(
    useAtomValue(messageDetailAtom(props.messageId)),
    () => null,
  );
  if (detail === null) return null;
  return <Chips {...props} detail={detail} />;
}

export function SuggestionChips(props: {
  readonly messageId: MessageId | null;
  readonly provider?: AgentProviderKind | null;
  readonly mode?: RuntimeMode;
  readonly className?: string;
}) {
  return props.messageId === null ? (
    <Chips {...props} messageId={null} detail={null} />
  ) : (
    <MessageChips {...props} messageId={props.messageId} />
  );
}
