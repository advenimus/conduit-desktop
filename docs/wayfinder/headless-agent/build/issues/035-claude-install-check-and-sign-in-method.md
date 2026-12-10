# 035: Claude install check and sign-in method

**What to build:** Owner decision D4: Conduit supports the Claude Code and Codex versions the provider stand-ins were recorded against (Claude Code 2.1.335 with Agent SDK 0.3.335; Codex 0.173.0). On a version older than the oldest tested one it refuses to start a chat, with a plain message naming the version needed and how to update. On a newer, untested version it starts the chat and shows a quiet note once. Settings, AI shows each program's version against the tested one. (decided by default on 2026-12-03 while the owner was away; the owner may revisit) Conduit finds the user's own Claude Code install, checks its version against the supported range, and shows install help when none is found. It builds the agent's environment by hand, so a stray API key in the user's environment cannot silently beat their subscription, and it shows which sign-in method is active.

**Blocked by:** 025 (New shell layout), 033 (Provider stand-ins)

**Status:** done (built and tested)

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

**Findings:** spike 031, [findings/031-claude-provider-checks.md](../findings/031-claude-provider-checks.md) (show the sign-in method from `accountInfo()` and `credential_expires_at`, not `apiKeySource` alone; never show the email or organisation `accountInfo()` returns).

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: finds Claude in the known install paths even when the app was launched without the shell's path; a version outside the supported range is shown as unsupported; none found shows install help; a stray API key in the parent environment does not reach the agent's environment.
- [x] Integration (provider stand-ins): the active sign-in method from the start-up message is shown.
- [x] Conduit never shows a Claude login screen and never reads, stores or forwards provider credentials.
- [x] The provider is labelled "Claude", not "Claude Code" as a product name.
- [x] Merged to the private integration branch, tests green, type check and build pass.
