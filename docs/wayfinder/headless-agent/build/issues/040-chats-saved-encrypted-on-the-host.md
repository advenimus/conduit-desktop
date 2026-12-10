# 040: Chats saved encrypted on the host

**What to build:** Chats are saved on the host as they go, encrypted, with the key in the OS secure store. Secrets are scrubbed before saving. Chats are never synced to the cloud.

**Blocked by:** 030 (Prefactor: move every stored-secret caller to the async OS secure-store API), 036 (Tracer: a Claude chat streams a reply)

**Status:** done (built and tested)

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

**Findings:** spike 031, [findings/031-claude-provider-checks.md](../findings/031-claude-provider-checks.md) (stream uuids match the saved session; the provider transcript drops a call whose process died, so save pending questions in Conduit's own record).

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: the saved chat on disk is encrypted; the key lives in the OS secure store through the async API; known secret values never reach the saved file; messages saved before a crash survive it.
- [x] Live suite `chats`: send, quit, reopen: the chat is there.
- [x] No extra password is needed to open saved chats.
- [x] Nothing about chats goes to the backend.
- [x] Mutation run (StrykerJS, security config) on the security parts touched here (chat storage encryption and scrubbing) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Merged to the private integration branch, tests green, type check and build pass.
