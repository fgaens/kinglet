## Why

Claude and Codex subscriptions have rolling usage limits. T3 Code shows how much of each window is
used and when it resets, so users can pace their work. nai's assistant runs on the same
subscriptions and needs the same overview.

## What Changes

- A usage overview per provider: one bar per limit window (session, weekly, monthly or per-model)
  with the percentage used and when it resets, the plan when known, or why limits are unavailable.
- Claude limits come from the Agent SDK usage request at startup and on refresh, and are updated
  live from `rate_limit_event` messages during turns.
- Codex limits come from the app-server's `account/rateLimits/read`, and are updated live from
  `account/rateLimits/updated` notifications during turns.
- Limits refresh at startup, every 10 minutes, after each turn's live updates, and on demand.
  A failed refresh keeps the last known bars and says the refresh failed.
- The web client shows the overview in the assistant panel, with a compact meter in the thread
  list header that turns amber at 75% and red at 90%.

## Capabilities

### New Capabilities

- `usage-limits`: reading, updating and showing provider usage limits.

### Modified Capabilities

None.

## Non-goals

- Token or cost accounting per thread, reset credits, overage purchases, alerts or notifications.

## Impact

- `AgentProviderAdapter` gains `usage`; `RuntimeEvent` gains `UsageUpdated`.
- New RPCs `usage.get` and `usage.refresh`, and agent event `UsageChanged`.
