## MODIFIED Requirements

### Requirement: AI reply drafts
The user SHALL be able to request an AI draft for one entry or for all listed entries without a
pending or ready draft. Drafts SHALL be produced one at a time in the background with the chosen
agent through a tool-less turn that declines every approval, from the target's text and up to five
earlier messages of the conversation. Each entry SHALL report its draft as `pending`, `ready` with
the Markdown text, or `failed` with the error, and the UI SHALL show the overall progress. A ready
draft SHALL only prefill the composer; it SHALL never be sent without the user pressing Send.
Drafting SHALL NOT mark any message as read. Drafts that have not started SHALL be dropped when the
entry leaves the pile or the user exits Focus & Reply. When the server starts, it SHALL queue every
pending draft again with its agent; automatic drafts SHALL pass the usage guard again.

#### Scenario: Draft ready
- **WHEN** the user requests a draft and the agent answers "Thanks, Friday works."
- **THEN** the entry's draft becomes `ready` with that text and nothing is sent

#### Scenario: Draft fails
- **WHEN** the agent turn ends with an error
- **THEN** the entry's draft is `failed` with that error and the user can try again

#### Scenario: Draft all
- **WHEN** the pile holds three entries, one with a ready draft, and the user chooses Draft all
- **THEN** two drafts become `pending` and are drafted one after the other

#### Scenario: Drafting leaves mail unread
- **WHEN** the user drafts a reply to an unread conversation
- **THEN** the conversation is still unread locally and on the server

#### Scenario: Exit cancels queued drafts
- **WHEN** Draft all queued three drafts, the first is being written and the user exits Focus & Reply
- **THEN** the first draft finishes and the other two are dropped without running

#### Scenario: Use a draft
- **WHEN** Focus & Reply shows a conversation with a ready draft
- **THEN** the composer body starts with the draft followed by the quoted original, and the user
  can edit it before sending

#### Scenario: Restart with a pending draft
- **WHEN** the server restarts while an automatic draft for "Lunch on Friday?" is pending
- **THEN** the draft is written after the restart, unless the usage guard pauses it

#### Scenario: Restart while paused
- **WHEN** the server restarts with a pending automatic draft and the weekly window is at 92%
- **THEN** the entry stays in Reply Later without a draft and no draft turn starts
