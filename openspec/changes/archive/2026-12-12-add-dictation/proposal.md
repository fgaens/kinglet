## Why

Typing a mail or a question for the assistant is slow on a phone or away from the keyboard.
Browsers that support speech recognition can turn speech into text in the field the user is
writing in.

## What Changes

- A microphone button in the compose dialog and in the assistant composer starts dictation;
  pressing it again stops.
- Recognised text is inserted at the cursor, with a space before it when needed and a capital
  letter at the start of a sentence; words still being recognised show as a faint preview.
- The button is hidden in browsers without speech recognition (Firefox).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `mail-compose`: dictate the message body.
- `assistant-threads`: dictate a message to the assistant.

## Impact

- Web only: `insertDictation` helper with tests, `useDictation` hook, microphone buttons.
