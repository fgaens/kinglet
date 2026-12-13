# usage-limits Specification

## Purpose
Shows the usage limits of the user's agent subscriptions and how fast they are being used, so the
user can pace their work.

## Requirements

### Requirement: Usage windows
The system SHALL report, per agent provider, the usage limit windows of the signed-in account: an
id, a kind (session, weekly, monthly or other), a label, the percentage used between 0 and 100,
the reset time when known and the window length when known, together with the time of the last
successful check and the plan name when known.

#### Scenario: Claude subscription
- **WHEN** Claude reports 42% of the five-hour window and 10% of the seven-day window used
- **THEN** Kinglet shows a "Session" bar at 42% with its reset time and a "Weekly" bar at 10%

#### Scenario: Codex free plan without durations
- **WHEN** Codex reports a primary window at 30% without a duration on a free plan
- **THEN** Kinglet shows it as a "Monthly" window

### Requirement: Unavailable limits
When a provider is not installed, not signed in, or signed in without plan limits (such as an API
key), the system SHALL report no windows and a short reason. When a refresh fails for a provider
that had windows, the system SHALL keep the last known windows and report that the refresh failed.

#### Scenario: API key sign-in
- **WHEN** Claude answers that plan limits do not apply
- **THEN** Kinglet shows "Plan limits do not apply to this sign-in" instead of bars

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

### Requirement: Usage pace
For a usage window with a reset time and a length, the system SHALL compute the elapsed share
of the window, the expected usage at an even pace (elapsed share × 100%), the difference between
used and expected percentage, and, when usage is above zero and would reach 100% before the
reset at the current rate, the time it runs out. It SHALL call the pace "on pace" within 10
percentage points, "ahead" above and "under" below, and SHALL not report a pace in the first 5%
of a window.

#### Scenario: Ahead of pace
- **WHEN** a five-hour session is 60% used after one hour
- **THEN** the expected usage is 20%, the pace is 40 points ahead and usage runs out about 40
  minutes from now

#### Scenario: Under pace
- **WHEN** a weekly window is 10% used halfway through
- **THEN** the pace is 40 points under and no run-out time is given

#### Scenario: Too early
- **WHEN** a session window started 5 minutes ago
- **THEN** no pace is reported

### Requirement: Pace in the usage overview
The usage overview SHALL mark the even-pace point on each bar that has a pace and describe the
pace next to the reset time, followed by the run-out time when there is one. The compact meter SHALL use the warning colour for a provider when
one of its windows runs out before it resets.

#### Scenario: Runs out before reset
- **WHEN** the session window is projected to run out in 40 minutes and resets in 4 hours
- **THEN** the overview says "40% ahead of pace · runs out in 40m" and the meter shows the
  warning colour
