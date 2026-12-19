## Purpose

Decides when newly arrived mail appears in the Inbox, its counts and alerts, from the actual
outcome of its automation, within a bounded wait and across restarts.

## ADDED Requirements

### Requirement: Arrival records

The server SHALL record a message as an arrival when its inbox was synced before with the same
UIDVALIDITY and its UID is at or above the next UID the previous sync pass reported, in the same
transaction that stores its headers. It SHALL NOT record messages of an account's first sync, of
an inbox whose UIDVALIDITY changed, of older history loaded for the user or a rule, or of a search.
The record SHALL be kept when the message is moved or deleted, and removed with its account or 30
days after its processing and alert are final.

#### Scenario: New mail
- **WHEN** "Lunch on Friday?" from Jane Doe arrives in the synced iCloud inbox
- **THEN** one arrival is recorded in the commit that makes the message visible to queries

#### Scenario: Inbox Zero
- **WHEN** the synced Gmail inbox is empty and "Lunch on Friday?" arrives
- **THEN** it is recorded as an arrival and announced like any new mail

#### Scenario: New account
- **WHEN** the user adds an account whose inbox holds 500 messages
- **THEN** no arrival is recorded

#### Scenario: Inbox rebuilt on the server
- **WHEN** the inbox's UIDVALIDITY changes and sync loads it anew
- **THEN** no arrival is recorded, and earlier pending arrivals of that inbox are released without
  an alert

#### Scenario: Moved by a rule
- **WHEN** a rule archives "This week in news" after it arrived
- **THEN** its arrival record still exists

### Requirement: Which arrivals wait

While automatic triage is on, an unread arrival SHALL wait for its automation when a rule that runs
on new mail covers its account or when the new-mail policy is `smart`. Every other arrival SHALL be
released when it is recorded. A waiting arrival SHALL be released without waiting for the
automation lock when no automation will move or label it: it is read, in a muted conversation, from
a denied sender, hidden by the Screener or from a sender whose destination is not the Inbox with no
covering rule on new mail, already handled by its Message-ID, older than 7 days, or not new to
automation. That check SHALL use only stored data and SHALL NOT start a Screener pass or an agent
turn. The same rules SHALL apply to every client.

#### Scenario: Triage off
- **WHEN** automatic triage is off and a newsletter arrives that the user's rule would archive
- **THEN** the newsletter is listed at once

#### Scenario: No rule, policy imbox
- **WHEN** automatic triage is on, no rule runs on new mail, the policy is `imbox` and mail arrives
- **THEN** it is listed and announced at once

#### Scenario: Read elsewhere
- **WHEN** a rule runs on new mail and a message arrives that was already read on the user's phone
- **THEN** it is released at once without an agent turn

#### Scenario: Muted while another account is busy
- **WHEN** a reply to a muted conversation arrives while another account's triage turn runs
- **THEN** it is released without waiting for that turn

### Requirement: Arrival states

Each arrival SHALL have a processing state `waiting`, `job` or `done`, a release that happens once
with reason `immediate`, `processed`, `deadline` or `reset`, and an alert `pending`, `announce` or
`quiet`. A `job` arrival SHALL keep the id of its run's job, and on `done` the job's outcome
`succeeded`, `failed`, `cancelled`, `skipped`, `unknown` or `expired`. States SHALL only move
forward: `waiting` to `job` or `done`, `job` to `done`, unreleased to released, `pending` to
`announce` or `quiet`. When two writers race for one arrival, the first SHALL win and the second
SHALL change nothing.

#### Scenario: Rule picked
- **WHEN** triage picks "Newsletters" for "This week in news"
- **THEN** its arrival is `job` with that run's job id until the run ends

#### Scenario: Release and admission race
- **WHEN** the arrival is released as not needing automation while a triage commit for it is in
  progress
- **THEN** the arrival stays released and `done`, and the run that the commit queued counts as a
  late result

#### Scenario: Waiting for the guard for a day
- **WHEN** a run on new mail has waited for the usage guard for 24 hours
- **THEN** its arrival is `done` with `expired`, and the run still starts once usage allows

### Requirement: Release

