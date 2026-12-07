# 094a: Always-ask answers from the phone are signed by a Face ID key

**What to build:** Decided by the owner on 2026-12-07 (D23 in the build README). At pairing, the phone makes a key in its Secure Enclave that can only sign after Face ID or the passcode (biometry or device passcode, freshly checked, invalidated if Face ID enrolment changes per the access control chosen), and sends its public key to the host inside the encrypted pairing. The host keeps it with the link. Every answer to an always-ask question that is not Deny carries a signature with that key over the host's offer (question id, call tag, offer id, expiry and a host nonce). The host checks the signature before acting; without a valid one it refuses with `not_verified`. Existing pairings without a key must pair again to answer always-ask questions from the phone (normal questions keep working). Both sides: desktop host (pairing, link store, remote approvals) and iOS (pairing, Secure Enclave key, signing before `question.answer`).

**Blocked by:** 090, 093, 094 (host side)

**Status:** built on 2026-12-07 (desktop `build/094a-signed-answers`, iOS `build/094a-signed-answers`), waiting for review.

Choices made while building (the owner may revisit): the public key travels as the raw uncompressed P-256 point (65 bytes, 130 lowercase hex) in the phone's confirm message; the signature is r and s (64 bytes) in base64url; the access control is `privateKeyUsage` + `biometryCurrentSet` or `devicePasscode` with `whenPasscodeSetThisDeviceOnly` (a newly enrolled face never satisfies the biometry branch; the passcode branch keeps the D16 "Face ID or the passcode"). An expired offer keeps answering `expired` (not `not_verified`), so the phone knows to fetch the question again. The iOS simulator's Secure Enclave refuses any user-authentication access control (LocalAuthentication -1020), so simulator builds only ask Face ID themselves right before signing; `scripts/check-approval-key-device.sh` in the iOS repo proves device builds have no such step. The access control itself can only be proven on a real iPhone.

- [ ] Tests written first on both sides
- [ ] The key is created at pairing, never leaves the Secure Enclave, and its public key reaches the host only inside the encrypted link
- [ ] Host refuses an always-ask approval with no signature, a bad signature, a signature over another offer, or an expired offer; Deny needs no signature
- [ ] Live: the stand-in phone signs with a software key in tests; the real iOS app signs on the simulator (Face ID simulated)
- [ ] Contracts updated in `docs/PAIRING.md` and `docs/REMOTE_LINK.md`
- [ ] Security parts at 80 percent mutation on both sides
