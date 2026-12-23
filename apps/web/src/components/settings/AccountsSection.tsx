import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  ACCOUNT_SIGNATURE_MAX,
  oauthProviderLabels,
  type Account,
  type AccountColor,
  type AccountId,
  type OAuthProviderStatus,
} from "@kinglet/contracts";
import { Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Plus, RefreshCw, Signature, Trash2 } from "lucide-react";
import { usePendingEdit, usePendingEdits } from "./PendingEdits.tsx";
import { useState, type ReactNode } from "react";
import { useManagedOn } from "../../hooks/useDevice.ts";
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
  noticeAtom,
  oauthProvidersAtom,
  removeAccountAtom,
  scopeKey,
  selectedMessageIdAtom,
  selectedScopeAtom,
  setColorAtom,
  setSignatureAtom,
  showPendingAtom,
  syncNowAtom,
} from "../../state/mail.ts";
import { GoogleClientForm, GuideLink } from "../mail/OAuthSignIn.tsx";
import { ProviderIcon } from "../mail/ProviderIcon.tsx";
import { LazyAddAccountDialog } from "../shell/LazyParts.tsx";
import { Button } from "../ui/Button.tsx";
import { ConfirmDialog } from "../ui/ConfirmDialog.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { AccountColorPicker } from "./AccountColorPicker.tsx";
import { ManagedNote } from "./ManagedNote.tsx";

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
  readonly onRemove?: (() => void) | undefined;
  readonly onSignature?: (() => void) | undefined;
  readonly onColor?: ((color: AccountColor | null) => void) | undefined;
}) {
  const { account } = props;
  const signed = account.signature.trim() !== "";
  const status = syncStatusView(account.syncStatus);
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3" aria-label={account.email}>
      <ProviderIcon preset={account.preset} />
      <div className="min-w-0 flex-1 basis-48">
        <div className="truncate text-sm font-medium">{account.displayName || account.email}</div>
        <div className="truncate text-sm text-muted">{account.email}</div>
        <div className="mt-0.5 text-xs text-muted">
          {providerLabel(account)} · {authLabel(account)} ·{" "}
          {signed ? "Signature set" : "No signature"}
        </div>
        <div
          className={`mt-0.5 text-xs ${status.tone === "error" ? "text-danger" : "text-muted"}`}
          role={status.tone === "error" ? "alert" : undefined}
        >
          {status.text}
        </div>
      </div>
      <div className="flex shrink-0 gap-2">
        {props.onSignature === undefined ? null : (
          <Button
            aria-label={`${signed ? "Edit" : "Add"} signature of ${account.email}`}
            onClick={props.onSignature}
          >
            <Signature className="size-4" />
            {signed ? "Signature" : "Add signature"}
          </Button>
        )}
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
        {props.onRemove === undefined ? null : (
          <Button aria-label={`Remove ${account.email}`} onClick={props.onRemove}>
            <Trash2 className="size-4 text-danger" />
            Remove
          </Button>
        )}
      </div>
      {props.onColor === undefined ? null : (
        <AccountColorPicker account={account} onSelect={props.onColor} />
      )}
    </li>
  );
}

export function AccountsList(props: {
  readonly accounts: ReadonlyArray<Account> | null;
  readonly onSyncNow: (account: Account) => void;
  readonly onRemove?: ((account: Account) => void) | undefined;
  readonly onSignature?: ((account: Account) => void) | undefined;
  readonly onColor?: ((account: Account, color: AccountColor | null) => void) | undefined;
}) {
  const { onRemove, onSignature, onColor } = props;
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
          onRemove={onRemove === undefined ? undefined : () => onRemove(account)}
          onSignature={onSignature === undefined ? undefined : () => onSignature(account)}
          onColor={onColor === undefined ? undefined : (color) => onColor(account, color)}
        />
      ))}
    </ul>
  );
}

export function SignatureDialog(props: {
  readonly account: Pick<Account, "email" | "signature"> | null;
  readonly onClose: () => void;
  readonly onSave: (signature: string) => Promise<string | null>;
}) {
  const { requestClose, wrap } = usePendingEdits();
  const cancel = () => requestClose(props.onClose);
  return wrap(
    <Dialog
      open={props.account !== null}
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
      title={props.account === null ? "Signature" : `Signature of ${props.account.email}`}
      description="Added to mail you write from this account: at the end of a new message and above the quoted text of a reply. Markdown works, like in the message itself."
      width="max-w-xl"
    >
      {props.account === null ? null : (
        <SignatureForm
          key={props.account.email}
          saved={props.account.signature}
          onCancel={cancel}
          onClose={props.onClose}
          onSave={props.onSave}
        />
      )}
    </Dialog>,
  );
}

