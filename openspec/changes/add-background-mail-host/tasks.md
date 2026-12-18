## 1. Desktop packaging

- [ ] 1.1 Package the standalone host with pinned, verified Node inputs and licenses. Check
  both slices, signed helper and app, unchanged fuses and the LaunchAgent plist. Measure size.
- [ ] 1.2 Exercise the service with a disposable profile in a signed installation. Verify
  registration, Finder activation, independent Quit, approval status and clean shutdown before
  wiring up the desktop UI. Record any release-only checks still outstanding.

## 2. Server

- [ ] 2.1 Guard the full server scope with exclusive profile ownership. Race real processes on
  different ports, including a symlink alias. Check only one migrates and syncs, separate homes
  work and a forced exit releases ownership.
- [ ] 2.2 Persist the profile UUID under the lock. Test enrollment, a missing or replaced
  managed directory, explicit overrides and distinct errors for contention and I/O failure.
- [ ] 2.3 Implement managed entry, login-shell PATH, bundled web assets and loopback binding.
  Verify agent discovery, OAuth callback, busy port recovery and an ignored external host override.
- [ ] 2.4 Publish startup stages and ready-only sign-in through the private socket. Test directory
  permissions, long paths, stale sockets, slow migrations, redaction and ordinary CLI output.
- [ ] 2.5 Implement bounded handoff waits, clean stop and crash limits. Test intentional exit,
  forced death, three failures, restart after a healthy minute and explicit retry.
- [ ] 2.6 Run service layers with fake mail and agents and no clients. Verify a rule, a reply
  draft, usage pause and interrupted-run recovery. Connect and check completed work is not repeated.

## 3. Desktop lifecycle

- [ ] 3.1 Add native mode controls and a recovery dialog. Test unsupported installation, saved
  custom path, approval, cancellation, external disablement and a standalone profile conflict.
- [ ] 3.2 Implement enable, disable, retry and startup reconciliation. Simulate crashes during
  transitions, stop timeouts and a slow startup. Assert no competing server starts.
- [ ] 3.3 Verify the live attachment and guard requests before loading the window. Test UI
  preferences, navigation, sign-in and redaction. Reclaim a stale port and check that HTTP,
  session probes and WebSocket retries never deliver credentials to the substitute service.
- [ ] 3.4 Separate child shutdown from host detach. Verify ordinary Quit and reopen preserve
  the managed server start time, and recovery after a crash works without the mail window.
- [ ] 3.5 Add Restart to Update for managed operation. Test both modes, deferred installation,
  failed updates, relaunch after replacement, renewed approval and mismatched builds.

## 4. Documentation and verification

- [ ] 4.1 Document setup, profile conflicts, subscription use, sleep and alert limits, update
  behaviour and rollback in the README. Check instructions with a scratch profile.
- [ ] 4.2 Run `pnpm typecheck`, `pnpm lint`, `pnpm fmt:check`, `pnpm test`, `pnpm test:it`
  and `openspec validate add-background-mail-host --strict`. Smoke-test a signed Mac build
  with a test account. Enable, quit, deliver mail, verify the rule and draft before reopening,
  restart after a crash, log in again, update and disable. Check for duplicate processing,
  sign-in links in service logs and any remaining service after disablement.
