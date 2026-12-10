# 055: Use your own API key

**What to build:** Decision D10: Conduit never asks for, stores, shows or forwards an API key. The user signs the provider's own program in with their key (`claude auth login --console`; `codex login --with-api-key` with the key piped on stdin), and Conduit only detects and shows the active method through the existing sign-in check, with plain help on how to do it in each program. The environment Conduit builds keeps dropping every key and token (decided by default on 2026-12-03 while the owner was away; the owner may revisit). Using the user's own API key stays an option for each provider, set up as the decision says, without Conduit handling provider credentials.

**Blocked by:** 035 (Claude install check and sign-in method), 044 (Codex chats stream a reply)

**Status:** done (built and tested)

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: with the option on, the agent's environment uses the chosen method and the active method is shown; with it off, a stray key still never reaches the agent.
- [x] Merged to the private integration branch, tests green, type check and build pass.
