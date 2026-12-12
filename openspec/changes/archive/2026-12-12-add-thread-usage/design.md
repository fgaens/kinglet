## Decisions

- **Claude totals are cumulative per session.** The SDK's `modelUsage` and `total_cost_usd`
  are running totals for a `query()` call, and a resumed session starts from the totals its
  transcript saved. nai keeps the last reported totals per thread and session and adds only the
  increase. A total lower than the last one (a reset) counts in full. A new session id starts
  from zero.
- **Codex reports per turn** (`thread/tokenUsage/updated` → `last`), so its numbers are added
  as they come. Codex on a ChatGPT plan reports no cost; the cost stays unknown and the UI shows
  tokens only.
- **Stored on the thread row** (`usage_*` columns) so listing threads stays one query.
- **Pure accumulator** `accumulateUsage(state, sessionId, reported)` holds the arithmetic and
  is unit tested.
