## Context

`assistant.instructions` already reaches every agent turn through `withInstructions`. Folders carry a
role (`sent`), and `MailSync.withConnection` gives access to an account's mail connection. One-shot
agent turns run through `OneShotTurns.run` without tools.

## Goals / Non-Goals

**Goals:** drafts that sound like the user, at the cost of one learning turn and a few hundred
tokens per draft; a style the user can read and correct.

**Non-Goals:** fine-grained styles, automatic relearning, sending sent mail anywhere but the
user's own agent.

## Decisions

### The style is plain text in the settings

A style guide the user can read and edit beats an opaque profile: when a draft is off, they fix
one bullet. It lives next to the instructions in `assistant.writingStyle` (max 2000 characters) and
reuses the settings file, patch RPC and change stream.

### Learning returns text, saving is separate

`writingStyle.learn` returns `{ style, samples }` and stores nothing. The client puts the text in
the field as an unsaved edit, so the user reviews what a model derived from their mail before any
draft uses it, and Save stays the only way a style gets stored.

### Samples: the user's own words from the newest sent mail

Only the inbox is synced by default; Sent is synced once a feature needs it. Learning therefore
reads from the mail server directly: per folder with role `sent` it fetches the 40 newest headers
and their sources over the account's connection, keeps the 40 newest overall and parses them. Nothing
is written to the local store and no flag changes. It keeps only the user's own text: quoted lines
(`>`), everything from a reply header ("On … wrote:", "Op … schreef …:", "-----Original
Message-----", an Outlook `From:`/`Sent:` block) and the signature after `-- ` are dropped. Texts
shorter than 40 characters are skipped, each sample is cut at 1200 characters and at most 20
samples are sent. No sample means a `noSamples` error, or `failed` with the mail error when a
folder could not be read, and no agent turn.

### Where the style applies

`withWritingStyle(prompt, style)` adds a `<writing_style>` block saying it describes how the user
writes and takes precedence over the built-in tone and sign-off guidance, not over the format
rules. `ReplyDrafts` and `AgentThreads` use it; standing instructions are added after it, so an
explicit instruction ("sign off with my first name only") wins over the learned style. Triage and
sender suggestions answer with JSON and never write mail, so they skip the style and its tokens.

### One form component for both texts

The instructions form becomes `TextSettingForm` (label, note, limit, saved text, save callback,
optional generate action). The writing-style field passes the Learn action; the instructions
field keeps its behaviour and tests.

## Risks / Trade-offs

- The style guide may quote personal phrases from sent mail → the prompt asks for style only, no
  recipient names or addresses, and the user reviews the text before saving.
- Learning fetches up to 40 messages per sent folder → one batch per folder, a failing account
  is skipped; it runs once on request.
- Quote stripping is heuristic → leftover quoted text only dilutes the samples; the user edits the
  result.
