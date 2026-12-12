## Context

Agents run through `AgentProviderAdapter.runTurn`. With `mcp: null` the Claude adapter exposes no
tools and Codex runs read-only with approvals declined, so a turn is a plain completion.

## Decisions

- **One turn, batched.** Up to 40 newest untriaged inbox messages per run in one prompt. Cost
  stays at one small turn; repeated runs pick up the rest.
- **Separate table.** `message_triage(message_id PK → messages ON DELETE CASCADE, category,
  reason, provider, triaged_at)`. A message moved to another folder gets a new id and loses its
  label, which is fine because triage is about the inbox.
- **Separate RPC instead of a field on `MessageSummary`.** Keeps every summary producer
  unchanged; the web joins labels by message id.
- **Parsing.** The reply is searched for the first JSON array; each entry is decoded with a
  schema; entries with an id outside the batch or an unknown category are dropped. No valid
  entry is an error shown to the user.
- **Serialised runs.** A semaphore keeps one triage run at a time.

## Risks

- The model can mislabel. Labels are advisory only; nothing is moved or flagged.
