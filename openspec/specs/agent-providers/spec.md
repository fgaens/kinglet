# agent-providers Specification

## Purpose
Lets Kinglet drive the user's installed agent CLIs (Claude, Codex) through one adapter interface,
with the same events, approvals, sandbox and interrupt for each provider.

## Requirements

### Requirement: Provider discovery
The system SHALL report for each supported agent provider (Claude, Codex) whether its CLI is
installed, its version, and whether the user is signed in, with a message saying what to do when
it is not usable. Discovery SHALL NOT start a model turn.

#### Scenario: Codex not installed
- **WHEN** no `codex` binary is found
- **THEN** Codex is reported unavailable with "Install the Codex CLI to use Codex"

#### Scenario: Claude signed in
- **WHEN** the `claude` CLI is installed and signed in
- **THEN** Claude is reported available with its version

### Requirement: Normalised runtime events
Each provider adapter SHALL translate its native stream into the same runtime events: session
started (with the provider's session id), assistant text delta, assistant message completed, tool
call started and completed, approval requested, turn completed (with token usage when known), and
error. Clients SHALL NOT depend on provider-specific payloads.

#### Scenario: Streaming reply
- **WHEN** the agent answers "Hello there" in two chunks
- **THEN** clients receive two text deltas followed by a completed assistant message "Hello there"
  and a turn completion

### Requirement: Approvals
In `approval-required` mode every tool use that the provider asks permission for SHALL become a
pending approval in the thread; the turn SHALL wait until the user approves or declines, and the
decision SHALL be passed back to the provider. In `full-access` mode tool use SHALL be allowed
without asking.

#### Scenario: Decline
- **WHEN** the agent requests to run a tool and the user declines
- **THEN** the provider receives a denial and the approval is shown as declined

### Requirement: Sandboxed workspace
Agent sessions SHALL run with the working directory set to a dedicated empty folder under the Kinglet
home. Claude sessions SHALL have no built-in tools and SHALL NOT load the user's Claude settings;
Codex sessions SHALL run in Codex's read-only sandbox with Codex's own shell, image, browser,
computer-use, app and plugin tools switched off, and with every MCP server from the user's own
Codex configuration disabled, so Kinglet's mail server is the only MCP server in the session.

#### Scenario: Shell tool not offered
- **WHEN** a Claude session starts
- **THEN** it is started with an empty built-in tool list, so Bash, Write and Edit are unavailable

#### Scenario: Codex cannot write
- **WHEN** a Codex turn starts
- **THEN** the thread uses the `read-only` sandbox and the turn the `readOnly` sandbox policy

#### Scenario: Codex has no shell
- **WHEN** a Codex thread starts
- **THEN** its configuration turns the shell tool and the other built-in tool features off

#### Scenario: The user's own MCP servers stay out
- **WHEN** the user's Codex configuration lists an enabled MCP server `notes` and a Codex thread starts
- **THEN** the thread's configuration disables `notes` and keeps Kinglet's server

### Requirement: Interrupt
The user SHALL be able to interrupt a running turn; the provider turn is cancelled and the thread
returns to idle with the partial reply kept.

#### Scenario: Interrupt
- **WHEN** the user interrupts a long reply
- **THEN** streaming stops, the text so far stays in the thread, and a new message can be sent
