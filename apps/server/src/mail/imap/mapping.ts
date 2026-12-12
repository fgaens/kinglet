import type { Address, MailboxRole, MessageFlags } from "@kinglet/contracts";

const specialUseRoles: Record<string, MailboxRole> = {
  "\\Inbox": "inbox",
  "\\Sent": "sent",
  "\\Drafts": "drafts",
  "\\Trash": "trash",
  "\\Junk": "junk",
  "\\Archive": "archive",
  "\\All": "all",
  "\\Flagged": "flagged",
};

export const roleFor = (path: string, specialUse: string | undefined): MailboxRole => {
  if (path.toUpperCase() === "INBOX") return "inbox";
  if (specialUse !== undefined) return specialUseRoles[specialUse] ?? "other";
  return "other";
};

export const flagsFromSet = (flags: ReadonlySet<string> | undefined): MessageFlags => ({
  seen: flags?.has("\\Seen") ?? false,
  flagged: flags?.has("\\Flagged") ?? false,
  answered: flags?.has("\\Answered") ?? false,
  draft: flags?.has("\\Draft") ?? false,
});

const imapFlagNames: Record<keyof MessageFlags, string> = {
  seen: "\\Seen",
  flagged: "\\Flagged",
  answered: "\\Answered",
  draft: "\\Draft",
};

export const imapFlag = (flag: keyof MessageFlags) => imapFlagNames[flag];

export const addresses = (
  list:
    | ReadonlyArray<{ readonly name?: string | undefined; readonly address?: string | undefined }>
    | undefined,
): ReadonlyArray<Address> =>
  (list ?? [])
    .filter((entry) => entry.address !== undefined && entry.address !== "")
    .map((entry) => ({ name: entry.name ?? "", address: entry.address ?? "" }));

interface StructureNode {
  readonly type: string;
  readonly disposition?: string | undefined;
  readonly dispositionParameters?: Readonly<Record<string, string>> | undefined;
  readonly parameters?: Readonly<Record<string, string>> | undefined;
  readonly childNodes?: ReadonlyArray<StructureNode> | undefined;
}

export const hasAttachments = (node: StructureNode | undefined): boolean => {
  if (node === undefined) return false;
  if (node.disposition?.toLowerCase() === "attachment") return true;
  const named = node.dispositionParameters?.["filename"] ?? node.parameters?.["name"];
  if (
    named !== undefined &&
    !node.type.startsWith("text/") &&
    node.disposition?.toLowerCase() !== "inline"
  ) {
    return true;
  }
  return (node.childNodes ?? []).some(hasAttachments);
};

export const normalizeMessageId = (value: string | undefined | null): string | null => {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
};