function SignatureForm(props: {
  readonly onCancel: () => void;
  readonly saved: string;
  readonly onClose: () => void;
  readonly onSave: (signature: string) => Promise<string | null>;
}) {
  const [text, setText] = useState(props.saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (closeOnSuccess = true) => {
    setBusy(true);
    setError(null);
    const failure = await props.onSave(text);
    setBusy(false);
    if (failure !== null) setError(failure);
    else if (closeOnSuccess) props.onClose();
    return failure;
  };
  usePendingEdit("Signature", text !== props.saved, busy, () => save(false));

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void save();
      }}
    >
      <textarea
        aria-label="Signature"
        className="min-h-32 rounded-md border border-border bg-surface px-2.5 py-2 text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
        rows={5}
        maxLength={ACCOUNT_SIGNATURE_MAX}
        value={text}
        placeholder={"Jane Doe\nExample BV · +32 2 555 01 23"}
        disabled={busy}
        autoFocus
        onChange={(event) => setText(event.target.value)}
      />
      {error === null ? null : (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex items-center gap-2">
        <span className="mr-auto text-xs text-muted">
          {text.length} / {ACCOUNT_SIGNATURE_MAX}
        </span>
        <Button variant="ghost" disabled={busy} onClick={props.onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={busy || text.trim() === props.saved}>
          {busy ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
}

export const removeDescription =
  "Kinglet forgets this account, its downloaded mail and its saved password or sign-in. Mail on the server is not touched.";

export const clearGoogleDescription =
  "Kinglet forgets this client. Gmail accounts that signed in with it cannot sync until you save it again or sign in again with another client.";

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
        {status.editable && status.source === "builtin" && props.onChange !== undefined ? (
          <Button onClick={props.onChange}>Use your own</Button>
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
                  initialClientId={status.source === "settings" ? (status.clientId ?? "") : ""}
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
  const showPending = useAtomValue(showPendingAtom(scopeKey(scope)));
  const list = AsyncResult.getOrElse(
    useAtomValue(messageListAtom(messageListKey(scope, limit, showPending ? "show" : "hide"))),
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

export function DeviceAccounts(props: {
  readonly managedOn: string;
  readonly accounts: ReadonlyArray<Account> | null;
  readonly onSyncNow: (account: Account) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <ManagedNote text={props.managedOn} />
      <AccountsList accounts={props.accounts} onSyncNow={props.onSyncNow} />
    </div>
  );
}

function DeviceAccountsSection(props: { readonly managedOn: string }) {
  const accounts = AsyncResult.getOrElse(useAtomValue(accountsAtom), () => null);
  const syncNow = useAtomSet(syncNowAtom);
  return (
    <DeviceAccounts
      managedOn={props.managedOn}
      accounts={accounts}
      onSyncNow={(account) => syncNow({ payload: { accountId: account.id } })}
    />
  );
}

export function AccountsSection() {
  const managedOn = useManagedOn();
  return managedOn === null ? (
    <HostAccountsSection />
  ) : (
    <DeviceAccountsSection managedOn={managedOn} />
  );
}

function HostAccountsSection() {
  const accounts = AsyncResult.getOrElse(useAtomValue(accountsAtom), () => null);
  const providers = AsyncResult.getOrElse(useAtomValue(oauthProvidersAtom), () => []);
  const syncNow = useAtomSet(syncNowAtom);
  const removeAccount = useRemoveAccount();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Account | null>(null);
  const [signing, setSigning] = useState<AccountId | null>(null);
  const setSignature = useAtomSet(setSignatureAtom, { mode: "promiseExit" });
  const setColor = useAtomSet(setColorAtom, { mode: "promiseExit" });
  const setNotice = useAtomSet(noticeAtom);
  const changeColor = async (account: Account, color: AccountColor | null) => {
    const exit = await setColor({
      payload: { accountId: account.id, color },
      reactivityKeys: ["accounts"],
    });
    if (Exit.isFailure(exit)) {
      setNotice({ id: Date.now(), text: failureMessage(exit, "Could not save the color") });
    }
  };
  const signingAccount = accounts?.find((account) => account.id === signing) ?? null;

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
          onSignature={(account) => setSigning(account.id)}
          onColor={(account, color) => void changeColor(account, color)}
        />
      </section>
      <section>
        <SectionHeading
          title="Sign-in clients"
          description="OAuth clients used to sign in with Google and Microsoft."
        />
        <SignInClients providers={providers} />
      </section>
      <LazyAddAccountDialog open={adding} onOpenChange={setAdding} />
      <SignatureDialog
        account={signingAccount}
        onClose={() => setSigning(null)}
        onSave={async (signature) => {
          if (signing === null) return null;
          const exit = await setSignature({
            payload: { accountId: signing, signature },
            reactivityKeys: ["accounts"],
          });
          return Exit.isSuccess(exit) ? null : failureMessage(exit, "Could not save the signature");
        }}
      />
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
