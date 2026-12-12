## Why

A busy inbox hides the few messages that need the user. nai already runs Claude and Codex
locally, so it can label the inbox without sending mail to another third-party service.

## What Changes

- A "Triage" action on inbox views runs one non-interactive turn with the first available agent
  over the newest untriaged inbox messages (sender, subject, date, snippet) and stores one label
  per message: Needs reply, To do, FYI, Updates or Promotions, with a short reason.
- The agent gets no tools and no mail access; it only answers with JSON, which the server
  validates. Unknown ids and categories are dropped.
- Labels show as a small badge in the message list; filter chips narrow the list to one label.

## Capabilities

### New Capabilities

- `mail-triage`: agent-assigned triage labels for inbox messages.

### Modified Capabilities

None.

## Impact

- Migration `0004_triage` with table `message_triage`.
- New service `MailTriage`, RPCs `triage.list` and `triage.run`, mail event `TriageChanged`.
- Web message list badges, filter chips and a Triage button.
