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
its turn completed, whether or not the answer was usable, so one bad answer cannot loop. A turn that
failed (an agent error, a crash, the network, a usage limit or the 3-minute timeout, or a turn that
reported an error and gave no usable answer) holds the batch like the guard does, and the next check
tries again. After 3 failed turns at the same position it moves past; the count is kept in memory and
may start again after a restart. It stays where it is while the guard pauses, without an agent, and
while Kinglet is closed. It is cleared with the folder's messages when the server renumbers them, and
then starts at the newest message. Every move only applies while the position and UIDVALIDITY are
still the ones the check read, so a renumber during a triage turn keeps the reset position.

While automatic triage is off the position follows the newest stored message. A sync can lag behind
the server, after an expired token or just after Kinglet started, so turning automatic triage on
clears the positions and starts a sync; that sync sets them to its newest message. Mail that reached
the server while triage was off is left alone even when Kinglet had not synced it yet, and so is mail
that arrives while that first sync runs.

Each sync of an inbox sets a missing position to its newest stored message, so a new account, the
migration, a renumbered folder and switching triage on all start there without a separate step. The 7 days count from each
message's date, because Kinglet keeps no arrival time.

Checks run on new mail as today, once per account after its first sync since the server started, and
every 10 minutes. The drafts of one check are queued after its turns, at most 10 and the newest, also
when the check catches up on more than one batch.

### Handled mail is remembered by Message-ID

Moving a message gives it a new UID and a new id, so mail that a rule archived and the user or the
Screener's allow moves back to the Inbox would look new and be labelled, drafted and handled by the
rule again. `automation_handled(account_id, message_id_header, handled_at)` records the Message-ID of
each message in a batch whose turn completed, and a check skips inbox mail with a recorded Message-ID
of its account. Entries older than 30 days are removed when new ones are added. Mail without a
Message-ID is not recorded and behaves as before.

### A scope can be a list of messages

`RuleScope` becomes `RuleFolderScope` (`{ mailboxIds, since }`) or `RuleMessageScope`
(`{ messageIds }`, 1 to 40 messages). `rules.run` keeps taking a folder scope only: only the server
starts runs on messages. The checks in the tools stay the same and refuse a change outside the run's
messages with their own reason.

### Runs on new mail wait in the queue

A run on new mail always goes through its rule's queue. It only starts while the conversation's agent
is not paused by the usage guard. While it is paused, runs on new mail keep their place and their
order, and a run the user started or a message the user typed behind them starts first. Each check of
automation starts held runs again, also while automatic triage is off, so runs that were held when the
user turned it off still start once usage allows. When the conversation's agent is signed out, the
run continues with an available one and the conversation says so, as a waiting run on folders does. A
failed run, like a finished one, lets the next waiting run start. The conversation then never reaches
the error status that `Notifier` watches, so `AgentThreads` publishes the failure itself and
`Notifier` announces it under the rule's name.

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

Ctrl+C in `pnpm dev` or a macOS logout signals the whole process group, so the agent CLI can die
before the server's finalizer marks it as closing, and the run would end as failed. `ShutdownSignal`
marks the server as closing as soon as SIGINT or SIGTERM arrives, and a run turn that fails after
that is treated like one that was interrupted. Only `main.ts` installs the listeners, because a
listener replaces Node's default exit in a process that has no other one, such as a test worker.

## Risks / Trade-offs

- [Every arrival from The Feed and Paper Trail now takes part in a turn] → only while a rule runs on
  new mail, and several arrivals in one sync share a turn.
- [Opening Kinglet after a week starts several turns] → the guard is checked before each, and 7 days
  is the limit.
- [A failed run leaves its mail unhandled] → the failure notification names the rule, and Retry
  repeats it. When another run waits, that one starts at once, and the notification still names the
  rule.
- [Mail that arrives while the sync after switching triage on runs is left alone] → the window is one
  sync; the manual Triage button covers it.

## Migration Plan

Two nullable columns and the `automation_handled` table, all in `0022_rule_automation`. After the
update the position starts at the newest message, so no old mail is triaged.
