# 001: Set up desktop mutation testing

**What to build:** StrykerJS with the Vitest runner is installed and has two configs. The security config fails a run below 80 percent; the other config only reports. A first run on one existing module proves the setup works, so every later [M80] ticket can rely on it.

**Blocked by:** None (can start immediately)

**Status:** done (built and tested)

**Phase:** Phase 1: Secret rule fix and external agent approval

**Type:** HITL (a native arm64 shell on the Mac; the agent shell runs Rosetta x64)

- [x] Check: a dry run of the security config on one existing module completes and prints a score; the existing unit suite still passes unchanged.
- [ ] Installed from a native arm64 shell, never from the agent shell; the agent shell's installed modules are not changed.
- [x] Security config: break threshold 80 percent. Report-only config: never fails a run.
- [ ] The security config fails when the score drops below 80 percent (shown once on purpose, then put back).
- [x] Incremental runs re-test only changed code; a full run works for nightly or release use.
- [x] How to run both configs, incremental and full, is written in the contributor test docs.
- [x] Merged to the private integration branch, tests green, type check and build pass.
