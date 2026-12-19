## ADDED Requirements

### Requirement: Suggested reply in the reader
When the opened message's conversation is in Reply later with a ready draft, the reader SHALL show
a **Suggested reply** card with the start of the draft, at most six lines, and **Review and send**,
in every layout. Review and send SHALL open compose as a reply to the entry's reply target with the
draft followed by the quoted original, as Focus & Reply does, and SHALL NOT send. A pending draft
SHALL show "Drafting…" without the button, a stale draft SHALL be marked "(older)", and a failed
or missing draft SHALL show no card.

#### Scenario: Draft ready
- **WHEN** the user opens "Lunch on Friday?" whose conversation has the ready draft "Friday works,
  see you at noon."
- **THEN** the reader shows Suggested reply with that text and Review and send

#### Scenario: Review and send
- **WHEN** the user presses Review and send
- **THEN** compose opens as a reply to Jane with the draft above the quoted original, and nothing
  is sent until the user presses Send

#### Scenario: Drafting
- **WHEN** the draft for the conversation is still pending
- **THEN** the card says "Drafting…" and offers no button

#### Scenario: No draft
- **WHEN** the conversation is not in Reply later, or its draft failed
- **THEN** no card is shown

#### Scenario: Older draft
- **WHEN** a newer message arrived in the conversation after its draft was written
- **THEN** the card marks the draft "(older)"
