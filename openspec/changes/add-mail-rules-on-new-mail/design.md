## Context

- `MailAutomation.check` runs after each change in an inbox. It finds new mail with positions kept in
  memory since the server started, so mail that arrives while Kinglet is closed is never seen, and it
  drops mail while the usage guard pauses.
- `MailTriage.labelsFor` labels what has no label yet, in one tool-less turn. `Notifier` calls it too
  under the `smart` policy, and whoever comes second finds the stored labels.
- `recoverInterrupted` sets busy conversations to idle at startup. Queued messages stay, but nothing
  starts them.

## Goals / Non-Goals

**Goals:** no extra turn to match rules, and no mail lost between closing and opening Kinglet.

**Non-Goals:** exactly-once handling. A run that starts again may look at a message twice.

## Decisions

### The triage turn picks the rule

`triagePrompt` gains the rules that run on new mail (id, name and prompt) when there are any, and each
answer an optional `rule`. The turn has no tools, so a mail can at most be given to the wrong rule,
and the run that follows is limited to that mail.

One rule per message, because two runs on the same message would race: one deletes what the other
wants to archive.

### The rule is stored next to the label

`Notifier` may be the one that starts the turn, so its answer must reach `MailAutomation`.
`message_triage.rule_id` is `NULL` when the rules were never considered, for example after the manual
Triage button, and empty when none applied. Automation asks again only for `NULL`, and then keeps the
existing label. Mail outside the Inbox destination gets no label: its answer goes straight to the run
and is not stored.

### The position is stored per inbox

`mailboxes.automation_uid` holds the last message automation is done with. It moves past a batch when
its turn ended, whether or not the answer was usable, so one bad answer cannot loop. It stays where it
is while the guard pauses, without an agent, and while Kinglet is closed. While automatic triage is
off it follows the newest message, so turning it on leaves older mail alone. It is cleared with the
folder's messages when the server renumbers them, and then starts at the newest message.

Checks run on new mail as today, at startup after the first sync, and every 10 minutes while mail is
held back.

### A scope can be a list of messages

`RuleScope` becomes `{ mailboxIds, since }` or `{ messageIds }`; the checks in the tools stay the same.

### Starting again after a restart

A conversation whose last user message is a run and that was busy at shutdown is recognised in
`recoverInterrupted`. `MailRules` then repeats that run without the messages that are gone or in
Trash, and the queue follows as usual. Stopping sets the conversation to idle, so a stopped run is not
repeated. This applies to runs on folders too.

## Risks / Trade-offs

- [Every arrival from The Feed and Paper Trail now takes part in a turn] → only while a rule runs on
  new mail, and several arrivals in one sync share a turn.
- [Opening Kinglet after a week starts several turns] → the guard is checked before each, and 7 days
  is the limit.
- [A failed run leaves its mail unhandled] → the failure notification names the rule, and Retry
  repeats it.

## Migration Plan

Two nullable columns. After the update the position starts at the newest message, so no old mail is
triaged.
