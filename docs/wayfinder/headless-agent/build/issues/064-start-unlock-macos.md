# 064: Start unlock (macOS)

**What to build:** At each app start, one prompt lists the trusted vaults. One Touch ID opens every one that has it set up; the rest ask for their password. Skipping leaves chats waiting. After that, agents use them with no prompts until the app quits.

**Blocked by:** 063 (Grant and remove trust)

**Status:** done (built and tested)

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** AFK

**Findings:** check 061, [findings/061-keychain-gap-and-team-vaults.md](../findings/061-keychain-gap-and-team-vaults.md) (Touch ID reuses Quick Unlock's `.bio.enc` entries and is app logic only, a convenience rather than protection against programs running as the user; open each vault from its own entry and add no new sealed file).

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: one prompt lists every trusted vault; one Touch ID opens all that have it; the rest ask for their password; skipping leaves chats waiting.
- [x] Live suite `trust`: start unlock after a restart.
- [x] Mutation run (StrykerJS, security config) on the security parts touched here (trusted vault unlock) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Merged to the private integration branch, tests green, type check and build pass.

## How start unlock works, and what 065, 066, 072 and 074 should know

Decided while building (2026-12-03), following findings 061:

- **Rules** in `electron/ipc/start-unlock-rules.ts` (`StartUnlock`, a security part), wired in `electron/ipc/start-unlock.ts`. One instance per main process: `begin()` lists once per app start (null after that, or when nothing is listed); `withTouchId()`, `withPassword()` and `end()` (Not now, or everything open). Nothing opens through it before `begin` or after `end`.
- **Listed:** each trust record of kind personal whose file exists and whose lineage at that path equals the record's `vaultId`. Team records are skipped (none can exist before 073). Before each open the lineage is checked again, and if the vault that opened has another id it is locked again.
- **Touch ID:** one prompt via the new `BiometricService.retrievePasswords(keys, reason)` (one `LAContext` prompt, then each vault's own lineage-keyed `.bio.enc`). No new sealed file; the gate stays inside the service. Opens use source `biometric_unlock` (a superseded entry is removed as in `biometric_unlock`), passwords use `vault_unlock`, so the startup attempt and the auto-unlock proof treat them as a person's unlock.
- **Renderer:** `runStartupVault` asks main for the list right after the startup plan, leaves a trusted startup vault without a saved unlock to the prompt (no unlock dialog of its own), and shows the prompt after the plan when a listed vault is still locked. A trusted vault that opened by its saved automatic unlock is not asked again. The escape hatch (Shift at launch, `--no-startup-vault`) skips only the startup vaults; the prompt still shows, since it opens nothing without a person.
- **Not changed:** the prompt runs once per process, so closing the window and showing it again never asks again (066 keeps trusted vaults open on close). A vault whose open needs a takeover or a recovery choice says "Open it from the vault list to finish."; the unlock dialog keeps that handling. The phone's "host needs unlock" waits for pairing.
- **Live:** `trust` / `start-unlock-after-restart`, with Touch ID answered by the launcher's `CV_FAKE_TOUCH_ID` switch (`scripts/verify/lib/fake-touch-id.mjs`). The real `LAContext` prompt is not driven by any test.
