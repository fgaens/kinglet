import type { AgentProviderKind, ReplyLaterEntry, ReplyLaterId } from "@kinglet/contracts";

export const openUnlessChanged = async <A>(
  load: () => Promise<A | null>,
  changed: () => boolean,
  open: (value: A) => void,
) => {
  const value = await load();
  if (value === null || changed()) return false;
  open(value);
  return true;
};

export const draftWithAi = async (deps: {
  readonly entry: ReplyLaterEntry | null;
  readonly provider: AgentProviderKind | null;
  readonly add: () => Promise<ReadonlyArray<ReplyLaterId> | null>;
  readonly draft: (id: ReplyLaterId, provider: AgentProviderKind) => Promise<string | null>;
  readonly openDraft: (entry: ReplyLaterEntry) => Promise<unknown>;
  readonly notify: (text: string) => void;
}) => {
  const status = deps.entry?.draft?.status;
  if (deps.entry !== null && status === "ready") {
    await deps.openDraft(deps.entry);
    return;
  }
  if (status === "pending" || deps.provider === null) return;
  const id = deps.entry?.id ?? (await deps.add())?.[0];
  if (id === undefined) return;
  const error = await deps.draft(id, deps.provider);
  if (error !== null) deps.notify(error);
};

export const copyAddress = async (
  address: string,
  write: (text: string) => Promise<void>,
  notify: (text: string) => void,
) => {
  if (address === "") return;
  try {
    await write(address);
    notify(`Copied ${address}`);
  } catch {
    notify("Could not copy the address");
  }
};
