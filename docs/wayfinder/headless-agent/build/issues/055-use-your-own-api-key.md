# 055: Use your own API key

**What to build:** Design decision needed from the owner first: How the own-API-key option is set up, given Conduit never handles provider credentials. (Decision D10 in the build README.) Using the user's own API key stays an option for each provider, set up as the decision says, without Conduit handling provider credentials.

**Blocked by:** 035 (Claude install check and sign-in method), 044 (Codex chats stream a reply)

**Status:** needs-owner-decision

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: with the option on, the agent's environment uses the chosen method and the active method is shown; with it off, a stray key still never reaches the agent.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
