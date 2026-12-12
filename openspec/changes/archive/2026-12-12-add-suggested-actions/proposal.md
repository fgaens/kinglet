## Why

An empty prompt box makes users invent what to ask. T3 Code shows suggested next prompts in an
empty composer (pingdotgg/t3code#51586). nai can do better because it knows the open email.

## What Changes

- Suggested actions computed from the open message: Summarize, Draft a reply (not for no-reply
  senders), To-dos and dates (when the text mentions dates or deadlines), Translate (when the
  text is mostly non-English script) — or inbox-wide suggestions when no message is open.
- A row of suggestion chips in the reader under the message header and above the assistant's
  new-conversation composer. One click starts a thread with the default agent, asking before
  acting, about the open message when there is one.

## Capabilities

### New Capabilities

- `assistant-suggestions`: context-aware suggested prompts.

### Modified Capabilities

None.

## Impact

- New pure helper `suggestedPrompts` in contracts; web reader and assistant panel.
