## Decisions

### Browser speech synthesis

`window.speechSynthesis` works offline on macOS, Windows and Chrome OS voices, with no key. When
it is missing, the buttons are hidden. One thing is read at a time; starting another cancels
the current one. The browser chooses the voice from the system default.

### Chunks

Chrome stops an utterance after about 15 seconds. `speechChunks(text, 220)` splits on paragraph
and sentence ends and joins sentences while they fit in 220 characters; a longer sentence is
split at the last space before the limit. The chunks are queued as separate utterances.

### What is read

| Source | Text |
|---|---|
| Email | "From Jane Doe. Subject: Lunch. " followed by the body as plain text |
| Assistant reply | the reply with Markdown removed: code marks, emphasis, headings, list markers and link targets |

URLs are replaced with "link" so they are not spelled out.
