## Why

Triage runs only when the user asks for it or under the smart notification policy, and a reply
draft only exists after the user requested one. Superhuman (Auto Labels, Auto Drafts), Cora and
Inbox Zero do this work when mail arrives, so the user opens the inbox to labelled mail and a draft
that is ready to edit. Kinglet runs on the user's own agent subscription, so doing this unasked
has to be opt-in and has to stop when the subscription is running low.

## What Changes

- Two settings, both off by default: `assistant.autoTriage` triages new Imbox mail when it
  arrives; `assistant.autoDraft` puts mail that triage labels `reply` in Reply Later and drafts a
  reply for it. Drafting needs triage, so it only works while both are on.
- A usage guard: automation pauses while a usage window of the agent is at 90% or more, or is more
  than 10 points ahead of its pace. Unknown usage does not pause.
- Triage looks up stored labels inside its lock, so smart notifications and automatic triage never
  spend two turns on the same message.
- The Assistant section in Settings gets an Automation block with the two switches, the token
  note and a line that says when automation is paused and why.

## Capabilities

### New Capabilities

- `assistant-automation`: what the assistant does unasked when mail arrives, and when it pauses.

### Modified Capabilities

- `server-settings`: the assistant settings hold `autoTriage` and `autoDraft`.
- `settings`: the Assistant section gets the Automation block.

## Non-goals

- Triaging the backlog: automation handles mail that arrives while it is on, not older mail.
- Catching up on mail that arrived while paused; the manual triage run covers that.
- Sending anything, archiving, or any action other than labelling and drafting.
- A budget the user can tune.

## Impact

- `packages/contracts`: `autoTriage` and `autoDraft` in the assistant settings; `automationPause`
  in `usage.ts`.
- `apps/server`: `agents/MailAutomation.ts`, added to `agentLayer`; `MailTriage.labelsFor` checks
  stored labels under its lock.
- `apps/web`: Automation block in `AssistantSection`.
