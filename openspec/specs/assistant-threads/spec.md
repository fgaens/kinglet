# assistant-threads Specification

## Purpose
Lets the user hold persistent assistant conversations with an agent next to their mail, follow their
status and usage, and resume, retry, queue, export or dictate them.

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

### Requirement: Retry a failed turn
The system SHALL let the user retry the last user message of an idle or failed thread, with the
same agent or with another available agent, without adding the message again. Retrying a
running thread SHALL fail as busy.

#### Scenario: Retry with the same agent
- **WHEN** a turn failed and the user picks "Retry"
- **THEN** the last user message is sent to the same agent again and the thread shows one copy
  of it

#### Scenario: Retry with the other agent
- **WHEN** Claude failed and the user picks "Retry with Codex"
- **THEN** the thread's agent becomes Codex, a notice "Continued with Codex" is added and Codex
  receives the earlier conversation, the email context and the last user message

### Requirement: Carry the conversation to a new session
When a turn starts without a provider session in a thread that already has messages, the system
SHALL put the earlier user and assistant messages (newest 20,000 characters) and the email
context before the user's message in the prompt.

#### Scenario: Follow-up after switching
- **WHEN** the user switched a thread to Codex and later sends another message
- **THEN** Codex resumes its own session and gets only the new message

### Requirement: Conversation usage totals
The system SHALL keep, per conversation, the total input tokens, output tokens, number of
completed turns and, when the agent reports one, the total estimated cost in USD. For agents that
report running totals per session it SHALL add only the increase since the last report of the
same session, and the full report after a reset or for a new session.

#### Scenario: Two Claude turns in one session
- **WHEN** Claude reports running totals of 1,000 then 1,600 input tokens and $0.01 then $0.025
  in the same session
- **THEN** the conversation totals are 1,600 input tokens, $0.025 and 2 turns

#### Scenario: Codex turn without cost
- **WHEN** Codex reports 500 input and 80 output tokens for a turn without cost
- **THEN** the totals grow by those tokens and the cost stays unknown

### Requirement: Usage in the assistant panel
The conversation header and the conversation list SHALL show the total tokens in compact form
and the cost when known.

#### Scenario: Header
- **WHEN** a conversation used 18,400 tokens for $0.06
- **THEN** its header shows "18.4k tokens · $0.06"

### Requirement: Structured questions
When the agent asks the user a question through `ask_user`, the conversation SHALL show a
question card and wait with status "awaiting answer". The card SHALL show each question with its
options as buttons (one choice, or several when the question allows multiple), an "Other"
free-text answer, and Submit and Skip. Submitting SHALL return the answers to the agent and let
the turn continue; Skip SHALL tell the agent the user did not answer.

#### Scenario: Pick an option
- **WHEN** the agent asks "Which tone should the reply have?" with options "Formal" and "Casual"
  and the user picks "Casual" and submits
- **THEN** the agent receives "Casual" and the card shows the answer

#### Scenario: Other
- **WHEN** the user types "Friendly but short" as Other and submits
- **THEN** the agent receives "Friendly but short"

#### Scenario: Skip
- **WHEN** the user skips the question
- **THEN** the agent is told the user skipped it and the card shows "Skipped"

#### Scenario: Stop while waiting
- **WHEN** the user stops the turn while a question is waiting
- **THEN** the question shows "Skipped" and the conversation is idle

#### Scenario: Notification
- **WHEN** a conversation starts waiting for an answer while the window is in the background
- **THEN** a notification with body "Claude has a question" is shown

### Requirement: Queue follow-up messages
While a conversation is answering, waiting for an approval or waiting for an answer, sending a
message SHALL queue it. The assistant panel SHALL show queued messages above the composer in
order, each with Remove.

#### Scenario: Queue while answering
- **WHEN** the user sends "Also check Grace's mail" while Claude is answering
- **THEN** the message appears as queued and the running turn continues

#### Scenario: Remove
- **WHEN** the user removes a queued message
- **THEN** it is not sent

### Requirement: Send queued messages in order
After a turn completes, the system SHALL send the first queued message as the next turn, until
the queue is empty. Stopping a turn or a failed turn SHALL pause the queue; each paused message
SHALL offer Send.

#### Scenario: Drain
- **WHEN** two messages are queued and the running turn completes
- **THEN** the first is sent, and after its reply the second is sent

#### Scenario: Stop pauses
- **WHEN** the user stops the turn while a message is queued
- **THEN** the message stays queued until the user sends it

#### Scenario: Survives a reload
- **WHEN** the page reloads while a message is queued
- **THEN** the queued message is still shown

### Requirement: Export a conversation
The conversation header SHALL offer "Copy as Markdown" and "Download as Markdown". The Markdown
SHALL start with the title, the agent, the start date and, when known, the token and cost
totals, followed by the messages in order. Tool calls, approvals, questions and notices SHALL
appear as short lines without tool inputs or outputs.

#### Scenario: Copy
- **WHEN** the user copies the conversation "Summarize unread"
- **THEN** the clipboard holds Markdown starting with "# Summarize unread" and the notice
  "Copied as Markdown" is shown

#### Scenario: Download
- **WHEN** the user downloads the conversation "Lunch on Thursday?"
- **THEN** the browser saves `lunch-on-thursday.md`

#### Scenario: Tool call
- **WHEN** the conversation searched mail
- **THEN** the export has the line "- Used Search mail (completed)" and no search results

### Requirement: Read a reply aloud
Each finished assistant reply SHALL have a speaker button that reads it aloud without Markdown
syntax; pressing it again stops.

#### Scenario: Markdown
- **WHEN** the user plays a reply "**Linus** asks about `lunch`, see [the doc](https://example.com)"
- **THEN** the browser says "Linus asks about lunch, see the doc"

### Requirement: Dictate to the assistant
The assistant composer SHALL offer a microphone button when the browser supports speech
recognition, inserting recognised text at the cursor like the compose dialog.

#### Scenario: Dictate a question
- **WHEN** the user presses the microphone in the assistant composer and says "what needs my attention"
- **THEN** "What needs my attention" appears in the composer, ready to send
