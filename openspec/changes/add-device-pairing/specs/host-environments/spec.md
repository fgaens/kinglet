## MODIFIED Requirements

### Requirement: Environment name

Each environment SHALL have a name of 1 to 64 characters, stored in the data directory apart from
the server settings. With no name stored, or if the stored name cannot be read, the server SHALL
report the computer's user-facing name. If that name is not available within two seconds, it
SHALL report the host name without a `.local` suffix. A local client SHALL be able to rename the
environment, and the rename SHALL be the only way to change the name. A paired device SHALL NOT
rename it. The server SHALL trim the name. It SHALL reject a name that is empty, longer than 64
characters or contains control characters. Clearing the name SHALL restore the default. A failed
write SHALL keep the previous name and report an error. The name is visible to every local client
and every paired device.

#### Scenario: Default name
- **WHEN** the computer is called `Jane's Mac mini` and no name is stored
- **THEN** the environment is reported as `Jane's Mac mini`

#### Scenario: Rename
- **WHEN** the user renames the environment to `  Home Mac `
- **THEN** it is stored and reported as `Home Mac` and every connected client sees the new name

#### Scenario: Invalid name
- **WHEN** a client submits an empty name or one of 65 characters
- **THEN** the server rejects it and keeps the previous name

#### Scenario: Unreadable name file
- **WHEN** the stored name file is corrupt
- **THEN** the server reports the default name and starts normally

#### Scenario: Computer name unavailable
- **WHEN** the computer name cannot be read within two seconds and the host name is
  `janes-mini.local`
- **THEN** the environment is reported as `janes-mini`

#### Scenario: Device cannot rename
- **WHEN** a paired device tries to rename the environment
- **THEN** the call is refused and the name stays the same
