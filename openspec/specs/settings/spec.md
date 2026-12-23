# settings Specification

## Purpose
Defines the Settings overlay of the Kinglet client: how it is opened and closed, its section
navigation, and what each section shows.

## Requirements

### Requirement: Settings overlay
The client SHALL show a Settings overlay over the mail view when the URL hash is
`#/settings/<section>`, with a navigation list of sections on the left and the selected section on
the right. The navigation SHALL show Notifications and Appearance, Agents with Assistant and
Automation, Mail with Senders, Connections with Accounts, External agents and Environments, then About.
On narrow screens the client SHALL provide a section picker.
`#/settings` and unknown sections SHALL show Accounts. Pressing Esc, the close button or the
browser's Back out of Settings SHALL return to the mail view after resolving unsaved changes.

#### Scenario: Deep link
- **WHEN** the client loads with the hash `#/settings/about`
- **THEN** the Settings overlay is open with About selected

#### Scenario: Sender links
- **WHEN** the client loads `#/settings/senders`, `#/settings/destinations` or `#/settings/screener`
- **THEN** Settings opens Senders and the Screener link expands screening controls

#### Scenario: Automation link
- **WHEN** the client loads `#/settings/automation`
- **THEN** Settings opens Automation with automatic triage, drafts and rules

#### Scenario: Notifications link
- **WHEN** the client loads with the hash `#/settings/notifications`
- **THEN** the Settings overlay is open with Notifications selected

#### Scenario: Assistant link
- **WHEN** the client loads with the hash `#/settings/assistant`
- **THEN** the Settings overlay is open with Assistant selected

#### Scenario: External agents link
- **WHEN** the client loads with the hash `#/settings/access`
- **THEN** the Settings overlay is open with External agents selected

#### Scenario: Grouped navigation
- **WHEN** the Settings overlay is open on a wide window
- **THEN** the navigation shows Notifications and Appearance first, then the headings Agents, Mail
  and Connections with their sections, then About

#### Scenario: Appearance link
- **WHEN** the client loads with the hash `#/settings/appearance`
- **THEN** the Settings overlay is open with Appearance selected

#### Scenario: Unknown section
- **WHEN** the hash is `#/settings/unknown`
- **THEN** the Settings overlay shows Accounts

#### Scenario: Close with Esc
- **WHEN** the overlay is open and the user presses Esc
- **THEN** the overlay closes, the hash is cleared and the previously selected message is still
  shown

#### Scenario: Phone width
- **WHEN** the window is 390px wide and Settings is open
- **THEN** the overlay fills the window without horizontal scroll

### Requirement: Settings entry points
The client SHALL open Settings from a gear button in the sidebar footer next to the notification
toggle, and from the `,` key when focus is not in a text field or dialog.

#### Scenario: Gear button
- **WHEN** the user clicks the gear button in the sidebar footer
- **THEN** the hash becomes `#/settings/accounts` and the overlay opens

#### Scenario: Keyboard shortcut
- **WHEN** the user presses `,` in the message list
- **THEN** the Settings overlay opens

#### Scenario: Typing a comma
- **WHEN** the user types `,` in the compose body
- **THEN** the comma is inserted and Settings does not open

### Requirement: About section
The About section SHALL show the app version and the data folder reported by the server, a way to
copy the data folder path, and links to the GitHub repository and the license.

#### Scenario: Version and data folder
- **WHEN** the server reports version `0.1.0` and data folder `/Users/jane/.kinglet`
- **THEN** About shows `0.1.0` and `/Users/jane/.kinglet`

#### Scenario: Links
- **WHEN** the user opens About
- **THEN** it links to `https://github.com/fgaens/kinglet` and to the repository's MIT license

### Requirement: Accounts section
The Accounts section SHALL list every account with its display name, address, provider, whether it
signs in with a password or with Google or Microsoft, and its sync status with the last sync time.
Each account SHALL offer "Sync now" and "Remove". The section SHALL offer "Add account", which
opens the add-account dialog. Remove SHALL ask for confirmation first and say that mail on the
server is not affected.

