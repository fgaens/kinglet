## Context

- `MailAutomation.check` runs after each change in an inbox. It finds new mail with positions kept in
  memory since the server started, so mail that arrives while Kinglet is closed is never seen, and it
  drops mail while the usage guard pauses.
- `MailTriage.labelsFor` labels what has no label yet, in one tool-less turn. `Notifier` calls it too
  under the `smart` policy, and whoever comes second finds the stored labels.
- `recoverInterrupted` sets busy conversations to idle at startup. A rule run stays busy while the
  server shuts down, and `MailRules` starts the queue of each rule conversation that was busy; the
  run that was cut off is not repeated.

## Goals / Non-Goals

**Goals:** no extra turn to match rules, and no mail lost between closing and opening Kinglet.

**Non-Goals:** exactly-once handling. A run that starts again may look at a message twice.

## Decisions

### The triage turn picks the rule

`triagePrompt` gains the rules that run on new mail (id, name and prompt) when there are any, and each
answer an optional `rule`. The turn has no tools, so a mail can at most be given to the wrong rule,
and the run that follows is limited to that mail. Each email lists the rules that cover its account;
the answer may name a rule by id or by its exact name, and any other answer counts as no rule.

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

Each sync of an inbox sets a missing position to its newest stored message, so a new account, the
migration and a renumbered folder all start there without a separate step. The 7 days count from each
message's date, because Kinglet keeps no arrival time.

Checks run on new mail as today, once per account after its first sync since the server started, and
every 10 minutes.

### A scope can be a list of messages

`RuleScope` becomes `RuleFolderScope` (`{ mailboxIds, since }`) or `RuleMessageScope`
(`{ messageIds }`, 1 to 40 messages). `rules.run` keeps taking a folder scope only: only the server
starts runs on messages. The checks in the tools stay the same and refuse a change outside the run's
messages with their own reason.

### Runs on new mail wait in the queue

A run on new mail always goes through its rule's queue. The first queued run only starts while the
conversation's agent is not paused by the usage guard; otherwise it stays first in the queue, and
each check of automation starts held runs again while automatic triage is on. When the conversation's
agent is signed out, the run continues with an available one and the conversation says so, as a
waiting run on folders does. A failed run, like a finished one, lets the next waiting run start.

### Starting again after a restart

`add-mail-rules` keeps a rule run busy while the server shuts down, so `recoverInterrupted` finds
it, and starts the queue of that conversation at the next start. When the conversation's last user
message is a run, this change first puts that run back at the head of the queue, without the messages
that are gone or in Trash. The one start that follows repeats it and then goes on with the queue, so
nothing starts twice. Stopping sets the conversation to idle, so a stopped run is not repeated. This
applies to runs on folders too.

The conversation shows "Kinglet was closed during this run, so it starts again." and the run is
recorded again as a new user message; when none of its messages is left, it says that the run did
not start again.

## Risks / Trade-offs

- [Every arrival from The Feed and Paper Trail now takes part in a turn] → only while a rule runs on
  new mail, and several arrivals in one sync share a turn.
- [Opening Kinglet after a week starts several turns] → the guard is checked before each, and 7 days
  is the limit.
- [A failed run leaves its mail unhandled] → the failure notification names the rule, and Retry
  repeats it. When another run waits, that one starts at once instead: the conversation shows the
  error, but no notification does.

## Migration Plan

Two nullable columns. After the update the position starts at the newest message, so no old mail is
triaged.
