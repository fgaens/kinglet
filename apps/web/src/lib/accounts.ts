import {
  findPreset,
  oauthProviderLabels,
  type Account,
  type AccountDiscovery,
  type AccountId,
  type Mailbox,
  type MessageListScope,
  type MessageSummary,
  type OAuthProviderStatus,
  type ProviderPreset,
  type SyncStatus,
} from "@kinglet/contracts";
import { formatFullDate } from "./format.ts";

export const providerLabel = (account: Account) => findPreset(account.preset).label;

export const presetSignInHint = (preset: ProviderPreset) => {
  if (preset.oauth !== null) return `Sign in with ${oauthProviderLabels[preset.oauth]}`;
  return preset.id === "custom" ? "Any IMAP and SMTP server" : preset.passwordLabel;
};

export const discoveryNotice = (found: AccountDiscovery | null, email: string) => {
  const domain = email.split("@")[1]?.toLowerCase() ?? "";
  if (found === null || found.source === "none") {
    return `No settings found for ${domain}. Enter your mail server's details.`;
  }
  if (found.preset === "custom") {
    return `Found the server settings for ${domain}. Check them before you continue.`;
  }
  return found.source === "domain" ? null : `${domain} uses ${findPreset(found.preset).label}.`;
};

export const authLabel = (account: Account) =>
  account.auth._tag === "oauth"
    ? `${oauthProviderLabels[account.auth.provider]} sign-in`
    : "Password";

export type SyncStatusView = { readonly text: string; readonly tone: "muted" | "error" };

export const syncStatusView = (status: SyncStatus): SyncStatusView => {
  switch (status._tag) {
    case "syncing":
      return { text: "Syncing…", tone: "muted" };
    case "idle":
      return {
        text:
          status.lastSyncedAt === null
            ? "Not synced yet"
            : `Last synced ${formatFullDate(status.lastSyncedAt)}`,
        tone: "muted",
      };
    case "error":
      return { text: status.message, tone: "error" };
  }
};

const envVariables: Record<OAuthProviderStatus["provider"], string> = {
  google: "KINGLET_GOOGLE_CLIENT_ID and KINGLET_GOOGLE_CLIENT_SECRET",
  microsoft: "KINGLET_MICROSOFT_CLIENT_ID",
};

export const clientSourceText = (status: OAuthProviderStatus) => {
  switch (status.source) {
    case "env":
      return `Set by ${envVariables[status.provider]}. Change them in the server's environment.`;
    case "builtin":
      return "Built into Kinglet.";
    case "settings":
      return "Saved in Kinglet.";
    case "none":
      return status.missing ?? "Not configured.";
  }
};

export const selectionAfterRemoval = (input: {
  readonly accountId: AccountId;
  readonly scope: MessageListScope;
  readonly mailboxes: ReadonlyArray<Mailbox>;
  readonly selectedMessage: MessageSummary | undefined;
}) => {
  const mailboxId =
    input.scope._tag === "mailbox" || input.scope._tag === "search" ? input.scope.mailboxId : null;
  const scopeRemoved =
    (input.scope._tag === "search" && input.scope.accountId === input.accountId) ||
    (mailboxId !== null &&
      input.mailboxes.some(
        (mailbox) => mailbox.id === mailboxId && mailbox.accountId === input.accountId,
      ));
  const scope: MessageListScope = scopeRemoved ? { _tag: "allInboxes" } : input.scope;
  return {
    scope,
    clearMessage: scopeRemoved || input.selectedMessage?.accountId === input.accountId,
  };
};