#### Scenario: Account list
- **WHEN** Jane has `jane@example.com` on iCloud with a password and `jane.doe@example.com` on
  Gmail with Google sign-in
- **THEN** both are listed, labelled "iCloud Mail · Password" and "Gmail · Google sign-in", each
  with its sync status

#### Scenario: Sync error
- **WHEN** the last sync of an account failed with "Login failed"
- **THEN** its row shows "Login failed" as an error

#### Scenario: Remove with confirmation
- **WHEN** the user clicks Remove on `jane@example.com` and confirms
- **THEN** the account disappears from Settings and from the sidebar without a reload

#### Scenario: Removing the open folder
- **WHEN** the selected folder or message belongs to the account being removed
- **THEN** the mail view switches to All inboxes and the reader shows no message

#### Scenario: Cancel remove
- **WHEN** the user clicks Remove and then Cancel
- **THEN** nothing is removed

### Requirement: Sign-in clients
The Accounts section SHALL show for Google and Microsoft whether sign-in is configured, the client
id in use and where it comes from: saved in Kinglet, an environment variable, or built in. A Google
client saved in Kinglet SHALL be changeable and clearable, with confirmation before clearing. A
client from environment variables or built into the app SHALL be read-only, with a note naming the
variables.

#### Scenario: Google not configured
- **WHEN** no Google client is configured
- **THEN** Google shows "Not configured", a link to the setup guide and a way to enter a client id
  and secret

#### Scenario: Change the Google client
- **WHEN** a Google client is saved in Kinglet and the user chooses Change
- **THEN** a form opens with the client id filled in and an empty secret field

#### Scenario: Google client from the environment
- **WHEN** `KINGLET_GOOGLE_CLIENT_ID` and `KINGLET_GOOGLE_CLIENT_SECRET` are set
- **THEN** Google shows the client id, a note that it is set by those variables, and no Change or
  Clear

#### Scenario: Built-in Microsoft client
- **WHEN** the build has a Microsoft client id and `KINGLET_MICROSOFT_CLIENT_ID` is not set
- **THEN** Microsoft shows "Built into Kinglet" and cannot be edited

### Requirement: Screening in Senders
Settings SHALL have a Senders section with switches for "Screen first-time senders" and "Move
screened-out mail to a Screened Out folder", an explanation that mail stays on the server and is
never deleted, and, while the Screener is on, how many senders were allowed when it was turned on.

#### Scenario: Turn on
- **WHEN** the user switches on "Screen first-time senders" with mail from three senders in the inbox
- **THEN** the section says 3 senders were allowed

#### Scenario: Move switch needs the Screener
- **WHEN** the Screener is off
- **THEN** the move switch is disabled

### Requirement: Notifications section
Settings SHALL have a Notifications section with the desktop notification switch for this device,
a choice of the new-mail policy (All Inbox mail, Only people and conversations I pick, Smart) that
says smart mode uses the assistant's tokens, switches for the assistant notification types
(finished, approval needed, question, failed), the senders with preference `always` or `never` and
the watched conversations, each with a way to remove it.

#### Scenario: Pick smart
- **WHEN** the user picks Smart
- **THEN** `notifications.newMail` is `smart` and the section notes that it uses agent tokens

#### Scenario: Lists
- **WHEN** `jane@example.com` has preference `always` and "Offsite plans" is watched
- **THEN** the section lists Jane Doe with "Always" and "Offsite plans", with Use default for Jane and Remove for the conversation

#### Scenario: Assistant switch
- **WHEN** the user switches off "Assistant finished"
- **THEN** `notifications.assistant.finished` is off

### Requirement: Assistant section
Settings SHALL have an Assistant section with a text field for the standing instructions, a note
that they are added to every assistant conversation, triage run, reply draft and sender suggestion,
a count of the characters used out of 4000, and a Save button that is enabled only while the text
differs from the saved instructions. The field SHALL not accept more than 4000 characters. After a
save the section SHALL say that the instructions were saved; a failed save SHALL show the error and
keep the typed text.

#### Scenario: Save
- **WHEN** the user types "Answer in Dutch." and presses Save
- **THEN** `assistant.instructions` is "Answer in Dutch.", the section says "Saved" and Save is
  disabled

