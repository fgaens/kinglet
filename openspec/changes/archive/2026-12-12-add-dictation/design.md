## Decisions

### Browser speech recognition

`SpeechRecognition` (prefixed `webkitSpeechRecognition` in Chrome and Safari) runs with
`continuous` and `interimResults` in the browser's language. It needs no key, but Chrome sends
the audio to Google's speech service and Safari to Apple's; the button's tooltip says so. Firefox
has no implementation, so the button is hidden there.

### Inserting text

`insertDictation(value, caret, transcript)` returns the new value and caret:

| Before the caret | Inserted |
|---|---|
| empty, or ends with `.`, `!`, `?` or a newline | transcript with a capital first letter |
| ends with a letter or punctuation other than a space | a space, then the transcript |
| ends with a space | the transcript |

The caret is read from the field when a final result arrives, so dictating into a reply lands
above the quoted text where the cursor starts.

### Lifecycle

Only one field dictates at a time. Dictation stops when the user presses the button again, sends,
closes the dialog, or the browser ends recognition (after silence). A blocked microphone shows the
notice "Microphone access is blocked".