A waiting arrival SHALL be released when triage answered and no rule was picked, also when a reply
draft was queued, when its rule run ends with any outcome, or at its deadline, whichever comes
first. Released mail SHALL be listed according to its current state: mail no longer in its inbox
SHALL NOT be listed in it, and snoozed mail SHALL stay in Snoozed. Processing that ends after
release SHALL refresh or remove the row in every client within two seconds and SHALL NOT decide a
second alert.

#### Scenario: Rule archives a newsletter
- **WHEN** a rule on new mail archives "This week in news" 20 seconds after it arrived
- **THEN** the newsletter was never listed in the Inbox or counted as unread there and no alert was
  shown

#### Scenario: Reply mail
- **WHEN** "Lunch on Friday?" is labelled `reply`, no rule is picked and automatic drafting is on
- **THEN** it is listed and announced as soon as triage answers, and its draft appears in Reply
  Later when ready

#### Scenario: Two messages at once
- **WHEN** "This week in news" waits behind another run of its rule and "Lunch on Friday?" arrives
  in the same sync
- **THEN** "Lunch on Friday?" is listed and announced without waiting for the rule

#### Scenario: Stopped by the user
- **WHEN** the user stops the "Newsletters" run on a new message
- **THEN** the message is released with its current state and the run does not start again

### Requirement: Bounded wait

An arrival's deadline SHALL be 60 seconds after the host stored its headers, including any time
it waited in a queue. At the deadline the server SHALL release it, whatever automation, the agent
or the rule's conversation is doing, and SHALL record why it still waited, one of:

| Hold | Meaning |
| --- | --- |
| `noAgent` | no agent is signed in for triage or for the rule's conversation |
| `usageLimit` | the usage guard holds the triage turn or the rule run |
| `agentError` | the last triage turn for the account failed |
| `approval` | the rule's conversation waits for the user's approval or answer |
| `busy` | a triage turn, another run of the rule or the check is still going |

Processing SHALL continue after a deadline release.

#### Scenario: No agent
- **WHEN** no agent is signed in and a newsletter arrives that a rule on new mail would handle
- **THEN** it is listed 60 seconds after it was stored, with hold `noAgent`

#### Scenario: Usage paused
- **WHEN** the usage guard holds the "Newsletters" run of a new newsletter
- **THEN** the newsletter is listed after 60 seconds with hold `usageLimit`, and the rule still
  moves it once usage allows

#### Scenario: Waiting for approval
- **WHEN** the "Newsletters" conversation waits for the user to approve a message they typed there
  and a new newsletter's run is queued behind it
- **THEN** the newsletter is listed after 60 seconds with hold `approval`

#### Scenario: Late result
- **WHEN** a message was announced at its deadline and its rule archives it later
- **THEN** its row disappears from the Inbox and no second alert is shown

### Requirement: Processed Inbox

Unreleased arrivals SHALL NOT be listed or counted in the Inbox, The Feed, Paper Trail, a sender's
view or an account's inbox, including unread counts and sender bundles, and "Mark all as read"
SHALL NOT mark them. An inbox's unread count SHALL leave out mail that is unreleased or hidden by
the Screener, counting a message that is both once. A list of those scopes SHALL report how many
unreleased arrivals it hides, until when, and which of its listed messages are still being
processed with their hold. A client MAY ask a list to include unreleased arrivals. Search, Snoozed,
Reply Later, other folders, the agent's tools and rule runs SHALL see them. Processing SHALL NOT
mark mail read.

#### Scenario: Count
- **WHEN** the Gmail inbox has 5 unread messages, two of them pending and one of those also hidden
  by the Screener
- **THEN** the Gmail inbox shows 3 unread

#### Scenario: A release changes the count
- **WHEN** a pending question is released while the Gmail inbox shows 3 unread
- **THEN** every client shows 4 unread within two seconds

#### Scenario: Mark all as read
- **WHEN** one message is pending and the user marks all Inbox mail as read
- **THEN** the pending message stays unread

#### Scenario: Search
- **WHEN** the user searches for "Lunch" while "Lunch on Friday?" is pending
- **THEN** the search lists it

