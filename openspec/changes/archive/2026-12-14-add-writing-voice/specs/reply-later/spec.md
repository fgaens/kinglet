## ADDED Requirements

### Requirement: Drafts in the user's writing style
AI reply drafts SHALL be requested with the saved writing style in the system prompt, read when the
draft is generated.

#### Scenario: Style saved before drafting
- **WHEN** the user saves the style "- Short, no greeting" and then requests a draft
- **THEN** the drafting turn's system prompt holds that style
