import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  oauthProviderLabels,
  type Account,
  type AccountId,
  type OAuthProviderStatus,
} from "@kinglet/contracts";
import { Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Plus, RefreshCw, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { failureMessage } from "../../hooks/useOAuthSignIn.ts";
import {
  authLabel,
  clientSourceText,
  providerLabel,
  selectionAfterRemoval,
  syncStatusView,
} from "../../lib/accounts.ts";
import {
  accountsAtom,
  clearGoogleClientAtom,
  listLimitAtom,
  mailboxesAtom,
  messageListAtom,
  messageListKey,
  oauthProvidersAtom,
  removeAccountAtom,
  scopeKey,
  selectedMessageIdAtom,
  selectedScopeAtom,
  syncNowAtom,
} from "../../state/mail.ts";
import { AddAccountDialog } from "../mail/AddAccountDialog.tsx";
import { GoogleClientForm, GuideLink } from "../mail/OAuthSignIn.tsx";
import { Button } from "../ui/Button.tsx";
import { ConfirmDialog } from "../ui/ConfirmDialog.tsx";

function SectionHeading(props: {
  readonly title: string;
  readonly description: string;
  readonly action?: ReactNode;
}) {
  return (
    <div className="mb-3 flex items-end justify-between gap-4">
      <div>
        <h3 className="text-sm font-semibold">{props.title}</h3>
        <p className="text-sm text-muted">{props.description}</p>
      </div>
      {props.action}
    </div>
  );
}

export function AccountRow(props: {
  readonly account: Account;
  readonly onSyncNow: () => void;
  readonly onRemove: () => void;
}) {
  const { account } = props;
  const status = syncStatusView(account.syncStatus);
  const initial = (account.displayName.trim() || account.email).charAt(0).toUpperCase();
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3" aria-label={account.email}>
      <span
        aria-hidden
        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-semibold"
      >
        {initial}
      </span>
      <div className="min-w-0 flex-1 basis-48">
        <div className="truncate text-sm font-medium">{account.displayName || account.email}</div>
        <div className="truncate text-sm text-muted">{account.email}</div>
        <div className="mt-0.5 text-xs text-muted">
          {providerLabel(account)} · {authLabel(account)}
        </div>
        <div
          className={`mt-0.5 text-xs ${status.tone === "error" ? "text-danger" : "text-muted"}`}
          role={status.tone === "error" ? "alert" : undefined}
        >
          {status.text}
        </div>
      </div>
      <div className="flex shrink-0 gap-2">
        <Button
          aria-label={`Sync ${account.email} now`}
          disabled={account.syncStatus._tag === "syncing"}
          onClick={props.onSyncNow}
        >
          <RefreshCw
            className={`size-4 ${account.syncStatus._tag === "syncing" ? "animate-spin" : ""}`}
          />
          Sync now
        </Button>
        <Button aria-label={`Remove ${account.email}`} onClick={props.onRemove}>
          <Trash2 className="size-4 text-danger" />
          Remove
        </Button>
      </div>
    </li>
  );
}

export function AccountsList(props: {
  readonly accounts: ReadonlyArray<Account> | null;
  readonly onSyncNow: (account: Account) => void;
  readonly onRemove: (account: Account) => void;
}) {
  if (props.accounts === null) return <p className="text-sm text-muted">Loading…</p>;
  if (props.accounts.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted">
        No accounts yet.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-border rounded-lg border border-border bg-surface-raised">
      {props.accounts.map((account) => (
        <AccountRow
          key={account.id}
          account={account}
          onSyncNow={() => props.onSyncNow(account)}
          onRemove={() => props.onRemove(account)}
        />
      ))}
    </ul>
  );
}

export const removeDescription =
  "Kinglet forgets this account, its downloaded mail and its saved password or sign-in. Mail on the server is not touched.";

export const clearGoogleDescription =
  "Google sign-in stops working until you save a client again. Gmail accounts that sign in with Google cannot sync meanwhile.";

export function SignInClientRow(props: {
  readonly status: OAuthProviderStatus;
  readonly onChange?: () => void;
  readonly onClear?: () => void;
  readonly children?: ReactNode;
}) {
  const { status } = props;
  const editable = status.editable && status.source === "settings";
  return (
    <li className="flex flex-col gap-2 px-4 py-3" aria-label={oauthProviderLabels[status.provider]}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">{oauthProviderLabels[status.provider]}</span>
          <span
            className={`rounded-full px-2 py-0.5 text-xs ${
              status.configured ? "bg-success/15 text-success" : "bg-surface text-muted"
            }`}
          >
            {status.configured ? "Configured" : "Not configured"}
          </span>
        </div>
        {editable ? (
          <div className="flex gap-2">
            <Button onClick={props.onChange}>Change</Button>
            <Button onClick={props.onClear}>
              <Trash2 className="size-4 text-danger" />
              Clear
            </Button>
          </div>
        ) : null}
        {status.editable && status.source === "none" && props.onChange !== undefined ? (
          <Button onClick={props.onChange}>Set up</Button>
        ) : null}
      </div>
      {status.clientId === null ? null : (
        <code className="truncate font-mono text-xs" title={status.clientId}>
          {status.clientId}
        </code>
      )}
      <p className="text-xs text-muted">
        {clientSourceText(status)}
        {status.source === "none" ? (
          <>
            {" "}
            <GuideLink label="Setup guide" />
          </>
        ) : null}
      </p>
      {props.children}
    </li>
  );
}

