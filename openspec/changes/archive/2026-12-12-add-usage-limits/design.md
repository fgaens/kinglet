## Context

T3 Code models limits as `{id, kind, label, usedPercent, resetsAt, windowDurationMins}` windows
per provider plus `checkedAt` and an `unavailable` reason; sparse updates merge by window id. nai
mirrors that contract with nullable fields.

## Decisions

### Probing

- Claude: a short-lived `query()` whose prompt never yields (no request reaches the model),
  `initializationResult()`, then `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({
  skipBehaviors: true })`, then close. Keys `five_hour` → Session (300 min), `seven_day` → Weekly
  (10080 min), `seven_day_opus` / `seven_day_sonnet` → Weekly per model. `rate_limits_available:
  false` → unavailable. This API is experimental; failures degrade to "refresh failed".
- Codex: a short-lived `app-server`, `initialize`, `account/rateLimits/read`. Only the `codex`
  limit id is shown. `primary` / `secondary` are positions: kind comes from `windowDurationMins`,
  defaulting to 5 hours (monthly on free/go plans) and a week, as in T3 Code.

### Live updates

Adapters emit `UsageUpdated { windows }` runtime events; `AgentThreads` hands them to `AgentUsage`
which merges by id and publishes `UsageChanged`. Claude `rate_limit_event.utilization` is 0–1 and
`resetsAt` is epoch seconds; Codex `usedPercent` is 0–100.

### State

In memory only: limits are cheap to re-read and stale after a restart anyway.

## Risks / Trade-offs

- [Experimental Claude usage API changes] → probe failure keeps bars and shows the error; live
  `rate_limit_event`s still update windows.
- [Codex probe untested against a signed-in account on this machine] → covered by the fake
  app-server; behaviour mirrors T3 Code's mapping.
