# 090: Pair from the phone

**What to build:** The phone scans the host's QR code, the user confirms the short code, and the pairing keys are kept in the Keychain on this device only.

**Blocked by:** 083 (Set up iOS mutation testing), 089 (Pair a remote from the host)

**Status:** done (built and tested)

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** HITL (iOS device with a camera)

**Findings:** [findings/085-handshake-library.md](../findings/085-handshake-library.md), test vectors in [findings/085-vectors/](../findings/085-vectors/). Short answer: the same protocol on CryptoKit only (a spike version already matched the desktop byte for byte), run against the same vector files; one Keychain item per link, `AfterFirstUnlockThisDeviceOnly`, not synchronizable, no biometric access control, in an access group the notification extension can share; Keychain tests need a signed test host.

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] iOS package tests: the phone side of the handshake; keys stored this-device-only; a wrong code fails the pairing.
- [x] The app gains camera and QR scanning.
- [x] Mutation run (Muter) on the security parts touched here (the phone side of pairing) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Merged to the private integration branch, tests green, type check and build pass.
