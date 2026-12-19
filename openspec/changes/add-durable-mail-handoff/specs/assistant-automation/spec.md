## ADDED Requirements

### Requirement: Selected work survives a restart
After a triage turn on new mail, the server SHALL commit in one transaction: the automation cursor,
the handled Message-IDs, a queue entry with a new job id for each picked rule run, and Reply Later
with a pending draft for each automatic reply draft, at most the 10 newest of a check. If the inbox was renumbered or the cursor moved
meanwhile, it SHALL commit nothing and plan again. The server SHALL store the rule the agent picked
for every message it asked about, also for mail that gets no label, so that planning again after a
crash or a rollback asks the agent nothing it already answered. A picked rule that no longer
exists at the commit SHALL count as no rule. A failure to queue a run SHALL leave the batch
uncommitted for the next check, not handled without its run.

#### Scenario: Crash after rule selection
- **WHEN** the triage turn picked "Newsletters" for a newsletter from a sender in The Feed and the
  server stops before the commit
- **THEN** after restart no new triage turn runs and "Newsletters" runs once on the newsletter

#### Scenario: Crash after the commit
- **WHEN** the server stops right after the commit and before the run or the draft started
- **THEN** after restart the run is in the rule's queue once and starts, and the draft is written

#### Scenario: Renumbered before the commit
- **WHEN** the mail server renumbers the inbox while a triage turn runs
- **THEN** no run or draft is committed for that turn, and mail that arrives afterwards is still
  triaged

#### Scenario: Rule deleted meanwhile
- **WHEN** the user deletes "Newsletters" after the triage turn picked it and before the commit
- **THEN** the newsletter counts as handled and no run is queued

### Requirement: Automation per account
The server SHALL check each account's new mail separately, so that one account's check does not
wait for another account's check. It SHALL still run at most one triage turn at a time across all
accounts and manual triage runs, so an account's new mail MAY wait for one triage turn of another
account.

#### Scenario: Two accounts
- **WHEN** a check of the iCloud account runs its second triage turn and mail arrives in Gmail
- **THEN** Gmail's check starts as soon as the current turn ends, without waiting for iCloud's
  remaining turns

#### Scenario: Turned on
- **WHEN** the user turns automatic triage on while two accounts are being checked
- **THEN** both cursors are reset after their checks and only mail that arrives afterwards is
  triaged
