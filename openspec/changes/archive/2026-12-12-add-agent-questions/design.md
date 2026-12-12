## Context

Approvals already block an MCP tool call (`send_email`) on a `Deferred` until the user answers in
the assistant panel. Claude's built-in `AskUserQuestion` is not available because nai runs Claude
without built-in tools, and Codex has no equivalent outside plan mode.

## Decisions

### One MCP tool for both agents

`ask_user` lives next to the mail tools on nai's MCP server, so Claude and Codex get the same
tool, in every runtime mode. The handler resolves the calling conversation from the MCP token,
like approvals.

Input:

| Field | Rule |
|---|---|
| `questions` | 1 to 4 |
| `question` | full question text |
| `header` | short label, at most 12 characters |
| `options` | 2 to 4, each `label` and `description` |
| `multiSelect` | optional, default false |

Result: `{ answers: [{ question, answer }] }`, where a multiple-choice answer joins the labels
with ", " and an "Other" answer is the user's text. Skipping fails the tool with "The user
skipped the question", so the agent continues without an answer.

### Question item and status

A `Question` thread item stores the questions, a status (`pending`, `answered`, `skipped`) and
the answers per question. While a question is pending the conversation status is
`awaitingAnswer`; afterwards it returns to `running`. Interrupting the turn or restarting the
server marks pending questions skipped, like pending approvals.

### Answering

`threads.answer { threadId, questionId, answers }` with `answers: null` for Skip, otherwise one
list of strings per question. The server rejects answers whose count does not match the
questions, and empty answers.
