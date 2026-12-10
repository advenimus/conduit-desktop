# 069: VNC connects and logs in from the main process

**What to build:** VNC sessions connect and log in from the main process with the new VNC library, using the security types the spike proved, so a VNC session can run with no view.

**Blocked by:** 059 (Spike: VNC in the main process)

**Status:** done (built and tested)

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** AFK

**Findings:** spike 059, [findings/059-vnc-in-the-main-process.md](../findings/059-vnc-in-the-main-process.md) (pin `rfb2` to exactly 1.1.0; always pass a `security` list without TLSNone, TLSVnc and TLSPlain, which fail in Electron; X509 types only with a trusted certificate; run an incremental update pump, since TigerVNC sends no pixels for the first full request; any `close` Conduit did not start ends the session; add a keepalive or watchdog).

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: login with each proven security type against a fake server; frames are produced in the main process with no view mounted.
- [x] The VNC password for these sessions is read in the main process.
- [x] Merged to the private integration branch, tests green, type check and build pass.
