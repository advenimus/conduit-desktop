# 063: Grant and remove trust

**What to build:** The user can make a vault a trusted vault by typing its master password again after a plain warning of what agents can then do. The trust badge shows everywhere. Trust turns off with one click and no password. "Trust this vault" is offered in the vault list and in a chat paused because its vault is locked.

**Blocked by:** 026 (Vault panel), 052 (Locking a vault that chats are using), 062 (Live suite skeleton: trust)

**Status:** done (built and tested)

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** AFK

**Findings:** check 061, [findings/061-keychain-gap-and-team-vaults.md](../findings/061-keychain-gap-and-team-vaults.md) (any program running as the user can open what Conduit seals with the OS store, so never seal anything for trust; keep trust in memory plus a non-secret settings flag; the warning must not claim the keychain keeps other programs away).

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: trust needs the correct master password; a wrong one grants nothing; one click removes trust; nothing new is written to disk for trust.
- [x] Live suite `trust`: grant, see the badge, remove.
- [x] A team vault can be trusted only if a team admin allows it (wired in the team admin ticket).
- [x] Mutation run (StrykerJS, security config) on the security parts touched here (trusted vault unlock) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Merged to the private integration branch, tests green, type check and build pass.

## What trust stores, and the seams left for 064 to 066 and 073

Decided while building (2026-12-03), following findings 061 (never seal anything for trust):

- **Stored:** one non-secret record per trusted vault on this computer, in `settings.json` under `trusted_vaults`: `{ vaultId, kind, path, grantedAt }` (`vaultId` is the open-vault id: a personal vault's lineage id, a team vault's id; `path` is the personal vault's file, kept so a locked vault shows its badge and start unlock can find it). No password, key, sealed file or Keychain item. The saved-unlock material (`auto-unlock/*.auto.enc`) is not reused or touched. The vault's key and master password stay where they already are while it is open: main-process memory.
- **Who can change it:** only `vault_trust_grant` (open, unlocked vault plus its master password typed again, compared with the password main holds) and `vault_trust_remove` (no password). `settings_save` keeps main's `trusted_vaults`, so a settings screen can neither grant nor bring back trust. Renaming a vault file moves its record.
- **Remove** deletes the record and leaves the vault as it was (open stays open). Trust-ending triggers (065) should call `removeTrust` and then lock the vault if no other rule keeps it open.
- **Seams:** `isVaultTrusted(vaultId)` and `trustedVaults()` in `electron/ipc/vault-trust.ts` for 064 and 066; `teamTrustAllowed` in `trustDeps` returns false until 073 wires the team admin policy (team vaults cannot be trusted now, and show no "Not trusted" link). 064 must check that a vault opened at start from `path` has the record's `vaultId` before treating it as trusted, since a different file can sit at the same path.
- **"Trust it instead"** on a paused chat (personal vault, locked by the user) runs the normal unlock, then opens the trust dialog once the vault is open: the password is typed twice, which keeps the unlock dialog's takeover and recovery handling in one place.
- `team-vault-needs-admin` stays pending for 073.
