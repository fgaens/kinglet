import {
  providerPresets,
  type Account,
  type AccountId,
  type IsoDateTime,
  type Mailbox,
  type MailboxId,
  type MessageId,
  type MessageSummary,
  type OAuthProviderStatus,
} from "@kinglet/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EmailStart, ProviderPicker } from "../src/components/mail/AddAccountDialog.tsx";
import { SignInButton } from "../src/components/mail/OAuthSignIn.tsx";
import {
  AccountsList,
  SignatureDialog,
  SignInClientRow,
} from "../src/components/settings/AccountsSection.tsx";
import { ConfirmDialog } from "../src/components/ui/ConfirmDialog.tsx";
import { PasswordInput } from "../src/components/ui/Field.tsx";
import {
  authLabel,
  clientSourceText,
  discoveryNotice,
  presetSignInHint,
  providerLabel,
  selectionAfterRemoval,
  syncStatusView,
} from "../src/lib/accounts.ts";
import { formatFullDate } from "../src/lib/format.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const endpoint = { host: "mail.example.com", port: 993, security: "tls" as const };

const account = (overrides: Partial<Account>): Account => ({
  id: "acc-1" as AccountId,
  provider: "imap",
  preset: "icloud",
  email: "jane@example.com",
  displayName: "Jane Doe",
  signature: "",
  color: null,
  config: { imap: endpoint, smtp: endpoint, username: "jane@example.com" },
  auth: { _tag: "password" },
  syncStatus: { _tag: "idle", lastSyncedAt: null },
  createdAt: "2026-12-01T09:00:00.000Z" as IsoDateTime,
  ...overrides,
});

const icloud = account({
  syncStatus: { _tag: "idle", lastSyncedAt: "2026-12-13T09:30:00.000Z" as IsoDateTime },
});
const gmail = account({
  id: "acc-2" as AccountId,
  preset: "gmail",
  email: "jane.doe@example.com",
  auth: { _tag: "oauth", provider: "google" },
  syncStatus: {
    _tag: "error",
    message: "Login failed",
    at: "2026-12-13T09:00:00.000Z" as IsoDateTime,
  },
});

