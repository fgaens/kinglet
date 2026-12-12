## ADDED Requirements

### Requirement: Read a message aloud
The reader SHALL offer "Read aloud", also with the `v` shortcut, when the browser supports
speech synthesis. It SHALL read the sender, the subject and the body as plain text, with URLs
said as "link". Pressing it again or opening another message SHALL stop reading.

#### Scenario: Read
- **WHEN** the user presses `v` on "Lunch on Thursday?" from Linus
- **THEN** the browser says "From Linus. Subject: Lunch on Thursday?" and then the body

#### Scenario: Stop
- **WHEN** the user presses `v` again while it reads
- **THEN** reading stops

#### Scenario: Unsupported
- **WHEN** the browser has no speech synthesis
- **THEN** no Read aloud button is shown
