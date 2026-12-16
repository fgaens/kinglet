## Context

`MailTools.ts` sends every changing tool through `approved(request, never?)`. For an access token
it fails with `never` when given, and otherwise when the level is not `triage`. `MailActions.delete`
moves mail to Trash and expunges what is already there. `MailUnsubscribe.unsubscribe` reads the
target from the stored body; only inbox bodies are fetched ahead.

## Goals / Non-Goals

**Goals:** one set of levels that `add-mail-rules` can reuse for rules.

**Non-Goals:** limits per account or per day.

## Decisions

### A new level instead of widening `triage`

Existing Triage tokens were created under the hint "Never sends or deletes". Widening the level
would change what agents that already hold one may do.

### Every tool states the level it needs

`approved(request, needs)` with `needs` a level (`triage`, `cleanup`) or `{ user: refusal }`.
Levels are ordered `read < triage < cleanup`; `user` is never met by a level and covers sending,
`mailto:` unsubscribing and permanent deletion, and it carries the refusal the token gets, because
each of those says something different. One pure function, `accessRefusal(level, needs)`, maps a
token level and a need to a refusal or none; `approved` uses it for access tokens and asks the
approval in conversations: approval, or none in `full-access`. `permitted(needs)` runs only the
token check, for a tool that refuses a token before it knows whether there is anything left to do
(`unsubscribe` with an earlier request). This replaces the `never` argument and the `!== "triage"`
check.

### Permanent deletion is decided before anything moves

`delete_messages` already loads its messages. If one is in a folder with role `trash`, the call
needs `user` and is refused as a whole, so the agent never has to guess which ids went through.

### One-click is not mail, `mailto:` is

A one-click request tells the list that the address is read, but writes nothing in the user's name.
A `mailto:` unsubscribe sends an email from the user's account, so it follows the rule for sending.

### The tool does not repeat a request

`unsubscribe_requests` already remembers the sender. Without this check a rule would post again for
every newsletter that arrives before the sender has processed the first request. The reader keeps
offering a second attempt.

## Risks / Trade-offs

- [An agent trashes the wrong mail] → it can be restored; Gmail empties Trash after 30 days, which
  the README says next to the level table.
- [Messages whose body was stored before Kinglet read unsubscribe headers have no target] → the
  tool reports that there is none, as the reader does.

## Migration Plan

None. An older build does not know `cleanup`, so revoke such tokens before downgrading.