#### Scenario: Nothing to save
- **WHEN** the field shows the saved instructions
- **THEN** Save is disabled

#### Scenario: Count
- **WHEN** the field holds 16 characters
- **THEN** the section shows "16 / 4000"

#### Scenario: Save fails
- **WHEN** the server refuses the update
- **THEN** the section shows the error and the field keeps the typed text

### Requirement: Writing style field
The Assistant section SHALL have a "Writing style" text field below the standing instructions, with
a note that reply drafts and the assistant follow it, a count of the characters used out of 2000
and its own Save button that is enabled only while the text differs from the saved style. A "Learn
from sent mail" button SHALL ask the first available agent for a style guide, show that it is
working, and put the answer in the field as an unsaved edit together with the number of sent
messages it read. The button SHALL be disabled with an explanation while no agent is available. A
failed attempt SHALL show the error and keep the field as it was.

#### Scenario: Learn
- **WHEN** the user presses "Learn from sent mail" and the server answers with "- Writes in Dutch"
  from 12 messages
- **THEN** the field shows "- Writes in Dutch", the section says it read 12 sent messages and
  Save is enabled

#### Scenario: Learned text is not saved yet
- **WHEN** the user learned a style and leaves Settings without pressing Save
- **THEN** `assistant.writingStyle` is unchanged

#### Scenario: No agent
- **WHEN** no agent is signed in
- **THEN** "Learn from sent mail" is disabled and the section says an agent is needed

#### Scenario: Learning fails
- **WHEN** the server answers that there is no sent mail to learn from
- **THEN** the section shows that message and the field keeps its text

### Requirement: Protect unsaved edits
Switching sections SHALL preserve unsaved instructions and writing style. Closing Settings or a
signature or rule editor with changes SHALL offer Save changes, Discard and Keep editing.

#### Scenario: Failed save on close
- **WHEN** a user chooses Save changes and the server rejects an edit
- **THEN** the dialog shows the error and keeps the unsaved text available for retry

### Requirement: Automation section
Settings SHALL have an Automation section holding a switch "Triage new mail
automatically" and a switch "Draft replies automatically", a note that both use the agent's tokens
whenever mail arrives and that drafts are never sent, and the rule that pauses them. The draft
switch SHALL be disabled while automatic triage is off. While a switch is on and no agent is
available the block SHALL say that automation waits for an agent, and while the first available
agent's usage pauses automation the block SHALL say that it is paused and why.

#### Scenario: Automation unavailable
- **WHEN** configured automatic work is blocked by usage, sign-in or disabled triage
- **THEN** on the host, Inbox links to Automation with the reason and Reply later does so for automatic drafts
- **AND** a reported host hold takes precedence over inferred availability

#### Scenario: Turn on triage
- **WHEN** the user switches on "Triage new mail automatically"
- **THEN** `assistant.autoTriage` is on and the draft switch becomes available

#### Scenario: Drafts need triage
- **WHEN** automatic triage is off
- **THEN** "Draft replies automatically" is disabled

#### Scenario: Paused
- **WHEN** automatic triage is on and the agent's weekly window is at 92%
- **THEN** the block says "Paused: Weekly limit is 92% used"

#### Scenario: No agent
- **WHEN** automatic triage is on and no agent is signed in
- **THEN** the block says automation waits until an agent is signed in

### Requirement: External agents section
The External agents section SHALL show the MCP endpoint URL, the access tokens with their name,
level and last use, and a Revoke action per token. It SHALL let the user create a token from a
name and a level (Read only, Triage or Clean up, with one line saying what each allows). After
creating, the section SHALL show the token once, with a copy action and the commands that add
Kinglet to Claude Code and to Codex, and SHALL say the token will not be shown again. When the
endpoint is not available the section SHALL say so instead of showing commands.

#### Scenario: Create
- **WHEN** the user enters "Claude Code", keeps Read only and presses Create token
- **THEN** the section shows the token, a `claude mcp add --transport http kinglet` command with
  the URL and the token, and the list shows "Claude Code · Read only · never used"

