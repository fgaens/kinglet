## Context

A draft is Markdown text; `MailComposer.send` sends it as plain text plus rendered HTML. The web
builds the initial text of a draft in four places: new message, reply/forward
(`replyDraft` + quote), follow-up, and the focus-reply flow that puts an assistant draft above the
quote. The assistant can also send mail itself through the `send_email` tool, which never passes
the editor. Writing-style learning already stops reading a sent message at a `-- ` line.

## Goals / Non-Goals

**Goals:** the signature is there without thinking about it, and the user sees exactly what is
sent.

**Non-Goals:** rich signatures, rules per recipient.

## Decisions

### The signature lives on the account

Column `accounts.signature` (text, default empty), returned as `Account.signature`, changed with
`accounts.setSignature`. The composer already has the account list, so no extra query. Limit 2000
characters, trimmed; empty means none.

### The block

`\n\n-- \n<signature>`: a blank line, the conventional `-- ` delimiter, then the text. The blank
line matters in Markdown, where a `--` line directly under text would turn that text into a
heading. Mail clients recognise the delimiter, and Kinglet's own style learning already cuts
there, so signatures do not leak into the learned writing style.

### Placed in the editor, not at send time

| Draft | Initial text |
|---|---|
| new message, follow-up | block |
| reply, reply all, forward | block + quoted text |
| reply with an assistant draft | draft + block + quoted text |

The caret starts above the block. Because it is plain text in the editor, removing it for one
message is just deleting it. Appending at send time would hide it from the user and would land
below the quote in replies.

Changing From replaces the old account's block with the new one when the old block is still in the
text unchanged. If the user edited it, nothing is replaced. When the old account had none, the new
block goes above a forwarded message, else at the end.

### Mail that skips the editor

`send_email` adds the block to the text unless the text already contains the signature, and the
approval shows the final text. Reply drafts get one extra prompt line when the account has a
signature: the signature is added automatically, so the draft ends with the sign-off at most.
The unsubscribe email stays bare.

## Risks / Trade-offs

- An assistant draft may end with a name and the block repeats it → the prompt line covers reply
  drafts; in the editor the user sees it and can cut either.
- Editing a signature does not change drafts already open → acceptable, they show the old text.