const status = (overrides: Partial<OAuthProviderStatus>): OAuthProviderStatus => ({
  provider: "google",
  configured: false,
  source: "none",
  clientId: null,
  editable: true,
  missing: "Google sign-in needs your own Google Cloud OAuth client (Desktop app).",
  ...overrides,
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const render = (element: ReactNode) => act(() => root.render(element));

const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (element) => element.getAttribute("aria-label") === label || element.textContent === label,
  );

describe("account labels", () => {
  it("names the provider and how the account signs in", () => {
    expect(`${providerLabel(icloud)} · ${authLabel(icloud)}`).toBe("iCloud Mail · Password");
    expect(`${providerLabel(gmail)} · ${authLabel(gmail)}`).toBe("Gmail · Google sign-in");
    expect(authLabel(account({ auth: { _tag: "oauth", provider: "microsoft" } }))).toBe(
      "Microsoft sign-in",
    );
  });

  it("describes the sync status", () => {
    expect(syncStatusView({ _tag: "idle", lastSyncedAt: null })).toEqual({
      text: "Not synced yet",
      tone: "muted",
    });
    expect(syncStatusView(icloud.syncStatus).text).toBe(
      `Last synced ${formatFullDate("2026-12-13T09:30:00.000Z")}`,
    );
    expect(syncStatusView({ _tag: "syncing" }).text).toBe("Syncing…");
    expect(syncStatusView(gmail.syncStatus)).toEqual({ text: "Login failed", tone: "error" });
  });

  it("explains where a sign-in client comes from", () => {
    expect(clientSourceText(status({ source: "env", configured: true }))).toBe(
      "Set by KINGLET_GOOGLE_CLIENT_ID and KINGLET_GOOGLE_CLIENT_SECRET. Change them in the server's environment.",
    );
    expect(clientSourceText(status({ provider: "microsoft", source: "env" }))).toContain(
      "KINGLET_MICROSOFT_CLIENT_ID",
    );
    expect(clientSourceText(status({ provider: "microsoft", source: "builtin" }))).toBe(
      "Built into Kinglet.",
    );
    expect(clientSourceText(status({ source: "settings" }))).toBe("Saved in Kinglet.");
    expect(clientSourceText(status({}))).toContain("Google Cloud OAuth client");
  });
});

describe("ProviderPicker", () => {
  it("says how each provider signs in", () => {
    expect(providerPresets.map((preset) => [preset.id, presetSignInHint(preset)])).toEqual([
      ["icloud", "App-specific password"],
      ["gmail", "Sign in with Google"],
      ["outlook", "Sign in with Microsoft"],
      ["yahoo", "App password"],
      ["fastmail", "App password"],
      ["custom", "Any IMAP and SMTP server"],
    ]);
  });

  it("lists every provider with its icon and sign-in method", () => {
    render(<ProviderPicker onPick={vi.fn()} />);
    const rows = [...container.querySelectorAll("li")];
    expect(rows.map((row) => row.textContent)).toEqual([
      "iCloud MailApp-specific password",
      "GmailSign in with Google",
      "Outlook / Microsoft 365Sign in with Microsoft",
      "Yahoo MailApp password",
      "FastmailApp password",
      "Other IMAPAny IMAP and SMTP server",
    ]);
    expect(
      rows.map((row) =>
        row.querySelector("[data-provider-icon]")?.getAttribute("data-provider-icon"),
      ),
    ).toEqual(providerPresets.map((preset) => preset.id));
    expect(rows.every((row) => row.querySelector("svg") !== null)).toBe(true);
  });

  it("picks the clicked provider", () => {
    const onPick = vi.fn();
    render(<ProviderPicker onPick={onPick} />);
    act(() =>
      [...container.querySelectorAll("button")]
        .find((element) => element.textContent?.startsWith("Fastmail"))
        ?.click(),
    );
    expect(onPick).toHaveBeenCalledWith("fastmail");
  });
});

describe("EmailStart", () => {
  const setEmail = (value: string) =>
    act(() => {
      const input = container.querySelector("input");
      if (input === null) throw new Error("no email field");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

  it("hands over the trimmed address", () => {
    const onSubmit = vi.fn();
    render(<EmailStart initial="" busy={false} onSubmit={onSubmit} />);
    setEmail(" jane@example.org ");
    act(() =>
      container
        .querySelector("form")
        ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    expect(onSubmit).toHaveBeenCalledWith("jane@example.org");
  });

  it("keeps the address when coming back and waits during a lookup", () => {
    render(<EmailStart initial="jane@example.org" busy onSubmit={vi.fn()} />);
    expect(container.querySelector("input")?.value).toBe("jane@example.org");
    expect(button("Looking up…")?.disabled).toBe(true);
  });
});

describe("discoveryNotice", () => {
  const found = { imap: null, smtp: null, username: "" };

  it("stays quiet for a well-known address", () => {
    expect(
      discoveryNotice({ ...found, preset: "icloud", source: "domain" }, "jane@icloud.com"),
    ).toBeNull();
  });

  it("names the provider behind a custom domain", () => {
    expect(discoveryNotice({ ...found, preset: "gmail", source: "mx" }, "jane@Example.org")).toBe(
      "example.org uses Gmail.",
    );
  });

  it("asks to check found settings and to enter missing ones", () => {
    expect(
      discoveryNotice(
        {
          preset: "custom",
          source: "autoconfig",
          imap: endpoint,
          smtp: endpoint,
          username: "",
        },
        "jane@example.org",
      ),
    ).toBe("Found the server settings for example.org. Check them before you continue.");
    const missing = "No settings found for example.org. Enter your mail server's details.";
    expect(
      discoveryNotice({ ...found, preset: "custom", source: "none" }, "jane@example.org"),
    ).toBe(missing);
    expect(discoveryNotice(null, "jane@example.org")).toBe(missing);
  });
});

describe("SignInButton", () => {
  it("shows the provider logo next to its name", () => {
    const onClick = vi.fn();
    render(<SignInButton provider="google" onClick={onClick} />);
    const google = button("Sign in with Google");
    expect(google?.querySelector("svg")).not.toBeNull();
    act(() => google?.click());
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("is unavailable without a client", () => {
    render(<SignInButton provider="microsoft" disabled onClick={vi.fn()} />);
    expect(button("Sign in with Microsoft")?.disabled).toBe(true);
  });
});

describe("PasswordInput", () => {
  it("reveals and hides the password", () => {
    render(<PasswordInput defaultValue="abcd efgh ijkl mnop" />);
    const input = container.querySelector("input");
    expect(input?.type).toBe("password");
    act(() => button("Show password")?.click());
    expect(input?.type).toBe("text");
    act(() => button("Hide password")?.click());
    expect(input?.type).toBe("password");
  });
});

describe("selectionAfterRemoval", () => {
  const mailbox = (id: string, accountId: string): Mailbox => ({
    id: id as MailboxId,
    accountId: accountId as AccountId,
    path: "INBOX",
    name: "Inbox",
    role: "inbox",
    unread: 0,
    total: 0,
  });
  const mailboxes = [mailbox("box-1", "acc-1"), mailbox("box-2", "acc-2")];
  const message = (accountId: string) =>
    ({ id: "msg-1" as MessageId, accountId: accountId as AccountId }) as MessageSummary;

  it("switches to all inboxes when the open folder belongs to the account", () => {
    expect(
      selectionAfterRemoval({
        accountId: "acc-1" as AccountId,
        scope: { _tag: "mailbox", mailboxId: "box-1" as MailboxId },
        mailboxes,
        selectedMessage: undefined,
      }),
    ).toEqual({ scope: { _tag: "allInboxes" }, clearMessage: true });
  });

  it("clears a selected message of the account in another view", () => {
    const scope = { _tag: "allInboxes" } as const;
    const result = selectionAfterRemoval({
      accountId: "acc-1" as AccountId,
      scope,
      mailboxes,
      selectedMessage: message("acc-1"),
    });
    expect(result.scope).toBe(scope);
    expect(result.clearMessage).toBe(true);
  });

  it("keeps a selection from another account", () => {
    const scope = { _tag: "mailbox", mailboxId: "box-2" as MailboxId } as const;
    expect(
      selectionAfterRemoval({
        accountId: "acc-1" as AccountId,
        scope,
        mailboxes,
        selectedMessage: message("acc-2"),
      }),
    ).toEqual({ scope, clearMessage: false });
  });
});

describe("AccountsList", () => {
  it("lists accounts with provider, sign-in and sync status", () => {
    render(<AccountsList accounts={[icloud, gmail]} onSyncNow={vi.fn()} onRemove={vi.fn()} />);
    const rows = [...container.querySelectorAll("li")];
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([
      "jane@example.com",
      "jane.doe@example.com",
    ]);
    expect(rows[0]?.textContent).toContain("Jane Doe");
    expect(rows[0]?.textContent).toContain("iCloud Mail · Password");
    expect(
      rows.map((row) =>
        row.querySelector("[data-provider-icon]")?.getAttribute("data-provider-icon"),
      ),
    ).toEqual(["icloud", "gmail"]);
    expect(rows[0]?.textContent).toContain("Last synced");
    expect(rows[1]?.textContent).toContain("Gmail · Google sign-in");
    expect(rows[1]?.querySelector('[role="alert"]')?.textContent).toBe("Login failed");
  });

  it("syncs and removes the chosen account", () => {
    const onSyncNow = vi.fn();
    const onRemove = vi.fn();
    render(<AccountsList accounts={[icloud, gmail]} onSyncNow={onSyncNow} onRemove={onRemove} />);
    act(() => button("Sync jane.doe@example.com now")?.click());
    act(() => button("Remove jane@example.com")?.click());
    expect(onSyncNow).toHaveBeenCalledWith(gmail);
    expect(onRemove).toHaveBeenCalledWith(icloud);
  });

  it("says whether a signature is set and opens the editor for that account", () => {
    const onSignature = vi.fn();
    const signed = account({ id: "acc-3" as AccountId, email: "j@example.org", signature: "Jane" });
    render(
      <AccountsList
        accounts={[icloud, signed]}
        onSyncNow={vi.fn()}
        onRemove={vi.fn()}
        onSignature={onSignature}
      />,
    );
    const rows = [...container.querySelectorAll("li")];
    expect(rows[0]?.textContent).toContain("No signature");
    expect(rows[1]?.textContent).toContain("Signature set");
    expect(button("Add signature of jane@example.com")?.textContent).toBe("Add signature");
    act(() => button("Edit signature of j@example.org")?.click());
    expect(onSignature).toHaveBeenCalledWith(signed);
  });

  it("disables sync while syncing", () => {
    render(
      <AccountsList
        accounts={[account({ syncStatus: { _tag: "syncing" } })]}
        onSyncNow={vi.fn()}
        onRemove={vi.fn()}
      />,
    );
    expect(button("Sync jane@example.com now")?.disabled).toBe(true);
  });

  it("shows an empty state", () => {
    render(<AccountsList accounts={[]} onSyncNow={vi.fn()} onRemove={vi.fn()} />);
    expect(container.textContent).toBe("No accounts yet.");
  });
});

describe("ConfirmDialog", () => {
  const dialog = (onConfirm: () => Promise<string | null>, onOpenChange = vi.fn()) => (
    <ConfirmDialog
      open
      onOpenChange={onOpenChange}
      title="Remove jane@example.com?"
      description="Mail on the server is not touched."
      confirmLabel="Remove"
      onConfirm={onConfirm}
    />
  );

  it("does nothing on cancel", () => {
    const onConfirm = vi.fn(() => Promise.resolve(null));
    const onOpenChange = vi.fn();
    render(dialog(onConfirm, onOpenChange));
    act(() => button("Cancel")?.click());
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("closes after a successful confirm", async () => {
    const onConfirm = vi.fn(() => Promise.resolve(null));
    const onOpenChange = vi.fn();
    render(dialog(onConfirm, onOpenChange));
    await act(async () => button("Remove")?.click());
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("stays open and shows the error when confirm fails", async () => {
    const onOpenChange = vi.fn();
    render(dialog(() => Promise.resolve("Account not found"), onOpenChange));
    await act(async () => button("Remove")?.click());
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("Account not found");
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

describe("SignInClientRow", () => {
  it("lets the user change or clear a Google client saved in Kinglet", () => {
    const onChange = vi.fn();
    const onClear = vi.fn();
    render(
      <SignInClientRow
        status={status({
          configured: true,
          source: "settings",
          clientId: "test-client.apps.googleusercontent.com",
          missing: null,
        })}
        onChange={onChange}
        onClear={onClear}
      />,
    );
    expect(container.textContent).toContain("Configured");
    expect(container.textContent).toContain("test-client.apps.googleusercontent.com");
    act(() => button("Change")?.click());
    act(() => button("Clear")?.click());
    expect(onChange).toHaveBeenCalledOnce();
    expect(onClear).toHaveBeenCalledOnce();
  });

  it("is read-only when the environment sets the Google client", () => {
    render(
      <SignInClientRow
        status={status({
          configured: true,
          source: "env",
          clientId: "env-client.apps.googleusercontent.com",
          editable: false,
          missing: null,
        })}
        onChange={vi.fn()}
        onClear={vi.fn()}
      />,
    );
    expect(button("Change")).toBeUndefined();
    expect(button("Clear")).toBeUndefined();
    expect(container.textContent).toContain("KINGLET_GOOGLE_CLIENT_ID");
  });

  it("offers setup and the guide when Google is not configured", () => {
    const onChange = vi.fn();
    render(<SignInClientRow status={status({})} onChange={onChange} />);
    expect(container.textContent).toContain("Not configured");
    expect(container.querySelector("a")?.textContent).toContain("Setup guide");
    act(() => button("Set up")?.click());
    expect(onChange).toHaveBeenCalledOnce();
  });

  it("shows a built-in Microsoft client as read-only", () => {
    render(
      <SignInClientRow
        status={status({
          provider: "microsoft",
          configured: true,
          source: "builtin",
          clientId: "00000000-0000-0000-0000-000000000000",
          editable: false,
          missing: null,
        })}
      />,
    );
    expect(container.textContent).toContain("Microsoft");
    expect(container.textContent).toContain("Built into Kinglet.");
    expect(container.querySelectorAll("button")).toHaveLength(0);
  });

  it("lets the user replace a built-in Google client with their own", () => {
    const onChange = vi.fn();
    render(
      <SignInClientRow
        status={status({
          configured: true,
          source: "builtin",
          clientId: "builtin-client.apps.googleusercontent.com",
          missing: null,
        })}
        onChange={onChange}
        onClear={vi.fn()}
      />,
    );
    expect(container.textContent).toContain("Built into Kinglet.");
    expect(button("Change")).toBeUndefined();
    expect(button("Clear")).toBeUndefined();
    act(() => button("Use your own")?.click());
    expect(onChange).toHaveBeenCalledOnce();
  });
});

describe("SignatureDialog", () => {
  const editor = () =>
    document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Signature"]')!;
  const type = (text: string) =>
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      setter?.call(editor(), text);
      editor().dispatchEvent(new Event("input", { bubbles: true }));
    });

  it("edits the signature, counts characters and closes after saving", async () => {
    const onSave = vi.fn(async () => null);
    const onClose = vi.fn();
    render(
      <SignatureDialog
        account={{ email: "jane@example.com", signature: "Jane Doe" }}
        onClose={onClose}
        onSave={onSave}
      />,
    );
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Signature of jane@example.com");
    expect(editor().value).toBe("Jane Doe");
    expect(dialog?.textContent).toContain("8 / 2000");
    expect(button("Save")?.disabled).toBe(true);
    type("Jane Doe\nExample BV");
    expect(dialog?.textContent).toContain("19 / 2000");
    await act(async () => {
      button("Save")?.click();
      await Promise.resolve();
    });
    expect(onSave).toHaveBeenCalledWith("Jane Doe\nExample BV");
    expect(onClose).toHaveBeenCalled();
  });

  it("keeps the text and shows the error when saving fails", async () => {
    const onClose = vi.fn();
    render(
      <SignatureDialog
        account={{ email: "jane@example.com", signature: "" }}
        onClose={onClose}
        onSave={async () => "Could not save the signature"}
      />,
    );
    type("Jane Doe");
    await act(async () => {
      button("Save")?.click();
      await Promise.resolve();
    });
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "Could not save the signature",
    );
    expect(editor().value).toBe("Jane Doe");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("renders nothing without an account", () => {
    render(<SignatureDialog account={null} onClose={vi.fn()} onSave={vi.fn()} />);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});
