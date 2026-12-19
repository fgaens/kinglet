## ADDED Requirements

### Requirement: Compose on a phone
In the compact layout, compose SHALL fill the visible area above the keyboard, with Cancel and
Send in its header, and SHALL follow the visible area when the keyboard opens or the browser pans
the page, so both stay visible while typing. The message body SHALL take the remaining height and
scroll. Text fields SHALL use at least 16px text, so that the browser does not zoom when one is
focused. The To, Cc and Bcc fields SHALL offer the e-mail keyboard, SHALL NOT capitalize,
autocorrect or spell-check, and SHALL accept several addresses. While the host cannot be reached,
Send SHALL be disabled with "Offline" and the draft SHALL stay open. A reconnect SHALL keep the
draft. Write and Preview, dictation and the account choice SHALL stay available. Outside the
compact layout compose SHALL be as before.

#### Scenario: Keyboard open
- **WHEN** the user replies on an iPhone and types in the body with the keyboard open
- **THEN** Cancel and Send stay visible above the body and the page does not zoom

#### Scenario: Address field
- **WHEN** the user taps To
- **THEN** the keyboard offers `@` and `.` and the first letter is not capitalized

#### Scenario: Offline
- **WHEN** the network drops while the user writes a reply
- **THEN** Send shows "Offline" and is disabled, the text stays, and Send works again after the
  connection returns

#### Scenario: Permissions change while writing
- **WHEN** the host turns the assistant on for the iPhone while the user writes a reply
- **THEN** the socket reconnects, the reply stays open with its text, and Send works

#### Scenario: Desktop compose
- **WHEN** the user replies in a 1280px desktop window
- **THEN** compose opens as the centered dialog as before
