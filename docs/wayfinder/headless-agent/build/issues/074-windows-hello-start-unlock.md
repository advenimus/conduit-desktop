# 074: Windows Hello start unlock

**What to build:** Decided by the owner on 2026-12-03: see D13 in the build README. On Windows, one Windows Hello prompt opens every trusted vault that has it set up at start, matching Touch ID on macOS.

**Blocked by:** 060 (Spike: Windows Hello and TPM prompts), 064 (Start unlock (macOS))

**Status:** done; owner or hardware step left: Windows Hello start unlock on a Windows machine

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** HITL (Windows machine with Windows Hello)

**Findings:** [findings/060-windows-hello-from-docs.md](../findings/060-windows-hello-from-docs.md) (from the docs, not yet run on Windows; ends with the owner checklist for the beta check).

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: start unlock logic with Windows Hello faked: one prompt opens all vaults set up for it, the rest ask for their password.
- [ ] Windows test path: start unlock on a real Windows machine.
- [x] Mutation run (StrykerJS, security config) on the security parts touched here (trusted vault unlock on Windows (OS-only code may be noted harmless with the real-machine check as cover)) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Merged to the private integration branch, tests green, type check and build pass.

## How Windows Hello works, and what 075 and the Windows beta check should know

Decided while building (2026-12-07), following the findings above and D13:

- **One seam, two gates.** `BiometricService` (`electron/services/vault/biometric.ts`) is now one `GatedBiometricService` with a `BiometricGate` port (`biometric-gate.ts`): `macTouchIdGate` (the Swift `LAContext` helper, unchanged) and `windowsHelloGate` (`windows-hello.ts`). Sealing, the `.bio.enc` files, one prompt for several vaults and the start unlock rules are shared, so Windows Hello opens vaults exactly as Touch ID does. Linux keeps the stub.
- **Windows gate.** Windows PowerShell 5.1 runs the WinRT `UserConsentVerifier` through `IUserConsentVerifierInterop.RequestVerificationForWindowAsync` with the focused (else any shown) Conduit window. Windows before build 22000 offers no Quick Unlock. With no window shown nothing is asked, so a tray-only Conduit (075) cannot ask Windows Hello until its window opens. The answer rules are in `windows-hello-rules.ts` (a security part): only one exact `Verified` line opens anything.
- **Words.** The start unlock rules take the prompt's name from main (`biometricName`), and the window uses `src/lib/biometric-copy.ts`: "Windows Hello" on Windows, the old Touch ID words on macOS. Settings, Security now shows Quick Unlock on Windows too. IPC names and the `touchId` field are unchanged.
- **A failed prompt falls back to passwords** (asked by the orchestrator on 2026-12-07). When the prompt fails for any reason other than a cancel (not set up, turned off by policy, no window, Windows before build 22000, the helper could not run), `StartUnlock.withTouchId` returns each targeted vault as not opened with the reason, so each row shows its password box. A cancel (`BiometricCancelledError` from `biometric-gate.ts`) still rejects and keeps the button to try again. The macOS helper exits with status 1 for a cancel, so its answer is now read from the failed run too; before, a Mac cancel surfaced as a raw "Command failed" error.
- **Not changed:** automatic unlock's "Use Touch ID instead" stays macOS only (the dialog checks for macOS), so Windows has no Windows Hello proof for turning automatic unlock on yet.