function SignInClients(props: { readonly providers: ReadonlyArray<OAuthProviderStatus> }) {
  const [editing, setEditing] = useState(false);
  const [clearing, setClearing] = useState(false);
  const clear = useAtomSet(clearGoogleClientAtom, { mode: "promiseExit" });

  const confirmClear = async () => {
    const exit = await clear({ payload: undefined, reactivityKeys: ["oauthProviders"] });
    if (Exit.isSuccess(exit)) {
      setEditing(false);
      return null;
    }
    return failureMessage(exit, "Could not clear the Google client");
  };

  return (
    <>
      <ul className="divide-y divide-border rounded-lg border border-border bg-surface-raised">
        {props.providers.map((status) =>
          status.provider === "google" ? (
            <SignInClientRow
              key={status.provider}
              status={status}
              onChange={() => setEditing(true)}
              onClear={() => setClearing(true)}
            >
              {editing && status.editable ? (
                <GoogleClientForm
                  initialClientId={status.clientId ?? ""}
                  onSaved={() => setEditing(false)}
                  onCancel={() => setEditing(false)}
                />
              ) : null}
            </SignInClientRow>
          ) : (
            <SignInClientRow key={status.provider} status={status} />
          ),
        )}
      </ul>
      <ConfirmDialog
        open={clearing}
        onOpenChange={setClearing}
        title="Clear the Google client?"
        description={clearGoogleDescription}
        confirmLabel="Clear"
        onConfirm={confirmClear}
      />
    </>
  );
}

function useRemoveAccount() {
  const remove = useAtomSet(removeAccountAtom, { mode: "promiseExit" });
  const [scope, setScope] = useAtom(selectedScopeAtom);
  const [selectedId, setSelectedId] = useAtom(selectedMessageIdAtom);
  const mailboxes = AsyncResult.getOrElse(useAtomValue(mailboxesAtom), () => []);
  const limit = useAtomValue(listLimitAtom(scopeKey(scope)));
  const list = AsyncResult.getOrElse(
    useAtomValue(messageListAtom(messageListKey(scope, limit))),
    () => null,
  );

  return async (accountId: AccountId) => {
    const exit = await remove({
      payload: { accountId },
      reactivityKeys: ["accounts", "mailboxes", "messages:allInboxes", "messages:snoozed"],
    });
    if (Exit.isFailure(exit)) return failureMessage(exit, "Could not remove the account");
    const next = selectionAfterRemoval({
      accountId,
      scope,
      mailboxes,
      selectedMessage: list?.messages.find((message) => message.id === selectedId),
    });
    if (next.scope !== scope) setScope(next.scope);
    if (next.clearMessage) setSelectedId(null);
    return null;
  };
}

export function AccountsSection() {
  const accounts = AsyncResult.getOrElse(useAtomValue(accountsAtom), () => null);
  const providers = AsyncResult.getOrElse(useAtomValue(oauthProvidersAtom), () => []);
  const syncNow = useAtomSet(syncNowAtom);
  const removeAccount = useRemoveAccount();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Account | null>(null);

  return (
    <div className="flex flex-col gap-8">
      <section>
        <SectionHeading
          title="Mail accounts"
          description="Accounts Kinglet syncs. Removing one only affects this computer."
          action={
            <Button variant="primary" onClick={() => setAdding(true)}>
              <Plus className="size-4" />
              Add account
            </Button>
          }
        />
        <AccountsList
          accounts={accounts}
          onSyncNow={(account) => syncNow({ payload: { accountId: account.id } })}
          onRemove={setRemoving}
        />
      </section>
      <section>
        <SectionHeading
          title="Sign-in clients"
          description="OAuth clients used to sign in with Google and Microsoft."
        />
        <SignInClients providers={providers} />
      </section>
      <AddAccountDialog open={adding} onOpenChange={setAdding} />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title={removing === null ? "Remove account?" : `Remove ${removing.email}?`}
        description={removeDescription}
        confirmLabel="Remove"
        onConfirm={() => (removing === null ? Promise.resolve(null) : removeAccount(removing.id))}
      />
    </div>
  );
}
