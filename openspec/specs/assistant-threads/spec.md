# assistant-threads Specification

## Purpose
TBD - created by archiving change add-agent-providers. Update Purpose after archive.

## Requirements

### Requirement: Threads
The system SHALL let the user start an assistant thread on an available provider in a chosen
runtime mode, optionally about one message, send messages to it, and delete it. A thread about a
message SHALL give the agent that message's sender, recipients, date, subject and plain-text body
with the first prompt.

#### Scenario: Ask about a message
- **WHEN** the user opens a message and asks the assistant "Summarise this"
- **THEN** a thread is created whose first prompt contains the message and the question, and the
  reply streams into the panel

### Requirement: Persistence and resume
Threads and their items (user messages, assistant messages, tool calls, approvals, errors) SHALL
be stored locally. After a server restart a follow-up message SHALL resume the provider session by
its stored id so the agent keeps its context.

#### Scenario: Follow-up after restart
- **WHEN** the server restarts and the user sends a follow-up in an existing Claude thread
- **THEN** the session is resumed with the stored session id rather than starting fresh

### Requirement: Thread status
Each thread SHALL expose a status: idle, running, waiting for approval, or error with a message;
the client SHALL show it in the thread list and disable sending while a turn is running.

#### Scenario: Running indicator
- **WHEN** a turn is streaming
- **THEN** the thread list shows it as running and the composer offers Stop instead of Send

### Requirement: Assistant panel
The web client SHALL show an assistant panel beside the reader with provider availability, the
thread list, the selected thread's items, approval cards with Approve and Decline, and a composer.
On narrow screens the panel SHALL replace the reader.

#### Scenario: Provider unavailable
- **WHEN** neither CLI is usable
- **THEN** the panel explains how to install or sign in instead of offering a composer
