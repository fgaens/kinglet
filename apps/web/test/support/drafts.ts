import {
  draftPreview,
  draftMode,
  type DraftId,
  type DraftSaved,
  type DraftSaveInput,
  type DraftSendResult,
  type DraftSummary,
  type IsoDateTime,
  type SavedDraft,
} from "@kinglet/contracts";
import { Effect } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";

export const savedAt = "2026-12-19T14:32:00.000Z" as IsoDateTime;

type Answer<A> = (input: DraftSaveInput) => Effect.Effect<A, unknown>;

export interface FakeDrafts {
  readonly saves: Array<DraftSaveInput>;
  readonly sends: Array<DraftSaveInput>;
  readonly discards: Array<DraftId>;
  readonly gets: Array<DraftId>;
  readonly versions: Map<DraftId, number>;
  readonly stored: Map<DraftId, SavedDraft>;
  readonly saveAnswers: Array<Answer<DraftSaved>>;
  readonly sendAnswers: Array<Answer<DraftSendResult>>;
  reset: () => void;
}

export const fakeDrafts = (): FakeDrafts => {
  const fake: FakeDrafts = {
    saves: [],
    sends: [],
    discards: [],
    gets: [],
    versions: new Map(),
    stored: new Map(),
    saveAnswers: [],
    sendAnswers: [],
    reset: () => {
      fake.saves.length = 0;
      fake.sends.length = 0;
      fake.discards.length = 0;
      fake.gets.length = 0;
      fake.versions.clear();
      fake.stored.clear();
      fake.saveAnswers.length = 0;
      fake.sendAnswers.length = 0;
    },
  };
  return fake;
};

const stored = (fake: FakeDrafts, input: DraftSaveInput): DraftSaved => {
  const version = (fake.versions.get(input.id) ?? 0) + 1;
  fake.versions.set(input.id, version);
  return { id: input.id, version, updatedAt: savedAt, copy: null };
};

export const draftAtoms = (fake: FakeDrafts) => ({
  saveDraftAtom: Atom.family((_id: DraftId) =>
    Atom.fn((input: DraftSaveInput) =>
      Effect.suspend(() => {
        fake.saves.push(input);
        const answer = fake.saveAnswers.shift();
        return answer === undefined ? Effect.succeed(stored(fake, input)) : answer(input);
      }),
    ),
  ),
  sendDraftAtom: Atom.family((_id: DraftId) =>
    Atom.fn((input: DraftSaveInput) =>
      Effect.suspend(() => {
        fake.sends.push(input);
        const answer = fake.sendAnswers.shift();
        return answer === undefined
          ? Effect.succeed({
              id: input.id,
              result: { messageIdHeader: "<sent@example.com>", rejected: [] },
            })
          : answer(input);
      }),
    ),
  ),
  deleteDraftAtom: Atom.family((_id: DraftId) =>
    Atom.fn((id: DraftId) => Effect.sync(() => void fake.discards.push(id))),
  ),
  getDraftAtom: Atom.fn((input: { readonly payload: { readonly id: DraftId } }) =>
    Effect.sync(() => {
      fake.gets.push(input.payload.id);
      return fake.stored.get(input.payload.id) ?? null;
    }),
  ),
  draftAtom: Atom.family((_id: DraftId) =>
    Atom.make<AsyncResult.AsyncResult<SavedDraft | null>>(AsyncResult.initial()),
  ),
});

export const savedDraft = (
  overrides: Partial<SavedDraft> & Pick<SavedDraft, "id">,
): SavedDraft => ({
  accountId: "acc-1" as SavedDraft["accountId"],
  to: "Bob Smith <bob@example.com>",
  cc: "",
  bcc: "",
  subject: "Re: Lunch on Friday?",
  text: "Friday works\n\nOn Fri, Bob Smith wrote:\n> Can we move lunch to Friday?",
  replyToMessageId: "m1" as SavedDraft["replyToMessageId"],
  replyHeaders: { messageIdHeader: "<a@example.com>", references: [] },
  followUpDays: null,
  version: 1,
  updatedAt: savedAt,
  updatedOn: "Jane's iPhone",
  copy: null,
  sendUncertain: false,
  ...overrides,
});

export const summaryOf = (draft: SavedDraft): DraftSummary => ({
  id: draft.id,
  version: draft.version,
  accountId: draft.accountId,
  to: draft.to,
  subject: draft.subject,
  preview: draftPreview(draft.text),
  mode: draftMode(draft),
  replyTo:
    draft.replyToMessageId === null
      ? null
      : {
          messageId: draft.replyToMessageId,
          messageIdHeader: draft.replyHeaders?.messageIdHeader ?? null,
        },
  updatedAt: draft.updatedAt,
  updatedOn: draft.updatedOn,
  copy: draft.copy,
  sendUncertain: draft.sendUncertain,
});
