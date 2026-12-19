import {
  formatAddressInput,
  replyDraft,
  replyHeadersOf,
  signedText,
  type Account,
  type MessageDetail,
  type ReplyLaterId,
  type ReplyMode,
} from "@kinglet/contracts";
import type { ComposeState } from "../state/mail.ts";

export type FocusOutcome = "sent" | "skipped" | "done" | "snoozed";

export interface FocusState {
  readonly ids: ReadonlyArray<ReplyLaterId>;
  readonly index: number;
  readonly outcomes: Readonly<Record<string, FocusOutcome>>;
}

export const startFocus = (ids: ReadonlyArray<ReplyLaterId>): FocusState => ({
  ids,
  index: 0,
  outcomes: {},
});

const nextAvailable = (state: FocusState, from: number, available: ReadonlySet<ReplyLaterId>) => {
  let index = from;
  while (index < state.ids.length) {
    const id = state.ids[index];
    if (id !== undefined && state.outcomes[id] === undefined && available.has(id)) break;
    index++;
  }
  return index;
};

export const settle = (state: FocusState, available: ReadonlySet<ReplyLaterId>): FocusState => {
  const index = nextAvailable(state, state.index, available);
  return index === state.index ? state : { ...state, index };
};

export const record = (
  state: FocusState,
  outcome: FocusOutcome,
  available: ReadonlySet<ReplyLaterId>,
): FocusState => {
  const id = state.ids[state.index];
  if (id === undefined) return state;
  const next = { ...state, outcomes: { ...state.outcomes, [id]: outcome } };
  const stillThere = new Set([...available].filter((entry) => entry !== id));
  return { ...next, index: nextAvailable(next, state.index + 1, stillThere) };
};

export const currentId = (state: FocusState) => state.ids[state.index] ?? null;

export const finished = (state: FocusState) => state.index >= state.ids.length;

export const progressLabel = (state: FocusState) =>
  finished(state) ? null : `${state.index + 1} of ${state.ids.length}`;

export const summary = (state: FocusState) => {
  const counts: Record<FocusOutcome, number> = { sent: 0, skipped: 0, done: 0, snoozed: 0 };
  for (const outcome of Object.values(state.outcomes)) counts[outcome]++;
  return counts;
};

export const composeFor = (
  detail: MessageDetail,
  account: Pick<Account, "id" | "email" | "signature">,
  mode: Exclude<ReplyMode, "forward">,
  draftText: string | null,
): ComposeState => {
  const prepared = replyDraft(detail, mode, account.email);
  return {
    accountId: account.id,
    to: formatAddressInput(prepared.to),
    cc: formatAddressInput(prepared.cc),
    bcc: "",
    subject: prepared.subject,
    text: signedText(draftText ?? "", account.signature, prepared.text),
    replyToMessageId: detail.summary.id,
    replyHeaders: replyHeadersOf(detail),
  };
};