#### Scenario: Prefetch
- **WHEN** the server fetches the body of a pending message for triage
- **THEN** the message stays unread on the mail server

### Requirement: Sorting status

A list that hides unreleased arrivals SHALL show "Sorting N messages", followed by the hold's
explanation when one applies and by the time the last of them will appear, and a Show toggle that
lists them on that client only. Messages still being processed SHALL carry a badge with their hold,
or "Sorting" when nothing holds them, for at most 24 hours. Show SHALL NOT release mail or change an
alert.

#### Scenario: Sorting
- **WHEN** two messages are pending without a hold and the later one is due at 14:32
- **THEN** the Inbox shows "Sorting 2 messages · They appear by 14:32" with Show

#### Scenario: Paused
- **WHEN** one message is pending and the weekly window is at 92%
- **THEN** the Inbox shows "Sorting 1 message · Paused: Weekly limit is 92% used. They appear by
  14:32"

#### Scenario: Released by the deadline
- **WHEN** a newsletter was released by the deadline while its run waits for the usage guard
- **THEN** its row shows "Paused" until the run ends or 24 hours pass

#### Scenario: Show on one client
- **WHEN** the user presses Show on the Mac while a paired browser is open
- **THEN** the Mac lists the pending messages with a badge and the browser does not

### Requirement: Opening an alert

Opening a new-mail alert SHALL find the message where it is now, by its Message-ID in its account,
among the folders Kinglet syncs, first syncing the account's Archive, All Mail, Trash and Junk
folders when they were never opened. When a rule moved it, the client SHALL open it in its new
folder and say where and by which rule, for example "Moved to Archive by Newsletters"; when the
user moved it, the client SHALL say where without a rule. When it is in none of those folders, the
client SHALL say that it is no longer in Kinglet. This SHALL work for a device without the
`assistant` permission.

#### Scenario: Still in the Inbox
- **WHEN** the user clicks the alert for "Lunch on Friday?"
- **THEN** the reader shows that message

#### Scenario: Moved after the alert
- **WHEN** the user clicks the alert for a newsletter that "Newsletters" archived after it was
  announced
- **THEN** the reader shows it in the Archive with "Moved to Archive by Newsletters"

#### Scenario: Mail-only device
- **WHEN** a paired browser without `assistant` clicks that alert
- **THEN** it shows the same message and note

#### Scenario: Moved by the user
- **WHEN** the user archived "Lunch on Friday?" in another mail app and clicks its alert
- **THEN** the reader shows it in the Archive with "Moved to Archive"

#### Scenario: Gone
- **WHEN** the message was deleted for good before the user clicks its alert
- **THEN** the client says "This message is no longer in Kinglet"

### Requirement: Same result on every client

Every client, local or paired, SHALL get the same processed lists, counts, sorting status and
alert decisions from the host. A client that connects or reconnects SHALL get the current lists
and counts. No client SHALL be needed for an arrival to be processed or released.

#### Scenario: Paired browser
- **WHEN** a rule archives a new newsletter while a paired browser shows the Inbox
- **THEN** the browser never lists the newsletter, as on the host's own window

#### Scenario: Closed app
- **WHEN** no client is connected, a newsletter is archived by a rule and a question is released
- **THEN** opening the app later shows the question and not the newsletter, and no alert is
  replayed

### Requirement: Recovery at startup

At startup the server SHALL release arrivals whose deadline passed and decide alerts that were not
decided. It SHALL keep processing waiting arrivals without a second triage turn. It SHALL take the
recorded outcome of a run on new mail for its arrivals, keep waiting for a run that is still queued
or is being started again, and end an arrival whose run left neither a queue entry nor a run as
`unknown`.

#### Scenario: Down past the deadline
- **WHEN** the server stops with one pending arrival and starts 10 minutes later
- **THEN** the arrival is listed at startup and no alert is shown for it

#### Scenario: Run ended before the stop
- **WHEN** a newsletter's run succeeded and the server stopped before its arrival was updated
- **THEN** at startup the arrival is `done` with `succeeded` and is released

#### Scenario: Run cut off
- **WHEN** the server stopped during a newsletter's run
- **THEN** the arrival keeps waiting for the run, which starts again
