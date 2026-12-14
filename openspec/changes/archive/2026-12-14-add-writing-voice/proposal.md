## Why

Reply drafts are written from the conversation alone, so they sound like the agent: the built-in
prompt can only say "match the tone of the last message". Shortwave (Ghostwriter), Superhuman, Cora
and Inbox Zero draft in the user's own voice, learned from the mail they sent. A draft that already
sounds right needs less editing, which is the point of drafting.

## What Changes

- A setting `assistant.writingStyle`: a short style guide of at most 2000 characters, empty by
  default, that the user can edit like any text.
- "Learn from sent mail": one tool-less agent turn reads the user's own text from their latest sent
  messages and answers with a style guide. The result fills the text field; nothing is stored
  until the user saves it.
- Reply drafts and assistant conversations get the saved style in their system prompt. Triage and
  sender suggestions do not, because they write no mail.
- The Assistant section in Settings gets a "Writing style" field with the Learn button.

## Capabilities

### New Capabilities

- `writing-style`: learning a style guide from sent mail and applying it where the agent writes
  mail for the user.

### Modified Capabilities

- `server-settings`: the assistant settings hold `writingStyle`.
- `settings`: the Assistant section gets the writing-style field.
- `reply-later`: AI reply drafts follow the saved writing style.

## Non-goals

- A style per account, per recipient or per language.
- Relearning automatically when new mail is sent.
- Drafting automatically (next change).

## Impact

- `packages/contracts`: `ASSISTANT_WRITING_STYLE_MAX`, `writingStyle` in the assistant settings,
  `writingStyle.learn` RPC with `WritingStyleError`.
- `apps/server`: `agents/WritingStyle.ts`, `agents/writingStylePrompt.ts`, `withWritingStyle` in
  `agents/prompts.ts`, used by `ReplyDrafts` and `AgentThreads`.
- `apps/web`: the Assistant section becomes two text forms sharing one component.
