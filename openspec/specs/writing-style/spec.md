# writing-style Specification

## Purpose
Defines how Kinglet learns the user's writing style from mail they sent and where the saved style
is added to agent prompts.

## Requirements

### Requirement: Learn from sent mail
The server SHALL offer `writingStyle.learn`, which takes the user's own text from the newest sent
messages of all accounts and asks the chosen agent, in one tool-less turn, for a style guide. It
SHALL read the 40 newest messages of each folder with role `sent` from the mail server, whether or
not that folder is synced locally, skip messages over 256 kB so attachments are not downloaded, keep the 40 newest overall, drop quoted lines, everything from a
reply header on and the signature after `-- `, skip texts shorter than 40 characters, cut each
sample at 1200 characters and send at most 20 samples. It SHALL return the style guide, cut to 2000
characters, and the number of samples, and SHALL NOT store the style or the messages or mark any
message as read.

#### Scenario: Learned
- **WHEN** Sent holds three messages written by the user and the agent answers "- Writes in Dutch"
- **THEN** `writingStyle.learn` returns that text with `samples` 3 and `assistant.writingStyle`
  is unchanged

#### Scenario: Quoted text is left out
- **WHEN** a sent reply holds "Friday works for me, see you at the usual place then." followed by
  "On 1 Jan 2026, Jane Doe wrote:" and the quoted original
- **THEN** the agent only gets the text before that line

#### Scenario: Nothing to learn from
- **WHEN** no sent message holds 40 characters of the user's own text
- **THEN** the call fails with reason `noSamples` and no agent turn starts

#### Scenario: Sent cannot be read
- **WHEN** reading Sent fails with "Could not fetch" and no other account yields a sample
- **THEN** the call fails with reason `failed` and that message, and no agent turn starts

#### Scenario: Agent not available
- **WHEN** the chosen agent is not signed in
- **THEN** the call fails with reason `unavailable`

#### Scenario: Empty answer
- **WHEN** the agent answers with no text
- **THEN** the call fails with reason `invalidAnswer`

### Requirement: Style where the agent writes mail
The server SHALL add a non-empty `assistant.writingStyle` to the system prompt of reply drafts and
assistant conversations, inside `<writing_style>` tags after the built-in prompt and before the
standing instructions, introduced as the user's own writing style that takes precedence over the
built-in tone and sign-off guidance. Triage and sender suggestions SHALL NOT get the style. An
empty or whitespace-only style SHALL leave the prompts unchanged.

#### Scenario: Reply draft
- **WHEN** the style is "- Signs off with Groeten" and the user requests a reply draft
- **THEN** the drafting turn's system prompt holds the built-in drafting prompt followed by
  `<writing_style>` with that text

#### Scenario: Instructions come last
- **WHEN** both a style and standing instructions are saved and the user messages the assistant
- **THEN** the system prompt holds the built-in prompt, then `<writing_style>`, then
  `<user_instructions>`

#### Scenario: Triage
- **WHEN** a style is saved and triage runs
- **THEN** the triage turn's system prompt holds no `<writing_style>`

#### Scenario: No style
- **WHEN** no style is saved and the user requests a reply draft
- **THEN** the drafting turn's system prompt equals the built-in drafting prompt
