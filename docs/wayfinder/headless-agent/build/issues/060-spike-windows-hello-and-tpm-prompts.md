# 060: Spike: Windows Hello and TPM prompts

**What to build:** Find out how Windows Hello and TPM prompts behave, since the biometric path on Windows is a stub today.

**Blocked by:** None (can start immediately)

**Status:** done; owner or hardware step left: Windows Hello check on a Windows machine

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** HITL (Windows machine with Windows Hello)

**Findings:** [findings/060-windows-hello-from-docs.md](../findings/060-windows-hello-from-docs.md) (from the docs, not yet run on Windows; ends with the owner checklist for the beta check).

- [ ] Answer: Can one Windows Hello prompt open several trusted vaults?
- [ ] Answer: What do TPM prompts look like and when do they appear?
- [ ] Answer: What does it take to replace the stub?
- [x] Findings written up and linked from the tickets they gate: 074 (Windows Hello start unlock).
- [x] Merged to the private integration branch, tests green, type check and build pass.
