# 094a: Always-ask answers from the phone are signed by a Face ID key

**What to build:** Decided by the owner on 2026-12-07 (D23 in the build README). At pairing, the phone makes a key in its Secure Enclave that can only sign after Face ID or the passcode (biometry or device passcode, freshly checked, invalidated if Face ID enrolment changes per the access control chosen), and sends its public key to the host inside the encrypted pairing. The host keeps it with the link. Every answer to an always-ask question that is not Deny carries a signature with that key over the host's offer (question id, call tag, offer id, expiry and a host nonce). The host checks the signature before acting; without a valid one it refuses with `not_verified`. Existing pairings without a key must pair again to answer always-ask questions from the phone (normal questions keep working). Both sides: desktop host (pairing, link store, remote approvals) and iOS (pairing, Secure Enclave key, signing before `question.answer`).

**Blocked by:** 090, 093, 094 (host side)

**Status:** ready-for-agent

- [ ] Tests written first on both sides
- [ ] The key is created at pairing, never leaves the Secure Enclave, and its public key reaches the host only inside the encrypted link
- [ ] Host refuses an always-ask approval with no signature, a bad signature, a signature over another offer, or an expired offer; Deny needs no signature
- [ ] Live: the stand-in phone signs with a software key in tests; the real iOS app signs on the simulator (Face ID simulated)
- [ ] Contracts updated in `docs/PAIRING.md` and `docs/REMOTE_LINK.md`
- [ ] Security parts at 80 percent mutation on both sides
