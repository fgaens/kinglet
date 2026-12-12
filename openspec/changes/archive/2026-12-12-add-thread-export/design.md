## Decisions

### Rendering lives in contracts

`threadToMarkdown(detail)` is a pure function over `ThreadDetail`, so it is unit tested and the
web app needs no new RPC. Dates are written in UTC (`2026-12-12 13:46 UTC`) so the output does
not depend on the machine.

| Item | Markdown |
|---|---|
| User message | `## You` and the text |
| Assistant message | `## Claude` (or Codex) once per reply, then the texts unchanged |
| Tool call | `- Used Search mail (completed)` |
| Approval | `- Asked to allow Send email: approved` |
| Question | each question in bold, its options, and the answer or "skipped" |
| Notice | `_Stopped_` |

Tool inputs and outputs are left out: they can hold whole emails and make the export noisy.

### File name

`exportFileName(title)` lowercases the title, keeps letters and digits, joins words with `-`,
caps the result at 60 characters and adds `.md`; an empty result becomes `conversation.md`.