#### Scenario: Pick Clean up
- **WHEN** the user picks Clean up
- **THEN** the line says the agent can also move mail to Trash and unsubscribe, and that it never
  sends mail or deletes it for good

#### Scenario: Shown once
- **WHEN** the user presses Done after creating a token
- **THEN** the token is gone from the section and only its name, level and last use remain

#### Scenario: Revoke
- **WHEN** the user presses Revoke on "Claude Code"
- **THEN** the token disappears from the list

#### Scenario: Empty
- **WHEN** no token exists
- **THEN** the section says no agent has access

### Requirement: Rules in Settings
The Automation section SHALL list the rules with their name, level and accounts, and SHALL let the
user add, edit and delete them. The editor SHALL have the name, the prompt with a count of the
characters used out of 2,000, the accounts (all or a choice) and the level, with one line saying
what each level allows and one saying that a rule never sends mail. Deleting SHALL ask for
confirmation. Each rule SHALL offer "Run…", which asks for the folders and a start date, 30 days ago
by default, and opens the rule's conversation once the run has started. While folders are loading
the dialog SHALL say so and SHALL stay open, so it can show why a run did not start. Without an
available agent, Run SHALL be disabled and say why.

#### Scenario: Add a rule
- **WHEN** the user adds "Newsletters" with a prompt, all accounts and Clean up
- **THEN** the list shows "Newsletters · Clean up · All accounts"

#### Scenario: Run on chosen folders
- **WHEN** the user presses Run… on a rule that covers only iCloud
- **THEN** the dialog offers only iCloud folders, and starting it opens the conversation "Newsletters"

#### Scenario: Closing while loading
- **WHEN** the user presses Esc while the folders of a run load and loading then fails
- **THEN** the dialog is still open and says why the run did not start

#### Scenario: Save fails
- **WHEN** the server refuses the rule
- **THEN** the editor shows the error and keeps what the user typed

#### Scenario: No agent
- **WHEN** no agent is signed in
- **THEN** Run… is disabled and says an agent is needed

### Requirement: Run on new mail switch
The rule editor SHALL have a switch "Run on new mail" that is disabled, with the reason, while
automatic triage is off. The Rules list SHALL mark the rules that run on new mail, and while
automatic triage is off SHALL say that they do not run. The Automation section SHALL say that mail that
arrives while automation is paused is handled afterwards.

#### Scenario: Switch on
- **WHEN** automatic triage is on and the user switches on "Run on new mail" for "Newsletters"
- **THEN** the list shows "Newsletters · Clean up · All accounts · New mail"

#### Scenario: Triage switched off later
- **WHEN** the user then turns automatic triage off
- **THEN** the list says that "Newsletters" does not run on new mail until triage is on, and the rule
  keeps its setting

### Requirement: Appearance section
The Appearance section SHALL offer a mode, System, Light or Dark, and a theme. System SHALL follow
the operating system's light or dark setting and switch when it changes. The themes SHALL be
Kinglet (the default), Ocean, Grove, Ember and Iris, and under "Popular editor themes" GitHub, One,
Dracula, Tokyo Night, Catppuccin, Nord, Gruvbox, Solarized and Rosé Pine. Every theme SHALL have a
light and a dark variant, and each SHALL show a preview of its colors in the current mode. A choice
SHALL apply at once, be stored per device and be applied before the first paint on the next load.

#### Scenario: Defaults
- **WHEN** a browser that never chose an appearance opens Settings > Appearance
- **THEN** System and Kinglet are selected and the colors follow the operating system

#### Scenario: Pick a theme
- **WHEN** the user picks Dark and then Dracula
- **THEN** the whole client switches to Dracula's dark colors without a reload

#### Scenario: Follow the system
- **WHEN** the mode is System with Nord and the operating system switches from light to dark
- **THEN** the client switches from Nord's light to Nord's dark colors

#### Scenario: Next load
- **WHEN** the user chose Light with Gruvbox and reloads the page
- **THEN** the page paints in Gruvbox's light colors from the start

#### Scenario: Readable text
- **WHEN** any theme variant is shown
- **THEN** body text contrasts at least 4.5:1 with the background, the sidebar and a selected row
