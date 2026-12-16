## 1. Contracts

- [ ] 1.1 Add `cleanup` to `AccessLevel` with the label "Clean up" and a hint; verify `pnpm typecheck` passes

## 2. Server

- [ ] 2.1 Replace `approved(request, never?)` with `approved(request, needs)` in `MailTools.ts`; verify the existing token and approval tests still pass
- [ ] 2.2 Let `cleanup` move mail to Trash and refuse a batch that holds mail already in Trash; verify with tests for `move_messages`, `delete_messages`, the mixed batch and the `triage` refusal
- [ ] 2.3 Add the `unsubscribe` tool (fetch when needed, earlier request, approval text); verify with tests for each scenario in `specs/mail-mcp/spec.md`

## 3. Web

- [ ] 3.1 Offer Clean up in `AgentAccessSection.tsx`; verify with a component test that picks it and reads its line

## 4. Docs

- [ ] 4.1 Update the level table and the sentence below it in `README.md`; verify both match `specs/agent-access/spec.md`

## 5. Verification

- [ ] 5.1 Run `pnpm typecheck`, `pnpm lint` and `pnpm test`; smoke test with a Clean up token from Claude Code: unsubscribe, move a mail to Trash, try to delete it from Trash, try `send_email`
