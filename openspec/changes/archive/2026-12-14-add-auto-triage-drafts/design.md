## Context

`Notifier` already finds newly arrived inbox mail with per-inbox UID watermarks and, under the
`smart` policy, calls `MailTriage.labelsFor`. `ReplyLater.add` and `ReplyDrafts.draft` put a
conversation in the pile and queue a draft. `AgentUsage.snapshot` holds each agent's usage windows,
and `usagePace` in the contracts turns a window into ahead/on/under pace.

## Goals / Non-Goals

**Goals:** labelled mail and ready drafts without asking, with a hard stop that protects the
user's own subscription.

**Non-Goals:** backlog processing, catch-up after a pause, any mail-changing action.

## Decisions

### A separate service next to the Notifier

`MailAutomation` listens to `MessagesChanged` and keeps its own watermarks, the same way the
Notifier does. Sharing the Notifier's arrival detection would tie two independent features to one
lock and one set of watermarks; the duplicated part is a watermark map and two store calls.

### Which mail

Unread mail that arrived in an inbox since the last check, from senders with destination Imbox,
not waiting in or denied by the Screener and not in a muted conversation: the mail triage already
covers. At most the 40 newest arrivals per check (the triage batch size) are labelled in one
turn, and at most 10 drafts are queued per check.

### Arrivals only

Turning the switch on triages nothing until mail arrives. Triage of older mail stays the manual
"Triage" run, so enabling automation can never start a long, expensive backlog job.

### The usage guard

`automationPause(windows, now)` returns a reason when a window is at 90% or more (the existing
"critical" tone) or `usagePace` says it is ahead (more than 10 points over the elapsed share). It
is checked once per arrival check, for the agent that will run the turns (the first available
one). No windows, or usage that could not be read, does not pause: the guard cannot protect what
it cannot see, and blocking on unknown usage would switch automation off for agents without a
usage probe. Mail that arrives while paused is skipped, not queued.

### One turn per message

`labelsFor` read the stored labels before taking the triage lock, so two callers asking for the
same new message both ran a turn. The lookup moves inside the lock; the second caller finds the
first one's labels.

### Drafts go through Reply Later

A `reply` label adds the conversation to Reply Later and queues a draft there, reusing the pile,
its staleness rule and its draft queue. A conversation that already has a pending draft is left
alone; a ready draft is replaced because a new message arrived.

## Risks / Trade-offs

- Triage can mislabel, which now also costs a draft turn → both switches are off by default, and
  a draft only prefills the composer.
- A burst of mail spends many turns → 40 labels in one turn and 10 drafts per check, plus the
  usage guard.
- The guard reads usage that is at most 10 minutes old → turns also report usage as they run, so
  it tightens during a burst.
