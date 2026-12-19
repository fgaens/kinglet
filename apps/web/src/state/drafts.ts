import {
  DraftId,
  type DraftContent,
  type DraftCopy,
  type DraftSaved,
  type DraftSendResult,
  type DraftSummary,
  type MessageDetail,
  type SavedDraft,
} from "@kinglet/contracts";
import { Cause, Effect, Exit, Schema } from "effect";
import { Atom, AtomRegistry, type AsyncResult } from "effect/reactivity";
import { contactTime } from "../lib/connection.ts";
import {
  COPY_AFTER_MS,
  OPEN_DRAFT_KEY,
  dropCopy,
  readCopies,
  readCopy,
  removeCopy,
  sameContent,
  writeCopy,
  type CopyWrite,
} from "../lib/drafts.ts";
import { currentPlatform, devicePlace } from "../lib/homeScreen.ts";
import { deviceSessionAtom } from "../rpc/client.ts";
import { environmentAtom } from "./environment.ts";
import {
  composeAtom,
  deleteDraftAtom,
  noticeAtom,
  saveDraftAtom,
  sendDraftAtom,
  type ComposeState,
} from "./mail.ts";

declare global {
  interface Window {
    kinglet?: { flushDrafts?: () => Promise<void> };
  }
}

export const SAVE_AFTER_QUIET_MS = 1_000;
export const SAVE_WHILE_TYPING_MS = 5_000;
export const RETRY_MAX_MS = 30_000;
export const OPEN_DRAFT_MAX_AGE_MS = 24 * 60 * 60 * 1_000;

export type DraftStatus =
  | { readonly _tag: "idle" }
  | { readonly _tag: "saving" }
  | { readonly _tag: "saved" }
  | { readonly _tag: "retrying" }
  | { readonly _tag: "kept"; readonly place: string }
  | { readonly _tag: "unkept" }
  | { readonly _tag: "failed"; readonly message: string }
  | { readonly _tag: "updated"; readonly on: string; readonly at: string };

export interface DraftView {
  readonly status: DraftStatus;
  readonly version: number;
  readonly uncertain: boolean;
}

const idleView: DraftView = { status: { _tag: "idle" }, version: 0, uncertain: false };

export const draftViewAtom = Atom.family((_id: string) =>
  Atom.make<DraftView>(idleView).pipe(Atom.keepAlive),
);

export const statusText = (status: DraftStatus) => {
  switch (status._tag) {
    case "idle":
      return "";
    case "saving":
      return "Saving…";
    case "saved":
      return "Saved";
    case "retrying":
      return "Not saved yet · retrying";
    case "kept":
      return `Saved on ${status.place}`;
    case "unkept":
      return "Not saved on this device";
    case "failed":
      return `Not saved: ${status.message}`;
    case "updated":
      return `Updated on ${status.on} · ${contactTime(Date.parse(status.at))}`;
  }
};

export const copyNotice = (copy: DraftCopy) => {
  switch (copy.reason) {
    case "changed":
      return `Changed on ${copy.on} meanwhile. Your text is kept as a separate draft.`;
    case "sent":
      return `This draft was sent from ${copy.on}. Your text is kept as a new draft.`;
    case "discarded":
      return `This draft was deleted on ${copy.on}. Your text is kept as a new draft.`;
  }
};

export const continuingNotice = (saved: Pick<SavedDraft, "updatedAt">) =>
  `Continuing your draft from ${contactTime(Date.parse(saved.updatedAt))}`;

export const ENDED_NOTICE = "This draft was sent or deleted on another device";

export const findReplyDraft = (
  drafts: ReadonlyArray<DraftSummary>,
  detail: Pick<MessageDetail, "summary" | "messageIdHeader">,
) =>
  drafts.find(
    (draft) =>
      draft.replyTo !== null &&
      (draft.replyTo.messageId === detail.summary.id ||
        (draft.accountId === detail.summary.accountId &&
          detail.messageIdHeader !== null &&
          draft.replyTo.messageIdHeader === detail.messageIdHeader)),
  ) ?? null;

