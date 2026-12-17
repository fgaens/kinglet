## Why

Recurring mail chores, such as handling the answers to account deletion requests or getting rid of
newsletters, are free-form chats today: the user types the same instructions every time and approves
every action. Triage only labels mail with five fixed categories and cannot act.

## What Changes

- **Rules** in Settings → Assistant → Automation: a name, a prompt in plain language, the accounts
  it covers and an access level (Read only, Triage or Clean up, the same as for access tokens).
- **Run a rule on chosen folders** from a start date. Kinglet first loads the mail of those folders
  back to that date.
- **A run never asks anything.** It does what its level allows and is refused the rest. It never
  sends mail: it leaves mail to answer in Reply Later or Waiting, and the user sends it.
- **A run only changes mail it was started for.** Other mail can be read but not changed.
- **One conversation per rule** holds all its runs. The user can read what happened there and type
  in it, with approvals as in any conversation.
- `search_messages` accepts a date range, so a run can page through a folder.

Builds on `add-cleanup-access-level` (the levels and `unsubscribe`) and `add-waiting-tools`.

## Capabilities

### New Capabilities

- `mail-rules`: what a rule is, how it runs on folders, what a run may do and where the user sees it.

### Modified Capabilities

- `mail-mcp`: rule runs never create an approval; the date range on `search_messages`.
- `server-settings`: the list of rules.
- `settings`: the Rules list, editor and Run dialog.

## Non-goals

- Running on new mail: `add-mail-rules-on-new-mail`.
- Running on a schedule.
- Rules without an agent, such as "subject contains X → move".
- Notes or other state per rule. Waiting knows what is open, and a run gets the recent part of the
  rule's conversation.

## Impact

- `packages/contracts`: `MailRule` in the settings, `RuleScope`, the RPC `rules.run`, and a rule run
  on user messages and queued messages of a conversation.
- `apps/server`: `agents/MailRules.ts`, `agents/rulePrompt.ts`, `AgentThreads`, `AgentMcp` and
  `mcp/McpRoute.ts` (the caller of a run), `mcp/MailTools.ts`, `mail/MailSync.ts` (load back to a
  date); a migration adding `threads.rule_id`.
- `apps/web`: `components/settings/AssistantSection.tsx` with a rule editor and Run dialog.
