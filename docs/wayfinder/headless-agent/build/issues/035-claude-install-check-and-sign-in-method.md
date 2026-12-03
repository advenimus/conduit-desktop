# 035: Claude install check and sign-in method

**What to build:** Design decision needed from the owner first: Which Claude Code and Codex versions are supported, and how that is shown to the user. (Decision D4 in the build README.) Conduit finds the user's own Claude Code install, checks its version against the supported range, and shows install help when none is found. It builds the agent's environment by hand, so a stray API key in the user's environment cannot silently beat their subscription, and it shows which sign-in method is active.

**Blocked by:** 025 (New shell layout), 033 (Provider stand-ins)

**Status:** needs-owner-decision

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

**Findings:** spike 031, [findings/031-claude-provider-checks.md](../findings/031-claude-provider-checks.md) (show the sign-in method from `accountInfo()` and `credential_expires_at`, not `apiKeySource` alone; never show the email or organisation `accountInfo()` returns).

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: finds Claude in the known install paths even when the app was launched without the shell's path; a version outside the supported range is shown as unsupported; none found shows install help; a stray API key in the parent environment does not reach the agent's environment.
- [ ] Integration (provider stand-ins): the active sign-in method from the start-up message is shown.
- [ ] Conduit never shows a Claude login screen and never reads, stores or forwards provider credentials.
- [ ] The provider is labelled "Claude", not "Claude Code" as a product name.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