export const newDraftId = () => Schema.decodeSync(DraftId)(crypto.randomUUID());

export const draftContent = (state: ComposeState): DraftContent => ({
  accountId: state.accountId,
  to: state.to,
  cc: state.cc,
  bcc: state.bcc,
  subject: state.subject,
  text: state.text,
  replyToMessageId: state.replyToMessageId,
  replyHeaders: state.replyHeaders ?? null,
  followUpDays: state.followUpDays ?? null,
});

export const composeFromSaved = (saved: SavedDraft): ComposeState => ({
  draftId: saved.id,
  accountId: saved.accountId,
  to: saved.to,
  cc: saved.cc,
  bcc: saved.bcc,
  subject: saved.subject,
  text: saved.text,
  replyToMessageId: saved.replyToMessageId,
  ...(saved.replyHeaders === null ? {} : { replyHeaders: saved.replyHeaders }),
  followUpDays: saved.followUpDays,
});

export const environmentIdAtom = Atom.make(
  (get) => get(environmentAtom)?.description.id ?? get(deviceSessionAtom)?.environment.id ?? null,
);

export const rememberOpenDraft = (
  id: DraftId,
  at = new Date(),
  storage: Storage = window.localStorage,
) => {
  try {
    storage.setItem(OPEN_DRAFT_KEY, JSON.stringify({ id, at: at.toISOString() }));
  } catch {
    return;
  }
};

export const forgetOpenDraft = (storage: Storage = window.localStorage) => {
  try {
    storage.removeItem(OPEN_DRAFT_KEY);
  } catch {
    return;
  }
};

export const draftToReopen = (
  now = new Date(),
  storage: Storage = window.localStorage,
): DraftId | null => {
  try {
    const raw = storage.getItem(OPEN_DRAFT_KEY);
    if (raw === null) return null;
    const stored: unknown = JSON.parse(raw);
    const id = typeof stored === "object" && stored !== null ? Reflect.get(stored, "id") : null;
    const at = typeof stored === "object" && stored !== null ? Reflect.get(stored, "at") : null;
    const age = typeof at === "string" ? now.getTime() - Date.parse(at) : Number.NaN;
    if (Schema.is(DraftId)(id) && age >= 0 && age < OPEN_DRAFT_MAX_AGE_MS) return id;
    storage.removeItem(OPEN_DRAFT_KEY);
    return null;
  } catch {
    return null;
  }
};

interface Entry {
  id: DraftId;
  content: DraftContent | null;
  acked: DraftContent | null;
  version: number;
  status: DraftStatus;
  uncertain: boolean;
  open: boolean;
  busy: boolean;
  flight: Promise<void> | null;
  quiet: ReturnType<typeof setTimeout> | null;
  typing: ReturnType<typeof setTimeout> | null;
  retry: ReturnType<typeof setTimeout> | null;
  copy: ReturnType<typeof setTimeout> | null;
  changedAt: string;
  kept: CopyWrite;
  attempts: number;
  unanswered: { readonly content: DraftContent; readonly baseVersion: number } | null;
}

type Failure = {
  readonly _tag: string;
  readonly message?: string;
  readonly reason?: string;
  readonly saved?: DraftSaved;
};

const failureOf = (cause: Cause.Cause<unknown>): Failure | null => {
  const error = Cause.findErrorOption(cause);
  if (error._tag === "None") return null;
  const value = error.value;
  return typeof value === "object" && value !== null && "_tag" in value ? (value as Failure) : null;
};

const run = <A, E, W>(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Writable<AsyncResult.AsyncResult<A, E>, W>,
  value: W,
) => {
  registry.set(atom, value);
  return Effect.runPromiseExit(AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true }));
};

export type RemoteOutcome = "updated" | "ended" | null;

