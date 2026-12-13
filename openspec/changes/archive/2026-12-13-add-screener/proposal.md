## Why

Anyone who knows an address can put mail in the inbox. HEY's Screener asks once per first-time
sender whether their mail is wanted, so the inbox only holds mail from people the user said yes to.
Kinglet works over plain IMAP, so the Screener has to be a local layer: it hides and sorts, it never
blocks delivery and never deletes. The next HEY-style features (per-sender destinations Imbox,
Feed, Paper Trail) decide per sender too, so the sender model must be reusable. Turning the
Screener on needs a persisted server setting, and nothing persists server settings yet.

## What Changes

- Server settings store: `~/.kinglet/userdata/settings.json` with only non-default values, atomic
  writes, an Effect `Schema` with decoding defaults, a patch schema and RPCs `settings.get`,
  `settings.update {patch}` and `settings.events`. First settings: `screener.enabled` and
  `screener.moveScreenedOut`, both off by default.
- Sender decisions per normalized address: `pending`, `allowed` or `denied`, with `decidedAt` and an
  optional AI suggestion (category and one-line reason).
- Turning the Screener on allows everyone already in local mail and everyone the user has written
  to. Mail from addresses the user has written to and replies in threads the user takes part in
  skip the Screener.
- Unscreened and denied mail is hidden from the inboxes and All inboxes. A sidebar entry "Screener"
  with a pending-sender count lists pending senders with samples, count, suggestion and Allow /
  Deny. "Screened out" lists denied senders; their decision can be changed.
- Optional `moveScreenedOut`: denied senders' inbox mail is also moved to an IMAP folder
  `Screened Out` (created when missing) and moved back when the sender is allowed.
- AI pre-sorting through the existing agent providers: category person, newsletter,
  receipt/transactional, notification or cold outreach, with a short reason. Batch actions from
  the suggestions. MCP tools `list_pending_senders` and `screen_sender` (approval required).
- No new-mail notification for pending or denied senders.
- A "Screener" section in Settings with both toggles; turning it on shows how many senders were
  allowed up front.
- Shortcuts in the Screener views: `j`/`k` select a sender, `y` allows, `n` denies.

## Capabilities

### New Capabilities

- `server-settings`: the persisted server settings store and its RPCs.
- `screener`: sender decisions, grandfathering, bypass rules, hiding, the Screener and Screened out
  views, the optional IMAP move, AI suggestions and shortcuts.

### Modified Capabilities

- `settings`: a Screener section.
- `notifications`: new-mail notifications skip pending and denied senders.
- `mail-mcp`: tools to list pending senders and to screen a sender.

## Non-goals

- Destinations per sender (Imbox, Feed, Paper Trail) and other HEY features.
- Server-side filtering, bouncing or deleting mail; per-account decisions.
- Screening folders other than the inbox; searching or the assistant's `search_messages` still
  see all local mail.
- Automatic AI suggestions without the user asking.

## Impact

- `packages/contracts`: `settings.ts`, `screener.ts`, new RPCs, `MailEvent` `ScreenerChanged`.
- `apps/server`: `settings/ServerSettings.ts`, `mail/MailScreener.ts`, migration `0011_screener`
  (`messages.sender`, `senders`, `screener_marks`), store queries, `createFolder` on
  `MailConnection`, `agents/SenderSuggestions.ts` + `screenerPrompt.ts`, a shared one-shot agent
  turn used by triage and suggestions, Notifier filter, MCP tools.
- `apps/web`: settings and screener state, `ScreenerView`, sidebar entries, `ScreenerSection` in
  Settings, shortcuts.
