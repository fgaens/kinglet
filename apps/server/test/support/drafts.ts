import type { AccountId, DraftContent, DraftId } from "@kinglet/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { input, type Client } from "./mailClient.ts";

export const newDraftId = () => crypto.randomUUID() as DraftId;

export const content = (
  accountId: AccountId,
  overrides: Partial<DraftContent> = {},
): DraftContent => ({
  accountId,
  to: "Bob Smith <bob@example.com>",
  cc: "",
  bcc: "",
  subject: "Lunch on Friday?",
  text: "Friday works",
  replyToMessageId: null,
  replyHeaders: null,
  followUpDays: null,
  ...overrides,
});

export const addAccount = (client: Client) =>
  client["accounts.addImap"](input).pipe(Effect.map((account) => account.id));

export interface DraftRow {
  readonly id: string;
  readonly state: string;
  readonly version: number;
  readonly body: string;
  readonly to_text: string;
  readonly subject: string;
  readonly copy_of: string | null;
  readonly copy_reason: string | null;
  readonly updated_on: string;
  readonly updated_by: string | null;
  readonly send_message_id_header: string | null;
  readonly send_stage: string | null;
  readonly send_uncertain: number;
  readonly ended_at: string | null;
}

export const draftRows = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<DraftRow>`SELECT * FROM drafts ORDER BY created_at, rowid`;
}).pipe(Effect.orDie);

export const draftRow = (id: DraftId) =>
  Effect.map(draftRows, (rows) => rows.find((row) => row.id === id));
