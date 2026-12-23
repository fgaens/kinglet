## 1. Identity, name and run mode

- [x] 1.1 Pass the locked profile identity into `ServerConfig` from `bin.ts` and `managed.ts`, and
  name the file in the malformed-identity error. Test a restart in another mode, a copied profile
  and a malformed identity that stays untouched.
- [x] 1.2 Store the name in `userdata/environment.json` with the OS default. Test trimming, the
  64-character limit, control characters, clearing, a corrupt file, a failed write and the
  `scutil` timeout falling back to the host name without `.local`.
- [x] 1.3 Pass the run mode as a `serve` parameter in the managed entry and through
  `KINGLET_RUN_MODE` for the desktop child, read and deleted before any layer loads. Test all
  three modes, an unknown value and that an agent subprocess does not inherit it.

## 2. Health

- [x] 2.1 Add `last_synced_at`, `last_error` and `last_pass_at` to accounts with a backfill, and
  write them through `MailStore.recordPass`. Test that a retry keeps the error, that a
  re-sign-in keeps the last success, and a restart.
- [x] 2.2 Record each account's automation outcome without changing its decisions. Use fake
  agents to test `off`, `working`, each hold reason, two accounts that disagree, account
  removal, and that `lastTriageAt` ignores skipped batches.
- [x] 2.3 Add the overall status function with a table test covering every rule, including
  `noAgent` attention before mail arrives, a `notFound` mailbox and no accounts.

## 3. Service and contracts

- [x] 3.1 Add the environment schemas and the three RPCs. Assert the exact description keys and
  that every RPC is refused without the sign-in key.
- [x] 3.2 Add the `Environment` service and stream. Test the first value, a sync completion
  within two seconds, no repeat without a change, a rename seen by two subscribers, and no agent
  discovery while nobody subscribes.

## 4. Web

- [x] 4.1 Add Settings → Environments with the deep link, live data, inline rename, error
  messages and the no-agent link. Test each spec scenario and the phone-width layout.
- [x] 4.2 Add the sidebar footer status. Test ok, degraded, attention, connecting, signed out
  and a lost socket.

## 5. Documentation and verification

- [x] 5.1 Document environments, their names and the health states in the README, and update the
  roadmap in `openspec/ideas/linked-mail-host.md`.
- [x] 5.2 Run `pnpm typecheck`, `pnpm lint`, `pnpm fmt:check`, `pnpm test`, `pnpm test:it` and
  `openspec validate add-mail-host-environments --strict`. Check the section in the desktop app
  in app-owned mode, and with a standalone server in a browser.
