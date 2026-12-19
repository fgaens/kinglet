import { useAtomValue } from "@effect/atom-react";
import {
  DRAFT_UNCERTAIN_MESSAGE,
  parseAddressList,
  type AccountColor,
  type DraftSummary,
} from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { useChangesBlocked } from "../../hooks/useConnection.ts";
import { useDraftStore, useOpenDraft } from "../../hooks/useDrafts.ts";
import { useCompact } from "../../hooks/useLayout.ts";
import { accountColorClass, visibleAccountColors } from "../../lib/accountColors.ts";
import { displayName, formatListDate } from "../../lib/format.ts";
import { accountsAtom, draftsAtom } from "../../state/mail.ts";
import { FoldersButton } from "../shell/CompactNav.tsx";
import { Button } from "../ui/Button.tsx";
import { ConfirmDialog } from "../ui/ConfirmDialog.tsx";

export const recipientsText = (to: string) => {
  const parsed = parseAddressList(to);
  const names = [
    ...parsed.addresses.map((address) => displayName(address)),
    ...parsed.invalid.map((part) => part.trim()),
  ].filter((name) => name !== "");
  return names.length === 0 ? "No recipients" : names.join(", ");
};

export const savedOnText = (
  draft: Pick<DraftSummary, "updatedOn" | "updatedAt">,
  now = new Date(),
) => `${draft.updatedOn} · ${formatListDate(draft.updatedAt, now)}`;

const badge = "shrink-0 rounded px-1.5 py-px text-[11px] font-medium";

function DraftRow(props: {
  readonly draft: DraftSummary;
  readonly color: AccountColor | null;
  readonly showDelete: boolean;
  readonly onOpen: () => void;
  readonly onDelete: () => void;
}) {
  const { draft } = props;
  const blocked = useChangesBlocked();
  return (
    <li className="flex items-stretch border-b border-border">
      <button
        type="button"
        data-draft={draft.id}
        onClick={props.onOpen}
        className="flex min-w-0 flex-1 gap-2 px-4 py-2.5 text-left hover:bg-surface-raised"
      >
        {props.color === null ? null : (
          <span className={`w-1 shrink-0 rounded-full ${accountColorClass[props.color]}`} />
        )}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-sm font-medium">
              {recipientsText(draft.to)}
            </span>
            <span className="shrink-0 text-xs text-muted">{savedOnText(draft)}</span>
          </span>
          <span className="flex items-center gap-1.5">
            {draft.mode === "new" ? null : (
              <span className={`${badge} bg-surface-raised text-muted`}>
                {draft.mode === "reply" ? "Reply" : "Forward"}
              </span>
            )}
            {draft.copy === null ? null : (
              <span className={`${badge} bg-accent-soft text-foreground`}>
                Copy from {draft.updatedOn}
              </span>
            )}
            {draft.sendUncertain ? (
              <span
                title={DRAFT_UNCERTAIN_MESSAGE}
                className={`${badge} bg-warning/15 text-warning`}
              >
                Sending stopped
              </span>
            ) : null}
            <span className="min-w-0 flex-1 truncate text-sm">
              {draft.subject.trim() === "" ? "(no subject)" : draft.subject}
            </span>
          </span>
          {draft.preview === "" ? null : (
            <span className="truncate text-xs text-muted">{draft.preview}</span>
          )}
        </span>
      </button>
      {props.showDelete ? (
        <div className="flex shrink-0 items-center pr-3">
          <Button
            variant="ghost"
            className="h-7 px-2 text-xs"
            disabled={blocked}
            onClick={props.onDelete}
          >
            Delete
          </Button>
        </div>
      ) : null}
    </li>
  );
}

export function DraftList(props: { readonly onShowFolders: () => void }) {
  const result = useAtomValue(draftsAtom);
  const accounts = AsyncResult.getOrElse(useAtomValue(accountsAtom), () => []);
  const colors = visibleAccountColors(accounts);
  const compact = useCompact();
  const drafts = useOpenDraft();
  const store = useDraftStore();
  const [deleting, setDeleting] = useState<DraftSummary | null>(null);
  const list = AsyncResult.getOrElse(result, () => null);

  const remove = async () => {
    if (deleting === null) return null;
    const exit = await store.discard(deleting.id);
    if (Exit.isSuccess(exit)) return null;
    const failure = Cause.findErrorOption(exit.cause);
    return failure._tag === "Some" && failure.value instanceof Error
      ? failure.value.message
      : "Could not delete the draft. Check your connection and try again.";
  };

  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
        <FoldersButton onClick={props.onShowFolders} />
        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">Drafts</h1>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {list === null ? (
          <p className="p-6 text-center text-sm text-muted">
            {AsyncResult.isFailure(result) ? "Could not load drafts." : "Loading…"}
          </p>
        ) : list.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted">
            No drafts. What you write is kept here until you send it.
          </p>
        ) : (
          <ul>
            {list.map((draft) => (
              <DraftRow
                key={draft.id}
                draft={draft}
                color={colors.get(draft.accountId) ?? null}
                showDelete={!compact}
                onOpen={() => void drafts.open(draft.id)}
                onDelete={() => setDeleting(draft)}
              />
            ))}
          </ul>
        )}
      </div>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title="Delete this draft?"
        description="It is removed from Drafts on every device."
        confirmLabel="Delete draft"
        onConfirm={remove}
      />
    </>
  );
}
