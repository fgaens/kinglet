# mail-accounts Specification

## Purpose
Lets the user connect mail accounts from the major providers to Kinglet and manage their credentials
safely.

## Requirements

### Requirement: Provider presets
The system SHALL offer presets that fill in IMAP and SMTP host, port and security for iCloud,
Gmail, Outlook, Yahoo and Fastmail, plus a custom option where the user enters them. Each preset
SHALL tell the user which kind of password the provider requires.

#### Scenario: iCloud preset
- **WHEN** the user picks iCloud and enters `jane@icloud.com`
- **THEN** IMAP is `imap.mail.me.com:993` (TLS), SMTP is `smtp.mail.me.com:587` (STARTTLS), and the
  dialog asks for an app-specific password

#### Scenario: Custom server
- **WHEN** the user picks "Other IMAP"
- **THEN** the dialog asks for IMAP and SMTP host, port, security and username

### Requirement: Verified add
The system SHALL connect and log in to the IMAP server before saving an account, and SHALL NOT save
the account when that fails. The failure SHALL say whether the server was unreachable or the
credentials were rejected.

#### Scenario: Wrong password
- **WHEN** the user adds an account with a password the server rejects
- **THEN** no account is saved and the dialog shows "The server rejected the username or password"

#### Scenario: Success
- **WHEN** login succeeds
- **THEN** the account appears in the sidebar and its first sync starts

### Requirement: Credential storage
The system SHALL store account passwords outside the database in files readable only by the current
user, SHALL never return them over RPC, and SHALL delete them when the account is removed.

#### Scenario: Listing accounts
- **WHEN** a client lists accounts
- **THEN** each entry has id, provider, email, display name and sync status, and no password

### Requirement: Remove account
The system SHALL remove an account together with its folders, messages, cached bodies and
credentials.

#### Scenario: Remove
- **WHEN** the user removes an account
- **THEN** its folders and messages disappear from every connected client

### Requirement: Duplicate accounts
The system SHALL refuse to add an account whose email address and IMAP host match an existing
account.

#### Scenario: Same address twice
- **WHEN** the user adds `jane@icloud.com` a second time
- **THEN** the dialog shows that the account already exists
