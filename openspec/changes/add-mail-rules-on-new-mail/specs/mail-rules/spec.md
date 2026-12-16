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
messages that still exist outside Trash, followed by the runs that were waiting. A run the user
stopped SHALL NOT start again.

#### Scenario: Kinglet was closed
- **WHEN** the user quits Kinglet after a run moved 3 of its 5 messages to Trash, and opens it again
- **THEN** the run starts again on the other 2

#### Scenario: Stopped by the user
- **WHEN** the user stopped a run and then restarts Kinglet
- **THEN** that run does not start again