export const makeDraftStore = (
  registry: AtomRegistry.AtomRegistry,
  place: string = devicePlace(currentPlatform()),
) => {
  const entries = new Map<DraftId, Entry>();
  const renames = new Set<(from: DraftId, to: DraftId) => void>();
  let restoring: Promise<void> | null = null;

  const publish = (entry: Entry) =>
    registry.set(draftViewAtom(entry.id), {
      status: entry.status,
      version: entry.version,
      uncertain: entry.uncertain,
    });

  const setStatus = (entry: Entry, status: DraftStatus) => {
    entry.status = status;
    publish(entry);
  };

  const notify = (text: string) => registry.set(noticeAtom, { id: Date.now(), text });

  const entryFor = (id: DraftId) => {
    const existing = entries.get(id);
    if (existing !== undefined) return existing;
    const entry: Entry = {
      id,
      content: null,
      acked: null,
      version: 0,
      status: { _tag: "idle" },
      uncertain: false,
      open: true,
      busy: false,
      flight: null,
      quiet: null,
      typing: null,
      retry: null,
      copy: null,
      changedAt: new Date().toISOString(),
      kept: "skipped",
      attempts: 0,
      unanswered: null,
    };
    entries.set(id, entry);
    return entry;
  };

  const stopTimers = (entry: Entry) => {
    for (const timer of [entry.quiet, entry.typing, entry.retry, entry.copy])
      if (timer !== null) clearTimeout(timer);
    entry.quiet = null;
    entry.typing = null;
    entry.retry = null;
    entry.copy = null;
  };

  const dirty = (entry: Entry) =>
    entry.content !== null && !sameContent(entry.content, entry.acked);

  const unsaved = (entry: Entry): DraftStatus =>
    entry.kept === "written"
      ? { _tag: "kept", place }
      : entry.kept === "failed"
        ? { _tag: "unkept" }
        : { _tag: "retrying" };

  const waiting = (entry: Entry) =>
    entry.status._tag === "retrying" ||
    entry.status._tag === "kept" ||
    entry.status._tag === "unkept";

  const keep = (entry: Entry) => {
    if (entry.copy !== null) clearTimeout(entry.copy);
    entry.copy = null;
    const environmentId = registry.get(environmentIdAtom);
    entry.kept =
      environmentId === null || entry.content === null || !dirty(entry)
        ? "skipped"
        : writeCopy(environmentId, entry.id, {
            baseVersion: entry.version,
            content: entry.content,
            changedAt: entry.changedAt,
          });
    if (waiting(entry)) setStatus(entry, unsaved(entry));
  };

  const keepSoon = (entry: Entry) => {
    if (entry.copy !== null) clearTimeout(entry.copy);
    entry.copy = setTimeout(() => {
      entry.copy = null;
      keep(entry);
    }, COPY_AFTER_MS);
  };

  const forget = (entry: Entry) => {
    stopTimers(entry);
    if (entries.get(entry.id) === entry) entries.delete(entry.id);
  };

  const rename = (entry: Entry, to: DraftId) => {
    const from = entry.id;
    if (from === to) return;
    entries.delete(from);
    entry.id = to;
    entries.set(to, entry);
    const compose = registry.get(composeAtom);
    if (compose?.draftId === from) registry.set(composeAtom, { ...compose, draftId: to });
    for (const listener of renames) listener(from, to);
  };

  const adoptSaved = (entry: Entry, saved: DraftSaved, content: DraftContent) => {
    const from = entry.id;
    entry.version = saved.version;
    entry.acked = content;
    if (saved.copy !== null && saved.id !== entry.id) {
      rename(entry, saved.id);
      notify(copyNotice(saved.copy));
    }
    if (from !== entry.id) dropCopy(from);
    if (dirty(entry)) keep(entry);
    else removeCopy(entry.id, content);
  };

  const settle = (entry: Entry) => {
    if (!entry.open && !dirty(entry) && entry.flight === null && entry.retry === null)
      forget(entry);
  };

  const request = (entry: Entry): Promise<void> => {
    if (entry.retry !== null) clearTimeout(entry.retry);
    entry.retry = null;
    const attempt = entry.unanswered ?? {
      content: entry.content ?? entry.acked!,
      baseVersion: entry.version,
    };
    const id = entry.id;
    setStatus(entry, { _tag: "saving" });
    const flight = run(registry, saveDraftAtom(id), { id, ...attempt }).then((exit) => {
      entry.flight = null;
      if (Exit.isSuccess(exit)) {
        entry.attempts = 0;
        entry.unanswered = null;
        adoptSaved(entry, exit.value, attempt.content);
        setStatus(entry, { _tag: "saved" });
        if (dirty(entry) && !entry.busy && entry.quiet === null && entry.typing === null)
          void save(entry);
        settle(entry);
        return;
      }
      const failure = failureOf(exit.cause);
      if (failure?._tag === "DraftError") {
        entry.unanswered = null;
        setStatus(entry, { _tag: "failed", message: failure.message ?? "Something went wrong" });
        if (!entry.open) {
          keep(entry);
          forget(entry);
        }
        return;
      }
      entry.unanswered = attempt;
      setStatus(entry, { _tag: "retrying" });
      keep(entry);
      const delay = Math.min(SAVE_AFTER_QUIET_MS * 2 ** entry.attempts, RETRY_MAX_MS);
      entry.attempts += 1;
      entry.retry = setTimeout(() => {
        entry.retry = null;
        void save(entry);
      }, delay);
    });
    entry.flight = flight;
    return flight;
  };

  const save = (entry: Entry): Promise<void> => {
    if (entry.quiet !== null) clearTimeout(entry.quiet);
    if (entry.typing !== null) clearTimeout(entry.typing);
    entry.quiet = null;
    entry.typing = null;
    if (entry.flight !== null) return entry.flight.then(() => save(entry));
    if (entry.busy || entry.content === null) return Promise.resolve();
    if (!dirty(entry) && entry.unanswered === null) return Promise.resolve();
    return request(entry);
  };

  const change = (id: DraftId, content: DraftContent) => {
    const entry = entryFor(id);
    entry.open = true;
    if (sameContent(entry.content, content)) return;
    entry.content = content;
    entry.changedAt = new Date().toISOString();
    if (!dirty(entry)) {
      stopTimers(entry);
      dropCopy(entry.id);
      return;
    }
    if (entry.busy) return;
    keepSoon(entry);
    if (entry.quiet !== null) clearTimeout(entry.quiet);
    entry.quiet = setTimeout(() => void save(entry), SAVE_AFTER_QUIET_MS);
    if (entry.typing === null)
      entry.typing = setTimeout(() => void save(entry), SAVE_WHILE_TYPING_MS);
  };

  const adopt = (saved: SavedDraft): SavedDraft => {
    const entry = entryFor(saved.id);
    entry.open = true;
    if ((dirty(entry) || entry.flight !== null) && entry.content !== null)
      return { ...saved, ...entry.content };
    const content = draftContent(composeFromSaved(saved));
    entry.content = content;
    entry.acked = content;
    entry.version = saved.version;
    entry.uncertain = saved.sendUncertain;
    setStatus(entry, { _tag: "idle" });
    const environmentId = registry.get(environmentIdAtom);
    const copy = environmentId === null ? null : readCopy(environmentId, saved.id);
    if (copy === null) return saved;
    if (sameContent(copy.content, content)) {
      dropCopy(saved.id);
      return saved;
    }
    if (copy.baseVersion !== saved.version) entry.acked = null;
    entry.version = copy.baseVersion;
    entry.content = copy.content;
    entry.changedAt = copy.changedAt;
    void save(entry);
    return { ...saved, ...copy.content };
  };

  const close = async (id: DraftId): Promise<DraftStatus> => {
    const entry = entries.get(id);
    if (entry === undefined) return { _tag: "idle" };
    entry.open = false;
    await save(entry);
    const status = entry.status;
    settle(entry);
    return status;
  };

  const send = async (id: DraftId, content: DraftContent) => {
    const entry = entryFor(id);
    stopTimers(entry);
    entry.busy = true;
    if (!sameContent(entry.content, content)) entry.changedAt = new Date().toISOString();
    entry.content = content;
    if (dirty(entry)) keep(entry);
    if (entry.flight !== null) await entry.flight;
    if (entry.unanswered !== null) await request(entry);
    const sentId = entry.id;
    const exit = await run(registry, sendDraftAtom(sentId), {
      id: sentId,
      baseVersion: entry.version,
      content,
    });
    entry.busy = false;
    if (Exit.isSuccess(exit)) {
      forget(entry);
      dropCopy(sentId);
      dropCopy(exit.value.id);
      return exit as Exit.Exit<DraftSendResult, Failure>;
    }
    const failure = failureOf(exit.cause);
    if (failure?._tag === "DraftSendError" && failure.saved !== undefined) {
      adoptSaved(entry, failure.saved, content);
      if (failure.reason === "uncertain") entry.uncertain = true;
      setStatus(entry, { _tag: "saved" });
    } else if (failure?._tag === "DraftError")
      setStatus(entry, { _tag: "failed", message: failure.message ?? "Something went wrong" });
    else {
      setStatus(entry, { _tag: "retrying" });
      void save(entry);
    }
    return exit as Exit.Exit<DraftSendResult, Failure>;
  };

  const discard = async (id: DraftId) => {
    const entry = entryFor(id);
    stopTimers(entry);
    entry.busy = true;
    if (entry.flight !== null) await entry.flight;
    const exit = await run(registry, deleteDraftAtom(entry.id), entry.id);
    entry.busy = false;
    if (Exit.isSuccess(exit)) {
      forget(entry);
      dropCopy(id);
      dropCopy(entry.id);
    }
    return exit;
  };

  const remote = (id: DraftId, saved: SavedDraft | null): RemoteOutcome => {
    const entry = entries.get(id);
    if (entry === undefined || entry.busy || entry.flight !== null || dirty(entry)) return null;
    if (saved === null) {
      if (entry.version === 0) return null;
      forget(entry);
      return "ended";
    }
    if (saved.version <= entry.version) return null;
    adopt(saved);
    setStatus(entry, { _tag: "updated", on: saved.updatedOn, at: saved.updatedAt });
    return "updated";
  };

  const flush = async () => {
    for (const entry of entries.values()) if (dirty(entry) && !entry.busy) keep(entry);
    await Promise.all([...entries.values()].map((entry) => save(entry)));
  };

  const restore = (environmentId: string) => {
    restoring ??= (async () => {
      for (const copy of readCopies(environmentId)) {
        if (entries.has(copy.id)) continue;
        const entry = entryFor(copy.id);
        entry.open = false;
        entry.version = copy.baseVersion;
        entry.content = copy.content;
        entry.changedAt = copy.changedAt;
        await save(entry);
        settle(entry);
      }
    })().finally(() => {
      restoring = null;
    });
    return restoring;
  };

  const onRename = (listener: (from: DraftId, to: DraftId) => void) => {
    renames.add(listener);
    return () => {
      renames.delete(listener);
    };
  };

  return {
    change,
    save: (id: DraftId) => {
      const entry = entries.get(id);
      return entry === undefined ? Promise.resolve() : save(entry);
    },
    close,
    send,
    discard,
    adopt,
    remote,
    flush,
    restore,
    onRename,
  };
};

export type DraftStore = ReturnType<typeof makeDraftStore>;

export const draftStoreAtom = Atom.make((get) => makeDraftStore(get.registry)).pipe(Atom.keepAlive);
