import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { formatAddressInput, signatureBlock, type FollowUp } from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useChangesBlocked } from "../../hooks/useConnection.ts";
import { displayName, formatListDate } from "../../lib/format.ts";
import {
  accountsAtom,
  composeAtom,
  dismissFollowUpAtom,
  followUpsAtom,
  noticeAtom,
} from "../../state/mail.ts";
import { FoldersButton } from "../shell/CompactNav.tsx";
import { Button } from "../ui/Button.tsx";

const replySubject = (subject: string) => (/^re:/i.test(subject) ? subject : `Re: ${subject}`);

function FollowUpRow(props: {
  readonly followUp: FollowUp;
  readonly onFollowUp: () => void;
  readonly onDismiss: () => void;
}) {
  const { followUp } = props;
  const blocked = useChangesBlocked();
  return (
    <li className="flex flex-col gap-1 border-b border-border px-4 py-2.5">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">
          {followUp.subject || "(no subject)"}
        </span>
        {followUp.due ? (
          <span className="shrink-0 rounded bg-warning/15 px-1.5 py-px text-[11px] font-medium text-warning">
            Due
          </span>
        ) : (
          <span className="shrink-0 text-xs text-muted">
            Reminds {formatListDate(followUp.remindAt)}
          </span>
        )}
      </div>
      <span className="truncate text-xs text-muted">
        To {followUp.to.map((address) => displayName(address)).join(", ")} · sent{" "}
        {formatListDate(followUp.sentAt)}
      </span>
      <div className="flex gap-1">
        <Button variant="ghost" className="h-7 px-2 text-xs" onClick={props.onFollowUp}>
          Follow up
        </Button>
        <Button
          variant="ghost"
          className="h-7 px-2 text-xs"
          disabled={blocked}
          onClick={props.onDismiss}
        >
          Dismiss
        </Button>
      </div>
    </li>
  );
}

export function FollowUpList(props: { readonly onShowFolders: () => void }) {
  const result = useAtomValue(followUpsAtom);
  const dismiss = useAtomSet(dismissFollowUpAtom, { mode: "promiseExit" });
  const setCompose = useAtomSet(composeAtom);
  const accounts = AsyncResult.getOrElse(useAtomValue(accountsAtom), () => []);
  const setNotice = useAtomSet(noticeAtom);
  const list = AsyncResult.getOrElse(result, () => null);
  const ordered = list === null ? [] : list.toSorted((a, b) => Number(b.due) - Number(a.due));

  const onDismiss = async (followUp: FollowUp) => {
    const exit = await dismiss({ payload: { id: followUp.id }, reactivityKeys: ["followUps"] });
    if (Exit.isFailure(exit)) {
      const error = Cause.findErrorOption(exit.cause);
      setNotice({
        id: Date.now(),
        text: error._tag === "Some" ? error.value.message : "Could not dismiss",
      });
    }
  };

  const onFollowUp = (followUp: FollowUp) =>
    setCompose({
      accountId: followUp.accountId,
      to: formatAddressInput(followUp.to),
      cc: "",
      bcc: "",
      subject: replySubject(followUp.subject),
      text: signatureBlock(
        accounts.find((account) => account.id === followUp.accountId)?.signature ?? "",
      ),
      replyToMessageId: null,
    });

  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
        <FoldersButton onClick={props.onShowFolders} />
        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">Waiting for reply</h1>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {list === null ? (
          <p className="p-6 text-center text-sm text-muted">
            {AsyncResult.isFailure(result) ? "Could not load follow-ups." : "Loading…"}
          </p>
        ) : ordered.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted">
            Nothing to chase. Pick "Remind me if no reply" when you send a message.
          </p>
        ) : (
          <ul>
            {ordered.map((followUp) => (
              <FollowUpRow
                key={followUp.id}
                followUp={followUp}
                onFollowUp={() => onFollowUp(followUp)}
                onDismiss={() => onDismiss(followUp)}
              />
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
