# mail-signatures Specification

## Purpose
Defines the signature of a mail account: how it is stored and edited, where the composer places
it, and how mail the assistant sends gets it.

## Requirements

### Requirement: Account signature
Each account SHALL have a signature of at most 2000 characters, empty by default.
`accounts.setSignature` SHALL store the trimmed text and `accounts.list` SHALL return it. An
unknown account or a longer text SHALL be refused.

#### Scenario: Set
- **WHEN** the user saves "Jane Doe\nExample BV" for an account
- **THEN** `accounts.list` returns that signature for the account

#### Scenario: Clear
- **WHEN** the user saves only spaces
- **THEN** the account has no signature

#### Scenario: Too long
- **WHEN** the user saves 2001 characters
- **THEN** the call fails and the signature is unchanged

### Requirement: Signature editor
The Accounts section SHALL offer a Signature action per account that opens an editor with the
current signature, a character count and Save. The account row SHALL show whether a signature is
set. A failed save SHALL be shown in the editor and keep the typed text.

#### Scenario: Edit
- **WHEN** the user opens Signature for `jane@example.com`, types a signature and saves
- **THEN** the editor closes and the row shows that a signature is set

#### Scenario: Nothing set
- **WHEN** an account has no signature
- **THEN** its row says so and the action reads "Add signature"

### Requirement: Signature in the composer
A draft SHALL start with the signature of its From account as a block: a blank line, a line `-- `
and the signature. For a new message and a follow-up the block SHALL be the whole text; for a
reply, reply all or forward it SHALL come before the quoted or forwarded text; for a reply started
from an assistant draft it SHALL come after the draft and before the quoted text. The caret SHALL
start above the block. An account without a signature SHALL add nothing. The block SHALL be
ordinary editable text, and what the editor shows SHALL be what is sent.

#### Scenario: New message
- **WHEN** the user starts a new message from an account with signature "Jane Doe"
- **THEN** the text is a blank line, `-- ` and "Jane Doe", with the caret on the first line

#### Scenario: Reply
- **WHEN** the user replies to a message
- **THEN** the signature block sits above "On … wrote:" and the quoted lines

#### Scenario: Assistant draft
- **WHEN** the user opens a reply with the assistant's draft "Sounds good."
- **THEN** the text reads "Sounds good.", then the signature block, then the quoted text

#### Scenario: No signature
- **WHEN** the account has no signature
- **THEN** a new message starts empty

### Requirement: Signature follows From
When the user changes From, the composer SHALL replace the previous account's signature block with
the new account's when the previous block is still in the text unchanged. When the previous
account had no signature, the new block SHALL be added before a forwarded message, else at the
end. When the user changed the block, the text SHALL be left alone.

#### Scenario: Switch
- **WHEN** a new message carries the signature of the first account and the user picks the second
- **THEN** the block shows the second account's signature and the typed text is unchanged

#### Scenario: Edited signature
- **WHEN** the user changed the signature text in the draft and then picks another account
- **THEN** the text is not changed

### Requirement: Signature on mail the assistant sends
The `send_email` tool SHALL add the signature block of the sending account to the text unless the
text already contains the signature, and the approval SHALL show the text as it will be sent. When
the account has a signature, the reply draft prompt SHALL say that the signature is added
automatically and that the draft must not contain one.

#### Scenario: Assistant sends
- **WHEN** the assistant sends "Hi Bob" from an account with signature "Jane Doe"
- **THEN** the approval and the sent mail read "Hi Bob", a blank line, `-- ` and "Jane Doe"

#### Scenario: Already signed
- **WHEN** the assistant's text already contains "Jane Doe"
- **THEN** nothing is added
