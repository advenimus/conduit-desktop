# Overnight build, 2026-12-03

Everything I could build without you is built, tested and merged into the local branch `advenimus/headless-remote`. Nothing was pushed. Production was not touched.

## Done

- Phases 1 to 5 of the desktop rework are merged: 89 ticket branches, about 8,300 unit tests, every live suite that covers them passing.
- Tonight added: trusted vaults (063, 064, 065, 065a, 066, 073), the tray on macOS (072), agent screen tools with no window (069, 070), locking a vault in use (052), scheduled chats (078, 079, 080, 081).
- One held build: 071 (new remote-screen view, noVNC removed) is on `build/071-vnc-frame-viewer`, not merged. It waits for your VNC checklist.

## Decided by default while you were away

You may revisit any of these. Each is marked in `build/README.md` and its ticket.

- D4 to D10: see `build/README.md`.
- D11: no extra notice that trusted vaults stayed open; the tray count is the summary.
- D12: one team-wide "Agent trust" switch, off by default, admins only, logged.
- D14: scheduled chats checked by both server and app; local mode and signed out count as Free.
- Ticket 066: the idle lock also skips trusted vaults (the spec said so; my first instruction was wrong).

## Your checklists (hands-on)

1. Keychain check, about 5 minutes: `build/findings/061-keychain-gap-and-team-vaults.md`.
2. VNC on a Mac (Screen Sharing) and on Windows: `build/findings/059-vnc-in-the-main-process.md`. Then I merge 071.
3. The real Touch ID prompt at app start (tests use a stand-in).
4. Tray notifications as macOS draws them, and Start at login, on a signed build.

## Decisions only you can make

1. Keychain and run-as-Node fix (decision 10.9 in the spec).
2. Phone encryption approach (ticket 085). This unblocks the phone phase, tickets 088 to 101.
3. Linux with no system keyring: today the session and team key fall back to unencrypted storage.
4. SSH and RDP entries still send their passwords to the window part of the app. 071 removed this for VNC. Same fix for SSH and RDP?

## Before any release (production steps, not done)

- Deploy the team "Agent trust" schema and call (073) to production.
- Deploy the `scheduled_runs_allowed` function (081) and add `scheduled_chats_enabled` to every production tier row. Without it, Pro and Team users are refused scheduled runs.
- `codex login` again; the `~/.codex/AGENTS.md` note; remove the old AI side panel; release notes (team vaults lock on close).
- Shipped-app bugs found during the build: ed25519 key issue (1 in 256), team audit names dropped, relaunch race after local mode (fixed on this branch only).

## Needs real devices or you

028 (iOS check), 057, 058, 060 (Windows and Linux spikes), 074, 075 (Windows and Linux), 076 (signed soaks), 082 (final real-provider check), 083 (iOS mutation setup), 084 (relay spike), 086 (iOS push spike).

## Model test

Ticket 081 was built twice from the same brief. Sonnet high and Opus medium used about the same time and tokens. Sonnet's version let local mode skip the paid gate; Opus's matched the existing cloud backup gate. Opus's was merged. One data point, but it backs keeping Opus on anything that decides access.
