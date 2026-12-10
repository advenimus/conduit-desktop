# 103: SSH and RDP passwords stay in the main process

**What to build:** Decided by the owner on 2026-12-03 (D21 in the build README). Opening an SSH or RDP entry sends only ids from the window to the main process, which reads the login from the vault itself and checks the plan lock, as VNC does after 071. The window part never receives an SSH or RDP password, key or passphrase. Quick connect may still send what the user typed, once.

**Blocked by:** None (can start immediately)

**Status:** done (built and tested)

- [x] Tests written first
- [x] Unit tests: SSH and RDP open from ids; no IPC answer to the window holds a password, key or passphrase
- [x] Live check watches every message to the window during SSH and RDP opens and finds no secret
- [x] Security parts at 80 percent mutation
- [x] Live suites `terminals smoke mcp` pass
