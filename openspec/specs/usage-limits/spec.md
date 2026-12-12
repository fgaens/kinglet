# usage-limits Specification

## Purpose
TBD - created by archiving change add-usage-limits. Update Purpose after archive.

## Requirements

### Requirement: Usage windows
The system SHALL report, per agent provider, the usage limit windows of the signed-in account: an
id, a kind (session, weekly, monthly or other), a label, the percentage used between 0 and 100,
the reset time when known and the window length when known, together with the time of the last
successful check and the plan name when known.

#### Scenario: Claude subscription
- **WHEN** Claude reports 42% of the five-hour window and 10% of the seven-day window used
- **THEN** nai shows a "Session" bar at 42% with its reset time and a "Weekly" bar at 10%

#### Scenario: Codex free plan without durations
- **WHEN** Codex reports a primary window at 30% without a duration on a free plan
- **THEN** nai shows it as a "Monthly" window

### Requirement: Unavailable limits
When a provider is not installed, not signed in, or signed in without plan limits (such as an API
key), the system SHALL report no windows and a short reason. When a refresh fails for a provider
that had windows, the system SHALL keep the last known windows and report that the refresh failed.

#### Scenario: API key sign-in
- **WHEN** Claude answers that plan limits do not apply
- **THEN** nai shows "Plan limits do not apply to this sign-in" instead of bars

### Requirement: Refresh and live updates
The system SHALL read limits at startup, every 10 minutes and when the user asks, and SHALL merge
limit updates that providers send during a turn into the stored windows by id. Every change SHALL
be pushed to connected clients.

#### Scenario: Live update during a turn
- **WHEN** a Claude turn receives a rate limit event for the five-hour window at 80%
- **THEN** the "Session" bar moves to 80% without a refresh and other windows stay unchanged

### Requirement: Overview in the client
The web client SHALL show the usage overview in the assistant panel with a refresh action, and a
compact meter of the most used window per provider that turns amber from 75% and red from 90%.

#### Scenario: Nearly exhausted
- **WHEN** the weekly window is at 93%
- **THEN** the meter for that provider is red and its tooltip names the window and its reset time
