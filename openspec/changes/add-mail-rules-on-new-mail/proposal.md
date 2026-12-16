## Why

Rules from `add-mail-rules` run when the user starts them. An answer to a request or a new newsletter
should be handled when it arrives. Automatic triage already has the agent look at new mail, but it
only labels, and it ignores mail that arrived while Kinglet was closed or paused.

## What Changes

- A rule gets a switch "Run on new mail", which needs automatic triage, like automatic drafts.
- The triage turn also picks the rule that applies to a message, at most one, so this takes no extra
  turn. Each rule then runs on exactly the messages it got.
- Rules also see mail that triage skips: The Feed, Paper Trail and first-time senders.
- **Automatic triage catches up.** Unread mail of the last 7 days that arrived while Kinglet was
  closed, while the usage guard paused or while no agent was available is handled afterwards instead
  of skipped. This also applies without rules.
- A run that was cut off by closing Kinglet starts again.
- Runs on new mail do not send a "finished" notification; failures do.

Builds on `add-mail-rules`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `mail-rules`: rules on new mail and restarting a run that was cut off.
- `assistant-automation`: catching up, the rule in the triage turn, no draft for mail a rule handles.
- `notifications`: no "finished" notification for runs on new mail.
- `server-settings` and `settings`: the switch on a rule.

## Non-goals

- Running on a schedule. Catching up covers missed mail, and Waiting shows what got no answer.
- More than one rule per message.
- Rules on mail that is already read, or on the manual Triage button.

## Impact

- `packages/contracts`: `MailRule.onNewMail`; `RuleScope` also as a list of messages.
- `apps/server`: `agents/MailAutomation.ts`, `agents/MailTriage.ts`, `agents/triagePrompt.ts`,
  `agents/MailRules.ts`, `notifications/Notifier.ts`; a migration adding `mailboxes.automation_uid`
  and `message_triage.rule_id`.
- `apps/web`: the switch in the rule editor, and the text of the Automation block.
