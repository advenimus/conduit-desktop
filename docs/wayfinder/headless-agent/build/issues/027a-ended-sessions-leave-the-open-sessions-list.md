# 027a: Ended sessions leave the Open sessions list

**What to build:** A session that ends by itself leaves the session record, so it leaves the "Open sessions" list and every rule that reads the record (the secret typing rule's destination, session claims, the action log's asset, the lock scope). Found while building 027: a remote shell that exits, an SSH connection that drops, an RDP or VNC server that disconnects, a web page that closes itself, a command that finishes or a local shell that exits stayed in the record, because the record only lost a session when something closed it on purpose, and `connection_list` swept out dead sessions only when an agent called it. Root cause: no session manager told the record that one of its sessions ended; each manager now reports every session that ends, whatever ended it, and the record follows those reports in one place. `connection_list` no longer sweeps (the sweep also dropped a VNC session whose viewer had not connected yet); an ended session's asset is listed again as a saved connection with `status: "disconnected"`, which an agent opens again with `connection_open_entry`. A record's status is always `connected`. It stays on the private integration branch until the whole rework ships.

**Blocked by:** 027 (Tab strip and "Open sessions" list)

**Status:** done (built and tested)

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Before any fix: a failing test at the seam where each manager learns a session ended (terminal for SSH and local shells, RDP, VNC, web, command) shows the session is not reported.
- [x] Unit, at each manager: a session the far side ends is reported once; a session closed by its user or an agent is reported; a session that never opened is not; a session replaced under the same id does not end its successor.
- [x] Unit, web: a page that closes itself ends a session with no other tab and tells the window why; a sub-tab whose page closes itself leaves the session open; closing a tab or the session is not taken for the page closing itself.
- [x] Unit: the session record forgets every session a manager reports ended, in one place; the explicit record deletes next to a manager close are gone.
- [x] Unit, at the socket request handler: `connection_list` lists every session in the record and no longer drops one by checking its connection.
- [x] Unit, command IPC: a rerun in the same tab keeps its record when the run before it ends; a run that ends while it starts (a GUI app) leaves no record.
- [x] Live suite `mcp`, scenario `session-ends`: the recording SSH server drops an agent's session; it leaves the Open sessions list and `connection_list`, which lists the asset as saved again; the agent opens it again. Suites `smoke`, `mcp`, `approvals` and `lifecycle` pass.
- [x] The features doc says a session that ends by itself leaves the list.
- [x] Nothing from this ticket goes to a public branch.
- [x] Mutation run (StrykerJS, security config) on the new security part (`electron/services/session-ends.ts`, added to `securityParts`) reaches 80 percent.
- [x] Merged to the private integration branch, tests green, type check and build pass.
