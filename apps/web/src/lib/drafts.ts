import { DraftContent, DraftId } from "@kinglet/contracts";
import { Option, Schema } from "effect";

export const DRAFT_COPIES_KEY = "kinglet.drafts";
export const OPEN_DRAFT_KEY = "kinglet.openDraft";
export const COPY_AFTER_MS = 300;

export interface DeviceCopy {
  readonly baseVersion: number;
  readonly content: DraftContent;
  readonly changedAt: string;
}

export type CopyWrite = "written" | "failed" | "skipped";

const StoredCopies = Schema.fromJsonString(
  Schema.Struct({
    environmentId: Schema.String,
    drafts: Schema.Record(Schema.String, Schema.Unknown),
  }),
);

const StoredCopy = Schema.Struct({
  baseVersion: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  content: DraftContent,
  changedAt: Schema.String,
});

const decodeCopies = Schema.decodeUnknownOption(StoredCopies);
const decodeCopy = Schema.decodeUnknownOption(StoredCopy);
const isDraftId = Schema.is(DraftId);

const sameHeaders = (a: DraftContent["replyHeaders"], b: DraftContent["replyHeaders"]) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.messageIdHeader === b.messageIdHeader &&
    a.references.join(" ") === b.references.join(" "));

export const sameContent = (a: DraftContent | null, b: DraftContent | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.accountId === b.accountId &&
    a.to === b.to &&
    a.cc === b.cc &&
    a.bcc === b.bcc &&
    a.subject === b.subject &&
    a.text === b.text &&
    a.replyToMessageId === b.replyToMessageId &&
    a.followUpDays === b.followUpDays &&
    sameHeaders(a.replyHeaders, b.replyHeaders));

interface Copies {
  readonly environmentId: string;
  readonly drafts: Record<string, unknown>;
}

const readStored = (storage: Storage): Copies | null => {
  const raw = storage.getItem(DRAFT_COPIES_KEY);
  if (raw === null) return null;
  return Option.getOrNull(decodeCopies(raw));
};

const writeStored = (storage: Storage, copies: Copies) => {
  if (Object.keys(copies.drafts).length === 0) storage.removeItem(DRAFT_COPIES_KEY);
  else storage.setItem(DRAFT_COPIES_KEY, JSON.stringify(copies));
};

export const readCopies = (
  environmentId: string,
  storage: Storage = window.localStorage,
): ReadonlyArray<DeviceCopy & { readonly id: DraftId }> => {
  try {
    const stored = readStored(storage);
    if (stored === null || stored.environmentId !== environmentId) {
      storage.removeItem(DRAFT_COPIES_KEY);
      return [];
    }
    return Object.entries(stored.drafts)
      .flatMap(([id, value]) => {
        const copy = Option.getOrNull(decodeCopy(value));
        return isDraftId(id) && copy !== null ? [{ id, ...copy }] : [];
      })
      .toSorted((a, b) => Date.parse(a.changedAt) - Date.parse(b.changedAt));
  } catch {
    return [];
  }
};

export const readCopy = (
  environmentId: string,
  id: DraftId,
  storage: Storage = window.localStorage,
): DeviceCopy | null => readCopies(environmentId, storage).find((copy) => copy.id === id) ?? null;

export const writeCopy = (
  environmentId: string,
  id: DraftId,
  copy: DeviceCopy,
  storage: Storage = window.localStorage,
): CopyWrite => {
  try {
    const stored = readStored(storage);
    const drafts = stored === null || stored.environmentId !== environmentId ? {} : stored.drafts;
    storage.setItem(
      DRAFT_COPIES_KEY,
      JSON.stringify({ environmentId, drafts: { ...drafts, [id]: copy } }),
    );
    return "written";
  } catch {
    return "failed";
  }
};

const removeWhere = (
  id: DraftId,
  matches: (value: unknown) => boolean,
  storage: Storage = window.localStorage,
) => {
  try {
    const stored = readStored(storage);
    if (stored === null || !(id in stored.drafts) || !matches(stored.drafts[id])) return;
    const drafts = Object.fromEntries(Object.entries(stored.drafts).filter(([key]) => key !== id));
    writeStored(storage, { environmentId: stored.environmentId, drafts });
  } catch {
    return;
  }
};

export const removeCopy = (
  id: DraftId,
  acknowledged: DraftContent,
  storage: Storage = window.localStorage,
) =>
  removeWhere(
    id,
    (value) => {
      const copy = Option.getOrNull(decodeCopy(value));
      return copy === null || sameContent(copy.content, acknowledged);
    },
    storage,
  );

export const dropCopy = (id: DraftId, storage: Storage = window.localStorage) =>
  removeWhere(id, () => true, storage);

export const forgetDrafts = (storage: Storage = window.localStorage) => {
  try {
    storage.removeItem(DRAFT_COPIES_KEY);
    storage.removeItem(OPEN_DRAFT_KEY);
  } catch {
    return;
  }
};
