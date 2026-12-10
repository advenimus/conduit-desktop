# 104: Linux with no key store stores nothing unencrypted

**What to build:** Decided by the owner on 2026-12-03 (D20 in the build README). On a Linux computer with no system key store, Conduit never saves the session or the team key unencrypted. The user signs in and unlocks again at each start, and a short note says why. Every other place that falls back to plain storage is checked and follows the same rule.

**Blocked by:** None (can start immediately)

**Status:** done; owner or hardware step left: Linux VM check with the beta

- [x] Tests written first, simulating a Linux computer with no key store on this Mac
- [x] Nothing secret is written unencrypted; existing unencrypted copies are removed at the next start
- [x] The note shows once per start, in plain words
- [x] Security parts at 80 percent mutation
- [ ] Checked on the owner's Linux VM with the beta
