# 006a: Notes are masked in the main process

**What to build:** Plaintext `!!value!!` secrets left in notes, document bodies and knowledge article bodies (synced from older apps or imported, never converted to secret chips) leave the main process only as `[SECRET_n]` tokens, for every request that returns that text. Found while building 006: the socket server sent notes raw and only the separate MCP process masked them, so a program that talks to the socket directly got the plain values. Writes that keep a token get the stored value put back in the main process too, so the MCP process no longer needs the raw text and is no longer the only line of defence. Agents see the same masked text and refs as before; the user's own screens are unchanged. It stays on the private integration branch until the whole rework ships.

**Blocked by:** 006 (Secret typing rule (the leak fix))

**Status:** done (built and tested)

**Phase:** Phase 1: Secret rule fix and external agent approval

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Before any fix: a test at the socket request handler shows a raw value coming back from `EntryGetInfo`, and fails for that reason.
- [x] Before any fix: list every request type that returns notes, descriptions, knowledge text, document content, custom fields or history, in personal and team vaults, and record which ones send inline secrets raw.
- [x] Unit, at the socket request handler: `EntryGetInfo` notes, `EntryGetDocument` content and `KbRead` content show tokens; `KbSearch` neither matches a secret value nor quotes one in a snippet; text with no inline secrets is unchanged.
- [x] Unit, at the socket request handler: `EntryUpdateNotes`, `DocumentUpdate`, `KbWrite` (updating an article) and `KbImportNotes` put kept tokens back as the stored values, also when the id is a session id; a token the stored text does not have is refused and nothing is saved; a write to a missing entry reports its own error.
- [x] One masking module, in the main process. The MCP process passes text and tokens through and keeps no copy of it.
- [x] Live suite `mcp`, scenario `notes-secrets`, still passes through the MCP binary.
- [x] The knowledge base doc says what leaves over the socket without changing the stored format; the features doc says Conduit masks the text itself for every program that connects.
- [x] Nothing from this ticket goes to a public branch.
- [x] Mutation run (StrykerJS, security config) on the new security parts (the masking module and its request guard, added to `securityParts`) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Merged to the private integration branch, tests green, type check and build pass.
