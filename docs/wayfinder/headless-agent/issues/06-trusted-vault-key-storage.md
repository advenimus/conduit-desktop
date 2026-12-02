# Trusted vault key storage

Type: research
Status: resolved
Blocked by: none

## Question

A "trusted vault" stays ready for agents to open with no prompt while the user is logged in. That means a vault key kept on disk or in memory. How safe can this be?

- What protection does Electron `safeStorage` really give on macOS (Keychain, per-app access), Windows (DPAPI, per-user), and Linux (libsecret, kwallet, and the weak `basic_text` fallback)? How can the app detect a weak Linux backend?
- What do the existing auto-unlock store and biometric unlock path already do (see `docs/AUTO_UNLOCK.md` and the vault services under `electron/services/vault/`)? What is stored, where, and under which protection?
- What are the realistic attacks on a key kept ready for agents: other processes run by the same user, malware, a stolen laptop while asleep or locked, a backup copy of the data folder, a rogue local process talking to the MCP socket?
- What extra guards are available per platform (Touch ID / Windows Hello gates, screen-lock detection, keeping the key only in memory)?

Give a plain table of protection per platform and a list of the attacks each one does and does not stop.

## Answer

**Recommendation.** Option "A+": a trusted vault stays unlocked in memory for the app run, opened once per app start by a person. Agents and a paired phone use it with no prompt. The window has its own unlock. No new secret on disk. This differs from settled item 4 ("no prompt while logged in"); Trusted vault lifecycle must reconcile them with the user.

Key findings:

- `safeStorage`: macOS Keychain, but a run-as-Node gap may let a same-user program act as Conduit (untested). Windows: any same-user process can decrypt. Linux: depends on the secret store; `basic_text` is unprotected.
- Sealing the key is no stronger than today's auto-unlock.
- Biggest risk: `{{cred:}}` refs typed into a destination the agent picks skip the reveal prompt.
- The MCP hold cannot apply to trusted vaults. Socket identity is self-declared. The main process keeps no audit of socket calls.
- Lock rules must change: close-to-tray, a separate UI lock, idle and screen lock, no takeover, trust ends on sign-out and quit.
- Guard rails include a team admin flag, per-session agent tokens, closing the ref path, time-limited phone grants (never reveal approval) and a main-side audit log.

Not verified:

- Whether the run-as-Node gap opens the Keychain item.
- The Windows pipe's real access rules; socket peer checks.
- Windows Hello, TPM and Secure Enclave prompt behavior.
- Every typing handler in `server.ts`.

Findings: branch `research/trusted-vault-key-storage`, file `docs/research/trusted-vault-key-storage.md` (local branch, not pushed).
