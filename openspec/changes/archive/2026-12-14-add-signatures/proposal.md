## Why

Mail written in Kinglet ends where the text ends. Every other mail client lets an account carry a
signature, and people who answer customers or colleagues from Kinglet now retype their name and
details, or leave them out. Reply drafts from the assistant have the same gap.

## What Changes

- Each account can have a signature (Markdown, like the message itself), edited in Settings →
  Accounts.
- The composer starts with the signature of the From account: at the end of a new message, above
  the quoted text of a reply or forward, and below a draft the assistant wrote. Changing From
  swaps it. It is ordinary text in the editor, so it can be changed or removed per message.
- Mail the assistant sends through `send_email` gets the signature too, and reply drafts are told
  not to write one.

## Capabilities

### New Capabilities

- `mail-signatures`: the signature of an account, where the client and the server add it.

### Modified Capabilities

None.

## Non-goals

- Several signatures per account, or a different one for replies.
- Images, logos and HTML signatures; the signature is Markdown text.
- Adding the signature at send time to mail written in the composer: what the editor shows is
  what is sent.

## Impact

- `packages/contracts`: `signatures.ts` (limit, block, placement helpers), `Account.signature`,
  RPC `accounts.setSignature`.
- `apps/server`: migration `0017_account_signature`, `MailStore`, `MailAccounts`, the
  `send_email` tool, the reply draft prompt.
- `apps/web`: signature editor in the Accounts section, composer entry points (new, reply,
  forward, follow-up, focus reply), From switch.
