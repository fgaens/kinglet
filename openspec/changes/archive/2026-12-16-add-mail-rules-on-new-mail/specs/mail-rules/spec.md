## ADDED Requirements

### Requirement: Rules on new mail
While automatic triage is on, the server SHALL let the agent pick, for each unread message that newly
arrived in an inbox, at most one of the rules that run on new mail and cover its account, from each
rule's name and prompt and the message's sender, subject, date and snippet. Mail in The Feed and Paper
Trail and mail from first-time senders SHALL be included; mail of denied senders and of muted
conversations SHALL NOT. Each picked rule SHALL then run once on exactly the messages it got, with
the limits of any run. An answer that names an unknown rule SHALL count as no rule.

#### Scenario: A rule applies
- **WHEN** "Your account has been deleted" arrives and "Account deletion replies" runs on new mail
- **THEN** that rule runs on this message, and the message is labelled in the same turn

#### Scenario: No rule applies
- **WHEN** a colleague writes "Lunch on Friday?"
- **THEN** the message is labelled and no rule runs

#### Scenario: Newsletter in The Feed
- **WHEN** a newsletter arrives from a sender in The Feed and "Newsletters" runs on new mail
- **THEN** "Newsletters" runs on it, and the message gets no label

#### Scenario: First-time sender
- **WHEN** a privacy team answers from an address that is still pending in the Screener
- **THEN** "Account deletion replies" runs on it, and the sender stays pending unless the rule
  screens them

#### Scenario: Two rules would fit
- **WHEN** a shop's newsletter fits both "Newsletters" and "Shops"
- **THEN** only the rule the agent picked runs on it

#### Scenario: Only its own message
- **WHEN** a run on one new newsletter tries to delete another message of that sender
- **THEN** the tool reports that the message is not part of this run and it stays

#### Scenario: Triage is off
- **WHEN** automatic triage is off and a newsletter arrives
- **THEN** no agent turn starts and no rule runs

### Requirement: A run that was cut off starts again
When the server starts, a run that was going on when it stopped SHALL start again on those of its
messages that still exist outside Trash, followed by the runs that were waiting. This SHALL include a
run whose agent stopped because of the signal that closes Kinglet. A run the user stopped SHALL NOT
start again.

#### Scenario: Kinglet was closed
- **WHEN** the user quits Kinglet after a run moved 3 of its 5 messages to Trash, and opens it again
- **THEN** the run starts again on the other 2

#### Scenario: Stopped by the user
- **WHEN** the user stopped a run and then restarts Kinglet
- **THEN** that run does not start again

#### Scenario: Closed from the terminal
- **WHEN** the user presses Ctrl+C in `pnpm dev` during a run and the agent exits before the server
- **THEN** the run starts again at the next start

## MODIFIED Requirements

### Requirement: Run a rule on folders
`rules.run` SHALL start a run of a rule on one or more folders, for mail dated on or after a start
date. Every folder SHALL belong to an account the rule covers. Before the agent starts, the server
SHALL sync each folder and load its older mail back to the start date; when that fails, the run
SHALL NOT start and the call SHALL say which folder failed. The run SHALL start with the rule as it
is once loading is done; when the rule was deleted or no longer covers a folder's account by then,
the call SHALL fail and no conversation SHALL be created or changed. A run started while the rule is
busy SHALL wait for its turn. A waiting run SHALL start when the turn before it ends, also when that
turn failed, but not after the user stopped it: waiting runs then stay until the user sends or
removes them. When the conversation's agent is no longer signed in, a waiting run SHALL continue with
a signed-in agent and the conversation SHALL say so. When Kinglet was closed during a run, that run
SHALL start again once Kinglet runs again, before the waiting runs, and the conversation SHALL say
so. A waiting run SHALL NOT start when, by then, one of its folders no longer exists or the rule no
longer covers its account; the conversation SHALL say why.

#### Scenario: Run over an archive
- **WHEN** the user runs "Newsletters" on the iCloud Archive from 1 January and the folder was never
  opened
- **THEN** Kinglet loads the Archive back to 1 January and the agent then gets the rule's prompt, the
  folder and the start date

#### Scenario: Busy
- **WHEN** "Newsletters" is running and the user starts it on another folder
- **THEN** the second run waits and starts when the first one ends

#### Scenario: Run fails
- **WHEN** a run of "Newsletters" fails while another run of it waits
- **THEN** the conversation shows the error, a notification names "Newsletters" and the waiting run
  starts

#### Scenario: Stopped
- **WHEN** the user stops a run of "Newsletters" while another run of it waits
- **THEN** the waiting run stays until the user sends or removes it

#### Scenario: Agent signed out
- **WHEN** a run waits in a conversation with Claude, Claude is signed out and Codex is signed in
- **THEN** the run starts with Codex and the conversation says "Continued with Codex"

#### Scenario: Kinglet closed
- **WHEN** Kinglet is closed during a run of "Newsletters" while another run of it waits
- **THEN** once Kinglet runs again the conversation says "Kinglet was closed during this run, so it
  starts again.", the run starts again and the waiting run follows

#### Scenario: Rule changed while loading
- **WHEN** the user renames "Newsletters" to "Mailing lists" while Kinglet loads the Archive for a run
- **THEN** the run starts in the conversation "Mailing lists"

#### Scenario: Rule deleted while loading
- **WHEN** the user deletes "Newsletters" while Kinglet loads the Archive for a run
- **THEN** the call fails, no conversation is created and no agent turn starts

#### Scenario: Folder fails
- **WHEN** the mail server cannot be reached while loading the Archive
- **THEN** the call fails, names the Archive and no agent turn starts

#### Scenario: Account not covered
- **WHEN** a rule only covers the iCloud account and the user starts it on a Gmail folder
- **THEN** the call fails and no agent turn starts
