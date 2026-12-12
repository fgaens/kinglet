## Why

Listening to an email or an assistant reply helps when the user is away from the screen or
prefers audio. Browsers ship speech synthesis, so this needs no service or key.

## What Changes

- The reader gets "Read aloud" (shortcut `v`): it reads the sender, the subject and the body.
  Pressing it again, or opening another message, stops.
- Each finished assistant reply gets a speaker button that reads it without Markdown syntax.
- Text is read in chunks of whole sentences, because Chrome stops long utterances.

Dictation (speech to text) is a separate change.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `mail-reading`: read a message aloud.
- `assistant-threads`: read an assistant reply aloud.

## Impact

- Contracts: `speakableText`, `speechChunks`, `emailSpeech`.
- Web: speech helper on `speechSynthesis`, reader button and shortcut, reply speaker button.
  No server change.
