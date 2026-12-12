## ADDED Requirements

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
