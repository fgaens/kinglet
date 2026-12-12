## Why

A usage bar at 40% means little without time: 40% one hour into a five-hour session is a
problem, 40% with ten minutes left is fine. The overview should show whether usage keeps pace
with time.

## What Changes

- For each usage window with a known length and reset time, compute the expected usage at an
  even pace, the difference to the real usage and, when usage runs ahead, the time it runs out
  before the reset.
- The usage overview draws a marker at the even-pace point on each bar and says "On pace",
  "N% under pace" or "N% ahead of pace · runs out in …".
- The compact meter in the assistant header turns to the warning colour when a window will run
  out before it resets.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `usage-limits`: adds pace for usage windows.

## Impact

- New pure helper `usagePace` in contracts with tests; web usage overview and meter.
