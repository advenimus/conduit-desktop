# 095: Rewind and session pictures on the phone

**What to build:** Long-press your own message to rewind, with a one-time tip. Session pictures refresh only while on screen and cannot be saved or shared.

**Blocked by:** 093 (iOS Chats area behind Face ID or passcode)

**Status:** built; gap being closed (2026-12-09)

**Left:** a test that session pictures cannot be saved or shared.

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** AFK

**Host side built on 2026-12-03 (branch `build/095-099-host`); the iOS part is still open and waits for 093.** The host contract the phone follows is `docs/REMOTE_LINK.md`: `chat.rewind_plan` and `chat.rewind` (the desktop's own rewind path and confirm step; sessions stay open unless `closeSessions`, D7), `chat.picture` (a saved screenshot fetched from its encrypted file on request; tool results name their pictures without data; D6's 30 days hold), and `chat.sessions`, `session.watch`, `session.unwatch` (pictures of only the sessions the chat owns, taken every 2 seconds only while watched, pushed when changed, never kept by the host). The phone's long-press with its one-time tip, the confirm sheet, and showing pictures only on screen without save or share are for the phone build after 093.

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green. (Host side.)
- [x] iOS package tests: long-press rewind sends the rewind to the host; pictures refresh only while visible. (iOS tests: `ChatRewindTests`, `SavedPictureTests`, `SessionPicturesModelTests`. The host refreshes a session picture only while the phone watches it: `host-link-rewind-pictures.test.ts`.)
- [x] Unit: the host applies a remote rewind like a local one. (`electron/ipc/__tests__/remote-chats.test.ts` "rewinds through the same path as the desktop", `host-link-rewind-pictures.test.ts`; live `pairing` `rewind-from-the-remote`.)
- [x] Merged to the private integration branch, tests green, type check and build pass.
