# Live verify harness

Runs the real Conduit app (Electron main process, Vite renderer, MCP server) against local Appwrite,
drives it with playwright-core, and reports pass or fail. An agent can run it end to end with no help.

```bash
npm run verify                  # every suite in scripts/verify/suites
npm run verify:sync             # node scripts/verify/run.mjs sync
npm run verify:mcp              # node scripts/verify/run.mjs mcp
npm run verify:agents           # node scripts/verify/run.mjs approvals external-agents
npm run verify:data             # backup, copies, lifecycle, password and resilience
npm run verify:trust            # node scripts/verify/run.mjs trust
npm run verify:pairing          # node scripts/verify/run.mjs pairing
npm run verify:chats            # node scripts/verify/run.mjs chats
npm run verify:scheduled        # node scripts/verify/run.mjs scheduled
node scripts/verify/run.mjs lifecycle     # one suite
node scripts/verify/run.mjs smoke --only two-devices --keep
node scripts/verify/run.mjs restyle       # the opt-in restyle suite (never part of all)
node scripts/verify/run.mjs vnc           # the opt-in VNC suite (a TigerVNC container on OrbStack)
node scripts/verify/run.mjs real-providers  # opt-in: chats on the real Claude Code and Codex (uses your plan)
node scripts/verify/run.mjs restyle --only settings
node scripts/verify/run.mjs --help        # options and the opt-in suites
```

Exit code: 0 when every phase, scenario and cleanup step passed (a pending scenario does not fail the
run), 1 on any failure, 2 on bad arguments. `--strict` makes a pending scenario fail;
`--before <dir>`, `--match` and `--record` are the restyle suite's (see below).

## Suites

Suites run in file-name order, whatever order the command names them in. Times are the sums of
scenario times in a full `npm run verify` with nothing else running (225 scenarios, about 39 minutes
in all); each suite alone adds about 8 s of setup.

| Suite | Scenarios | About | Skill | Covers |
|---|---|---|---|---|
| `approvals` | 15 (15 run) | about 1 min | `verify-agents` | Questions an agent's action raises in the app: an outside program asks to see a secret and Deny and Allow once are answered in the app's dialog; typing a credential into another asset (a local SSH server) asks first and Deny leaves it untyped, while its own asset's terminal asks too, saying the terminal could show it, and Allow once types it; a tab an agent opens gets the asset login only on the saved site, and a page script there asks while the field holds it; on a single-page app Conduit filled, the user's copy button works until an agent reaches the page, then the page may not write to the clipboard and a screenshot or read asks while the password is in the field or shown as text, and once the app signed in with no new page and the value is gone, reads ask nothing and the copy button works again while a page script still asks; on a page that keeps its removed login field in a variable, a screenshot and a read ask nothing after the sign-in, but a page script asks with the page-given-a-secret reason and Deny hands nothing back; an agent that fills a web asset's password into its password field with no question and then edits it with keys that ask nothing (Home, Right, a character), so the exact value is gone and a failed sign-in draws the edited value into a new field, still gets a question for a page script and a read, and Deny hands nothing back; an agent's page script on a site whose own worker serves its app script from cache is refused a worker of its own but can overwrite that cached script; a login page the worker loads with the planted code is neither filled on load nor filled unasked, and once no such page is left the site's workers and cache are removed and a login page after that is filled with no question; an agent opening an SSH asset on a server not trusted yet asks first with the host key fingerprint, Deny sends no password, Trust and connect trusts the key so the next open asks nothing, and a server whose host key changed is refused without a question; an external agent's Act call pops up a Once or Deny question in the app's dialog, the first answer (Deny with a note) wins and reaches the agent, Allow once runs it, and an agent that disconnects while asking has its question taken down; inside a Claude chat and inside a Codex chat on the provider stand-ins, Ask, Ask for changes and Full auto each ask for exactly the right actions, "This asset" covers the next calls of that kind on that asset, and the first answer wins; a question answered from "Needs you" resolves its chat card; with the window closed to the tray, a chat's normal question is answered with Allow once from its desktop notification and an always-ask one's notification offers only "Open to answer", which opens the chat on it |
| `backup` | 6 | about 150 s | `verify-data` | Local backup, rollback, restore as a new vault, cloud backup plan gate and downgrade, two vaults open (each backs up on its own, a restore goes into the vault the backup came from, locking one leaves the other backing up) |
| `chats` | 39 | about 4 min | `verify-chats` | Native Claude and Codex chats, always on the provider stand-ins. Runs today: the app's own check for Claude and Codex reaches only the stand-ins and every start is recorded; a Claude chat and a Codex chat reply in the Chat tab; the model button of a new chat lists both providers, a Claude chat changes model mid-chat, a Codex model from its menu starts a new chat on it that carries a summary (each chat pointing at the other), and the Codex chat changes model mid-chat with its next turn, each change noted in the chat; a chat picks its effort before the first message and changes it between replies (Claude Code gets `--effort` and a flag-settings change in one process, a Codex thread opens at the effort and takes a change with the next turn) and a saved chat shows its last effort after a restart; the model and effort set under Settings, Chats and agents, New chats survive a restart and start Claude Code on them; a chat is saved encrypted and is back after a quit and restart; two chats at once from the chat list, one running while the other is open; a Codex chat continues on its thread after a restart; rewind on an own message forks the conversation, returns the old text to the box, keeps the hidden part behind a marker and switches back to it; Settings, Chats and agents says Conduit keeps its copy of screenshots encrypted for 30 days and Claude Code and Codex keep their own, and offers "Delete screenshots now"; with two vaults open a chat limited to one is asked about that vault only and refused the other, and its reach pill in the message box changes its reach; a chat scenario cannot start a device without the stand-ins env; after a restart a chat that was running shows paused and nothing resumes until Continue; locking a vault a chat uses warns, pauses the chat and lets it carry on once the vault is open again; File > Lock all vaults warns once naming the chat, Cancel keeps both vaults open, going ahead pauses the chat and leaves the window in the app with both vaults as locked rows (not the Vault Hub) while the menu items with nothing to act on turn off, and Quit asks first with the tray's words; the chat header and the message box's controls stay inside the pane at 340 to 1000px; a reply with a wide table, long inline code, a long link and a long command wraps inside the chat at 340 to 1000px, the chat never scrolling sideways and only the table and the code block scrolling, each in its own box; a dialog opened from the chat list and its typed text survive the window crossing the fold into the single rail; with a chat open beside a live session, a box that outgrows the shell leaves the page as tall as the window and the wheel, scrollTo, scrollBy, scrollIntoView and focus cannot move it; a shell an outside agent opens gets a tab and a place in the Outside agents group of the Chats list (never in the Vaults pane), and the open tab stays the chat, or the session the user was in; a shell a chat's own agent opens (real MCP calls under the chat's session token, read from the Claude stand-in's exposed MCP config) is a sub-tab of the Chat tab with a row under its chat, no pane tab, side by side with the chat when the tab is 760px or wider and one at a time when narrower, and Pop out makes it a pane tab with its row kept under the chat, and Back to chat on the tab's bar puts it back as a sub-tab; Claude and Codex replies each start with a folded Thinking row that opens to the thinking text the provider shared (Markdown read), live and after a restart; with "Name chats automatically" on, a new Claude and a new Codex chat are named after their first message in the background (the reply does not wait), the list row and the header reveal the name once, a rename made meanwhile wins, and the names stay after a restart; beside a reply 200 tool calls long, the user allows a question in the chat and its agent prints 400 lines into a shell out of sight (one never shown, one that gave up its place on the graphics card, and one that lost the card on screen and prints bold text) while the reply streams and the user types and scrolls, and the window is never at work for more than 100 ms at a time (its own processor time, read from the app's tracing), with the shell never shown drawn only once shown, ending at its last line; that long chat stays put 3px above its end and after a slow scroll of 1px at a time while words arrive, keeps its place hidden and shown again (at its end and scrolled up), reaches the end in a jump made while words arrive and stays there when a session beside it makes it narrower, follows the reply again once the user answers a question they jumped to, and a tool row the user opened stays open when the reply ends; messages sent with Enter while a Claude or a Codex reply runs wait over the message box and are read together after the agent's step, in the same reply; Stop with a message on its way holds the list, starts nothing, and the next message takes the held ones along; Send now on one stops the reply and sends it alone, the others following (each of these for Claude and for Codex, worked with the real mouse and keyboard); Edit, Up, Remove, the 21st message refused with its text kept, and Cmd or Ctrl+Enter; waiting messages come back held after a quit, stay held through Continue and go with a deleted chat; one handed over as Conduit is killed comes back marked as maybe read and goes only on its own Send now, staying behind when a new message takes the others along; a vault lock holds the list. |
| `copies` | 5 | 105 to 145 s | `verify-data` | Conflict copies, user copies, side files, mass-change undo, two copies |
| `external-agents` | 5 | 30 s | `verify-agents` | Programs outside Conduit using its tools: an outside program connects over MCP, uses the vault tools and leaves nothing running; with "Allow external agents" off (the app's default) it is refused with the message, turned on in Settings > Chats and agents it connects and stays on after a restart, turned off again it is refused; one approval mode covers two external agents, starts at Ask for changes, changes to Full auto and Ask in Settings > Chats and agents and stays after a restart; an outside program's call shows in Agent activity (Tools > Agent activity) under its self-declared name, and a refused call is logged too |
| `lifecycle` | 8 | 175 s | `verify-data` | Recently deleted, rename and rebind, separate vault, damaged copy, idle lock, signing out locks the vault and refuses an outside agent, a session the server ends locks the vault, Sync tab |
| `mcp` | 14 | about 2 min | `verify-mcp` | MCP tools, no daily quota, MCP writes that sync, conflicts, lock errors, two agents side by side, Take over and Hand back of an agent's shell (the user only watches and scrolls back until Take over, then the agent is refused with SESSION_TAKEN_OVER until Hand back), a session the server drops, notes secrets, knowledge, the agent activity log, two vaults open on one device (each named by its vault; a missing or wrong vault refused; an SSH session opened from each, listed with its vault, typing its own vault's login after Allow once, the question naming that vault, and asking before a login of the other vault) |
| `memory` | 16 | about 2 min | none | Memory in Conduit's own chats, on the provider stand-ins. A saved memory shows its note, a new chat loads it and Undo removes it; forget and its Undo; a memory after a master password change; "Don't use memory" loads and saves nothing; two personal vaults (a chat limited to one never loads the other's, a locked home shows the locked vaults line); the 4,000 character cap and a tidy with one Undo; the Home card with Undo; Settings, Memory (edit, move, home picker, "Use memory" off, kept after a restart); a memory reaching a second device through sync; team memories (an editor's agent save, a viewer's goes home, the admin's switch off), To review and Keep; a Teams account with no personal vault (the card, Not now, Create); a Codex chat that shares memory with Claude chats; a chat the phone starts; a scheduled run; and the raw personal vault file and the raw team rows after saves, corrections and edits on two computers hold no memory text and no earlier revision |
| `ownership` | 9 | 164 s | `verify-ownership` | Vault owner and grace, Make my own copy, release, owner tag signed out and offline, device cap, minimum version, cloud backup plan gate (`docs/PLAN_ENFORCEMENT.md` 7.3) |
| `pairing` | 33 | about 130 s | `verify-pairing` | Phones paired to a host, run as remotes, through the real relay service. Runs today: a stand-in remote and the host device's main process pass frames unchanged with one user's relay token and never to another user; the relay refuses a missing or forged relay token, the account's own JWT, a plan without pairing and a link that is not the user's, and a signed-out session mints no token; it closes a link that sent no fresh token in time, one whose fresh token shows it removed, and a signed-out user's link within one hold; the app pairs the stand-in phone (QR code read off the screen, the same short code on both sides, fresh link keys kept sealed), a second computer of the account starts pairing seconds after the first and each pairs its own phone, an expired code pairs nothing, a handshake or link frame sent again is refused, and a paired phone holds no device slot; the stand-in phone then opens sessions on its link (docs/REMOTE_LINK.md): the host's link comes back by itself after the relay restarts and a frame from an earlier session ends the session; on the provider stand-ins the phone lists and reads a host chat, sends a message and watches the reply come in, starts a chat in a chosen approval mode limited to an open vault (refused for a vault not open, an unknown mode or provider), starts one on a picked model and effort and changes a chat's effort, mode and reach with the desktop's own choices and checks (a Codex chat's model stays, in the desktop's words), is told New chat's and a chat header's words by the host, names, pins, archives, searches and continues a chat through the desktop's own functions, a chat it starts is named after its first message at the host (`chats.changed`, then the name in `chats.list`) unless the phone names it first, and every take-over request is refused; each request is in the host's action log under the phone; with an outside program asking at the host, the phone allows a question bound to its id, exact call and offer (an answer for another id, another call or an unknown offer is refused), the first answer between the phone and the host wins and the other is told "Already answered", and a reveal is allowed only with a signature by the approval key the phone made at pairing over that exact offer (none, one over another offer, or one by another key is refused), goes to the agent, and no message the phone gets holds the value; a phone paired without an approval key is asked to pair again to allow an always-ask question while its Deny and normal answers still work; the phone rewinds a chat through the desktop's own rewind (same confirm step, the chat carries on from a fork), is shown pictures only of the chat's own sessions, and lists, pauses, resumes and runs a scheduled chat now but cannot create, change or delete one; after a restart with its trusted vault left locked the host tells the phone it needs an unlock, names the vault and refuses New chat until the vault is unlocked there, then tells the phone it changed; with the host off the phone hears only that it is away and when the relay last saw it; a Free account cannot pair, in plain words with one See plans link and no price; and when the plan lapses the link stops for the plan on both sides, the pairing is kept, and it works again on renewal; a question waiting at the host makes the server push to the paired phone, and a token Apple refuses is dropped; the phone and the host's window show one list of waiting messages, each adding to it and removing from it, the phone's Send now stops the reply and sends one alone, and its Stop holds the list on both, while a phone from before the list hears nothing of it, is refused while a reply runs, and its message leaves the held ones held |
| `password` | 4 | 50 s | `verify-data` | Master-password change on a synced vault |
| `resilience` | 8 | 213 s | `verify-data` | Offline open and reconnect, cached tier, team key rotation across two member accounts, team vaults (and team edits between two devices of one account arriving live, and edits and deletes made with one device offline), export and import |
| `scheduled` | 13 (13 run) | about 2 min | `verify-scheduled` | Scheduled chats, always on the provider stand-ins and with the movable clock. Runs today: a stand-in chat device launched a day ahead reads the moved time in its main process, a chat replies and the chat list dates it a day ahead, and after an 8 hour sleep gap (suspend, then resume) the same chat replies again; a scheduled chat scenario cannot start a device without the stand-ins env; a daily scheduled chat made in the app starts one run once the clock passes its time, as a normal chat marked as a scheduled run; a run that needs the user pauses with "needs you" (Needs you, Working now, a notification), still waits a day later while the next run waits for it, and once answered the waiting run starts once; in a Full auto run Looks and changes run and an always-ask action waits a day for the user; with the window closed to the tray a run starts and the tray shows it needs the user; the user creates, changes and pauses a scheduled chat with no question; a sleep or the app being off through three run times gives exactly one run, late, with a "Ran late" note in the run and its chat list row; a run whose trusted vault was skipped at start waits, one desktop notification says it waits for an unlock, and once unlocked it runs once, late; in Full auto a terminal chat lists scheduled chats with no question, but creating, pausing, resuming, changing and deleting one each ask with Allow once or Deny only; on Free a due run does not start (the server refuses it, the Scheduled view says Pro and Team with See plans, Run now is refused) while a Team account's run starts; when a Pro plan ends runs stop and the scheduled chat is kept, and on renewal it runs once, late. Scenarios whose runs start sign in to a Pro test user on the local Appwrite (local mode counts as Free) |
| `smoke` | 4 | about 11 s | none | Harness health, and the provider stand-ins: a device launched with them runs them for every Claude Code and Codex start, and an Agent SDK chat in the device replays a recording |
| `startup` | 13 | 230 s | `verify-data` | Startup vault and automatic unlock (`docs/AUTO_UNLOCK.md` 8.2, 13): relaunch, lock keeps asking, escape hatch, Skip on the opening screen, stale saved password, no automatic take-over, missing file, sign-out and account switch, external agents right after an automatic unlock, team startup vault, several vaults at start (two unlock by themselves, a third asks for its own password) |
| `sync` | 9 | about 2 min | `verify-sync` | Take-over, merge and conflicts, plan changes, leases, owner claims, legacy writer, one device holding two personal vaults (a lease each, release of one, a Free take-over of one), file safety |
| `terminals` | 3 | about 50 s | none | Twenty-five local shell tabs: idle layout stays cheap (no WebGL context churn), each tab draws with a live WebGL context when brought to the front, the browser never takes a context away, and an agent's shell keeps its size while its tab is in the back. SSH and RDP entries open from ids (a local recording SSH server and a port that drops RDP): the server gets the vault login or the picked stored login, typing a login reaches the server from the main process, and a watch on every IPC call, answer and message finds no SSH or RDP password. Saved secrets are write-only in the window: the entry page shows the current one-time password and copies the password, code and a secret chip from the main process, password history copies and restores an old password, the editor keeps an untouched secret, replaces a typed one and clears one on Remove (stored values read in the main process), a plain-text secret an older app left in notes shows as a token, and the same watch finds none of ten saved secrets; each watch proves itself with a probe channel whose answer holds a secret |
| `trust` | 21 | about 4 min | `verify-trust` | Trusted vaults and running from the tray. Runs today: closing the window to the tray keeps the app running and locks an untrusted vault, and the tray menu opens the window again; a restart keeps the data with the vault locked; the main process's clock moves, a sleep gap reports suspend and resume, and a restart keeps the moved time; a web page keeps running, is read and screenshotted with the window closed to the tray, and shows live again when the window reopens; trust is granted from Not trusted with the master password after a plain warning (a wrong one trusts nothing, nothing secret reaches the data folder), the Trusted badge shows and outlives a restart, and one click on it removes trust; with a trusted and an untrusted vault open, closing the window to the tray keeps the trusted vault open for an outside program and locks the untrusted one, and the window reopens with the trusted vault open, its badge shown and no unlock; with the idle lock on, the screen lock and then idle time each lock the untrusted vault and keep the trusted one; after a restart one prompt lists the trusted vaults (and no untrusted one), one Touch ID (answered by the launcher, never the OS) opens the two set up for it, the third opens with its password, closing the window to the tray and opening it again keeps them open and asks nothing again, and at the next start Not now opens nothing and an agent is told the vaults are locked.; a chat in a trusted vault keeps running with the window closed: the tray counts its question and lists it under Needs you, Quit says what it stops, Once from the notification lets the reply finish with the window still closed, and the chat's tray row opens the window on its question. With two signed-in team users on two devices: while the team admin has not allowed agent trust, the member's team vault offers no trust link, a grant is refused, and the server refuses the member's change and a direct row update from anyone; once the admin turns Agent trust on in Settings, Team, the member trusts the team vault from the plain warning with no password, and the switch and the grant reach the team audit log; when the admin turns it off, the member's trust ends, the badge goes and the vault locks when the window closes; trust ends on sign-out, on a master password change (on this computer and learned through sync on another), on a released vault or another account's vault whose grace ended, and after 30 days with no agent use, sleep included (the sign-out, password and rights checks need the local Appwrite); when a team ends, its owner keeps the shared vault they were in, as its admin, and changes it, a colleague loses it, and it is still there when the team has a plan again; an outside agent lists, reads and screenshots a web session opened from a trusted vault's web entry with the window closed to the tray, and it keeps running in the hidden session host; no web page or cross-site frame runs XSLT, whether from a script, a stylesheet instruction or a public alert document; sites with an untrusted certificate, opened from their web entries, show the certificate warning, also after a move to another pane, and load after Proceed anyway, load with no warning when the entry ignores certificate errors, going from a warned site to a second one shows the second one's warning, a page that loads a file from such a site stays on screen with no warning, and each time Electron tells the app the exact address of the site |
| `auto-unlock-shots` (opt-in) | 2 | about 45 s | none | Screenshots of every automatic unlock control in light and dark, saved to `.verify/auto-unlock-shots/` |
| `vnc` (opt-in) | 6 | about 2 min, plus building a small image the first time | none | VNC sessions held by the main process against a real Linux VNC server: TigerVNC with its default login types in an Alpine container on OrbStack (never Docker Desktop), bound to 127.0.0.1 with a test-only password, with `xev` logging every key and button the desktop receives; the container and image are removed when the scenario ends. A wrong password is refused in plain words when the session opens, the main process logs in with the server's screen size and gives screenshots, the window has no channel that hands it the login, the server going away ends the session, the user's tab draws the remote screen from frames the main process sends and the user's typed keys and click reach the desktop while every message to the window and every answer to its calls is watched for the password (none holds it; the watch is shown to catch one that does), with every window destroyed an agent types, presses a key, clicks and takes a screenshot that the desktop receives; with the window closed to the tray, a trusted vault and its VNC session stay open and an agent types, clicks and takes a screenshot there; while its tab is hidden behind another the window is sent no pictures, an agent's screenshots follow every change and a session card in view follows the screen, and shown again the tab has the change made meanwhile; with the window in the tray it is sent no pictures either, and opened again its front tab has the change made meanwhile |
| `real-providers` (opt-in) | 11 | a few minutes, depending on the provider | none | A few chats on the owner's real Claude Code and Codex instead of the stand-ins, for each provider: a reply streams in parts; a tool call (`entry_list`) asks in the chat and Once lets it run, and the reply uses its result; a chat is saved encrypted, is back after a quit and restart, and Continue carries it on with the conversation remembered. Claude only: the app killed while a question waits, then Continue asks again and the agent's call runs once (`claude-crash-continue`); the version rule for the Claude Code that runs (`claude-version`); a question that waits while the Claude process is stopped and resumed (`claude-suspended-question`). For each provider, memory (`claude-memory`, `codex-memory`): "Remember that" saves a memory, a one-time task saves nothing, a new chat loads the memory and uses it, and "Forget that" removes it. Uses the owner's own sign-in and a little of their plan (see Real providers below) |
| `restyle` (opt-in) | 20 | about 3 min | none | Every screen in light and dark: pictures, lists of controls and layout rules against a recorded reference (see below) |

A suite with `optIn: true` runs only when it is named; `all` (the default) leaves it out. `--help` lists
the opt-in suites.

A scenario with `pending: '<why>'` instead of `run` is one a later change will build. It never runs,
shows as `PENDING` with its reason in the table and `results.json` (`status: 'pending'`, `pending`),
never counts as a pass, and needs no backend. The run still passes unless `--strict`; the `RESULT`
line counts the pending scenarios.

`ownership` needs the plan enforcement rules in the deployed `api` function (`appwrite/src/api/rpc/sessions.ts`, `storage.ts`); it moves the grace and cooldown clocks by shifting timestamps in `personal_vault_owners` and `personal_vault_guest_grace` (`ctx.shiftBack`), inserts fake lease rows for the device cap, and sets `app_config.min_app_version` for one scenario (reset to `0.0.0` when the scenario ends and again at cleanup). The update-required scenario launches its device with `CONDUIT_DEV_APP_VERSION=0.0.1` (a dev-only override of the version the app reports to the vault-session server, ignored by packaged builds) and sets the desktop minimum to `0.0.2`, so only that device falls under it and every real app on the stack passes the check. Devices are `o1a` to `o9a`, folders `<cloud>/o1` to `<cloud>/o9`.

`sync`'s `file-safety` watches the whole cloud folder from the sync suite's first scenario on, so in a
full run it also covers the files the earlier suites left there.

## What a run does

1. **preflight**: macOS or Linux, Node 20+, Docker running (OrbStack; every docker call of the harness names its `orbstack` context), Electron binary, playwright-core and the MCP
   SDK resolvable. Docker is checked only when a selected scenario needs the backend.
2. **appwrite**: `ensureLocalAppwrite()` (see below), then removes `verify-*` users older than 6 hours.
   Skipped when no selected scenario needs it: scenarios need the stack unless they declare
   `needsBackend: false` (every restyle scenario but `sidebar-signed-in` does).
3. **build**: `tsc -p electron/tsconfig.json --outDir .verify/<runId>/dist-electron` (compiled tests are
   removed) and `cd mcp && npx tsc` (writes `mcp/dist`).
4. **vite**: a private Vite on a free port (never 1420) with its own cache in `.verify/vite-cache`.
5. **scenarios**: each suite's scenarios in order. Devices and MCP clients a scenario opens are closed
   when it ends, pass or fail.
6. **cleanup** (always, also on Ctrl+C): quit devices, stop Vite, delete this run's test users and
   their cloud backups in the `vaults` bucket (also with `--keep`), remove `/tmp/cv-<id>` and the
   compiled `dist-electron/` unless `--keep`, then kill and report any process still mentioning the
   run. Local Appwrite is left running, and the gitignored `mcp/dist` from the build step stays.

`<id>` is the last six characters of the run id (run `20260926-163755-1596d7` uses `/tmp/cv-1596d7`).
After `--keep`, `results.json` `cleanup.keptRoots` holds that path. Check for leftovers with
`find /tmp/ -maxdepth 1 -name 'cv-*'` (the trailing slash matters on macOS, where `/tmp` is a symlink;
`ls -d /tmp/cv-*` errors in zsh when nothing matches).

Artifacts land in `.verify/<runId>/` (gitignored): `results.json`, `logs/` (`run.log`, `<device>.main.log`,
`<device>.renderer.log`, `<device>.mcp.log`, `build.log`, `vite.log`, `cleanup.log`)
and `shots/` (numbered PNGs; `FAIL-*` shots plus log tails are captured for every open device on failure).
Tokens and keys are redacted in every log. Before a run starts, `.verify/` is pruned to the 20 newest run
directories, so 21 exist after it. A run that is still going is never pruned, and keeps its restyle
pictures when a newer run drops old ones (`running.pid` in its folder names its process).

## Isolation

Each device gets `/tmp/cv-<id>/<name>/` with its own `home/` (HOME), `appData/` (set by a launcher app
before the compiled `main.js` loads, so it also gets its own Chromium profile and single-instance lock),
data dir `appData/conduit/conduit-dev/` and MCP socket `home/Library/Application Support/conduit-dev/conduit.sock`.
Roots stay short because macOS caps socket paths at 104 bytes. Electron runs with `--use-mock-keychain`
and a minimal environment (`CONDUIT_ENV=preview`, `CONDUIT_DEV_SERVER_URL=<private Vite>`).

The launcher (`lib/launcher.mjs`) also keeps test instances from touching the real machine: it no-ops the
`conduit://` protocol registration, keeps the global picker shortcut from registering with the OS (the
harness can run it through `globalThis.__cvShortcut`), and blanks the `ps` scan of the
startup stale-MCP reaper so a test app never signals processes outside its sandbox. It also fixes the
system idle time at 0 from launch (`lib/fixed-idle.mjs`), so the idle auto-lock and a lease's activity
flag never read how long the real Mac has been left alone. The launcher has no
`dev-app-update.yml` and no `freerdp-helper/`, so the updater and the FreeRDP auto-build fail fast and
harmlessly (RDP cannot be tested this way). Test windows do appear on screen.

On macOS each device also has a clipboard of its own, so a suite that presses Copy leaves yours as it was.
`lib/private-clipboard.mjs` builds `lib/private-pasteboard.m` with `clang` (from Xcode or its command line
tools) once a run and loads it into the app with `DYLD_INSERT_LIBRARIES`: asking for the general pasteboard
answers with one named `cv-<id>-<device>`, for page copies, main process copies, Cmd+C and reads alike. A
scenario reads what a device copied with `mainEval(d, ({ clipboard }) => clipboard.readText())`, as before.
What the app starts does not load the library, and the pasteboard is released when the run ends. On Linux a
device still uses the system's clipboard.

Nothing touches the user's dev profile (`~/Library/Application Support/conduit/conduit-dev`,
`Conduit Dev`), their running dev app, `~/.claude.json`, or production Appwrite.

## Local Appwrite

`ensureLocalAppwrite()` (`lib/appwrite-stack.mjs`) works with the stack that `npm run appwrite:setup`
made (`docs/LOCAL_APPWRITE.md`). It reads `conduit-dev.env` in the stack folder (`CONDUIT_APPWRITE_DIR`,
or `/Volumes/SSD Storage/.conduit-dev/appwrite` when it exists, else `~/.conduit-dev/appwrite`;
`CONDUIT_APPWRITE_ENV` names another env file) and refuses any endpoint that is not localhost. Then it:

- starts the stack with `docker compose up -d` (and the Mailpit container) when
  `http://localhost:8085/v1/health/version` does not answer, and waits up to 3 minutes;
- runs `npm ci` in `appwrite/` when its `node_modules` is missing;
- redeploys the schema, the seed rows and the `api` function (`node appwrite/scripts/deploy.ts --seed`)
  when anything in `appwrite/src`, `appwrite/scripts` or its package files changed since the last deploy.
  The fingerprint of the last deploy is the stamp file `.deployed-conduit-dev` in the stack folder.

There are no SQL migrations, parity scripts or schema checks any more: the schema, rules and seed rows
all come from `appwrite/` in the checkout under test.

Table access in the harness (`lib/backend.mjs`) goes through the `api` function as the trusted service:
row rules are off, triggers stay on (the same path the website uses).

- `createUser` makes a confirmed Appwrite user with a fresh UUID, waits for the `user_profiles` row the
  `users.*.create` event writes, then sets the plan.
- `createTeam` gives each team a dummy `stripe_subscription_id`: the seat trigger refuses members of a
  team without one.
- Cleanup deletes the run's users and their cloud backups. The stale-user sweep first deletes teams
  owned by stale `verify-*` users (a team blocks its owner's deletion).

## Server tests (`npm run test:server`)

The plan enforcement and team rules of `docs/PLAN_ENFORCEMENT.md` 7.1 are unit tests of the `api`
function in `appwrite/tests/unit/` (in-memory store, no stack, a few seconds):

```bash
npm run test:server                      # cd appwrite && npm test
cd appwrite && npx vitest run tests/live # against the local stack (needs the env file)
```

They replace the old `npm run test:sql` SQL tests and two-connection race scripts.

## Writing a suite

Add `scripts/verify/suites/<id>.mjs` (the scenario below is an illustration; `suites/smoke.mjs` is a
working example):

```js
export default {
  id: 'sync',
  title: 'Personal vault sync',
  scenarios: [
    {
      id: 'free-second-device-blocked',
      title: 'A Free user opening the vault on a second device sees the take-over dialog',
      async run(ctx) {
        const user = await ctx.createUser('free');
        const [a, b] = await Promise.all([ctx.launchDevice('a'), ctx.launchDevice('b')]);
        await ctx.flows.signIn(a, user);
        await ctx.flows.signIn(b, user);
        const vault = `${ctx.cloudDir}/Shared.conduit`;
        await ctx.flows.createVault(a, vault, 'pw-123456');
        const res = await ctx.flows.openVault(b, vault, 'pw-123456');
        ctx.checkEqual(res.dialogs, ['Vault open on another device'], 'b is offered a take-over');
        await ctx.shot(b, 'takeover');
      },
    },
  ],
};
```

A scenario fails by throwing. Keep device names short (`a`, `b`, `m`; 1-12 of `[a-z0-9-]`). A scenario
that runs without the local Appwrite stack says `needsBackend: false`; a suite that must never run in
`all` says `optIn: true`. A scenario that cannot pass until a later change says
`{id, title, pending: 'needs <what>'}` and has no `run`; the change that builds it replaces `pending`
with `run`.

### ctx

| Member | What it does |
|---|---|
| `launchDevice(name, {env, settings, args, colorScheme})` | Launch an isolated device (a name another scenario of the run used is refused). `env` adds variables (for example `CONDUIT_DEV_VAULT_DEVICE_LIMIT: '-1'`, or a backend proxy's `proxy.env`), `settings` overrides `settings.json` keys (onboarding, What's New, the external agents notice, engine picker and telemetry are pre-dismissed; "Allow external agents" is seeded on, because the harness's own MCP clients are external agents: pass `settings: {allow_external_agents: undefined}` to start from the app's default, off; the external agent approval mode is seeded at Full auto so suites that do not test it see no questions they do not answer, always-ask actions still ask, and `settings: {external_agent_mode: undefined}` starts from the app's own Ask for changes; on a relaunch of the same name the keys the app saved before are kept and `settings` is merged over them), `args` adds Electron switches, `colorScheme` sets the emulated system mode (`'light'` when left out, `'dark'`, `'no-preference'`, or `null` for the machine's own). Returns `{name, app, page, root, home, dataDir, socketPath, mainLog, rendererLog, pid}`. A relaunch returns a new object; the old one no longer counts as live. |
| `quitDevice(d)` / `killDevice(d)` | Normal quit (quit flush, lease release), SIGKILL after 25 s. `killDevice` simulates a crash. |
| `createUser('free'\|'pro'\|'team')` | Confirmed user `verify-<runId>-<n>@conduit.local`, random password, plan set in `user_profiles`. Returns `{id, email, password, role}`. Deleted at cleanup. |
| `setTier(userId, role)` | Change a user's plan mid-scenario. |
| `createTeam(owner, {name, seats, members})` | Team owned by `owner` (admin), `members` `[{user, role}]`, `primary_team_id` set; see Teams below. Removed at cleanup before the users. |
| `backendProxy()` | A TCP proxy to the local Appwrite for one device (see Offline below). Closed when the scenario ends, after its devices quit. |
| `providerStandIns({claude, codex})` / `providerSpawns(d)` | Fake Claude Code and Codex replaying recordings (see Provider stand-ins below); `launchDevice(name, {env: standIns.env})`. `providerSpawns` lists the provider starts the device made. `claudeExposeMcpConfig: true` keeps the chat's real MCP server config (session token included) in the Claude stand-in's log as `mcpServersWithEnv`, so a scenario can start that server (`connectChatServer` in `lib/mcp.mjs`) and make calls as the chat's own agent while its provider process waits for the next message. |
| `onClose(label, fn)` | Runs `fn` when the scenario ends, after its devices quit (newest first; a failure is logged, not thrown). |
| `db` | `ConduitDb` on the `api` function as the trusted service (row rules off, triggers on): `ctx.db().from(table).select()...`, `rpc()`, `storage.from()`. |
| `rows(table, eq, {columns, order})` | Rows whose columns equal `eq` (`{column: value}`), as the service. |
| `updateRows(table, values, eq)` / `insertRows(table, values)` | Write rows as the service; returns the written rows. |
| `shiftBack(table, column, eq, seconds)` | Moves a timestamp of the matching rows `seconds` into the past (grace, cooldown and lease clocks). |
| `userDb(user)` | `ConduitDb` as that user (row rules on), for checks of what the server refuses. |
| `leaseRows(email)` | That user's `personal_vault_sessions` rows (status, device, displacement, markers). |
| `connectMcp(device, {clientName})` | Stdio MCP client on the device socket: `listTools()`, `callTool(name, args)` (parsed JSON, throws `McpToolError`), `callToolRaw(...)` (`{isError, text, data}`), `serverPid` (the MCP server process), `close()`. `clientName` is the name the app shows for the agent. |
| `shot(device, label)` | Screenshot into `shots/`. |
| `check(cond, msg)` / `checkEqual(actual, expected, msg)` | Assertions (deep equality). |
| `waitFor(fn, {timeoutMs, intervalMs, label})` / `sleep(ms)` | Poll a Node-side async predicate until truthy. |
| `step(msg)` | Timestamped progress line in the report. |
| `cloudDir`, `runId`, `run` | The run's shared "cloud" folder (vaults here count as shared), ids and paths. |
| `options` | The run's suite options: `{strict, before}` from `--strict` and `--before`. |
| `flows`, `ui` | The helper modules below. |

### flows (`lib/flows.mjs`)

`currentScreen(d)` (`auth`, `hub`, `main`, `loading`), `waitForScreen(d, screen)`, `enterLocalMode(d)`,
`signIn(d, user)` (password grant, `auth_open_login` with the browser held back for its `state`, then
the real `conduit://auth/callback` deep link echoing that state through `open-url`; the question before
switching accounts is answered Sign in; returns `{email, tier}`), `handOverSignIn(d, user)` (the same
without waiting for the hub), `signOut(d)`, `createVault(d, path, pw)` (hub "New vault" with the save dialog
stubbed), `openVault(d, path, pw, {expect})` (hub "Open vault file"; returns `{outcome: 'unlocked'}`,
`{outcome: 'dialog', dialogs, text}` for sync dialogs such as "Vault open on another device", or
`{outcome: 'error', text}`; `expect: 'unlocked'` throws otherwise), `waitForUnlockOutcome(d)` (reports
`unlocked` only once `sync_get_state` names the vault, since `vault_is_unlocked` turns true while the
open is still finishing),
`openDialogs(d)`, `lockVault(d)` (runs the Lock all vaults store action, which leaves the window in the app, then shows the Vault Hub for the flows that open a vault again), `addEntry(d, fields)`, `updateEntry(d, id, patch)`, `deleteEntry(d, id)`,
`listEntries(d)` (IPC `entry_*`, then the renderer is told to reload), `refreshEntries(d)`,
`openConflictReview(d)`.

### ui (`lib/ui.mjs`)

`invoke(d, channel, args)` / `invokeResult(...)` (renderer IPC through `window.electron.invoke`),
`mainEval(d, fn, arg)` (main process), `bodyText(d)`, `waitForText(d, text|regex)`,
`clickText(d, label, {exact, selector, index})`, `clickSelector(d, css)`, `typeInto(d, css, value)`,
`exists(d, css)`, `pressKey(d, key)`, `dispatchDocumentEvent(d, type, detail)`, `screenshot(d, label)`,
`readSyncState(d)` (`sync_get_state`), `stubFileDialogs(d, path)`, `withTimeout(promise, ms, label)`.

Useful IPC channels: `auth_get_state`, `auth_sign_out`, `vault_is_unlocked`, `vault_lock`,
`entry_list/create/update/delete`, `sync_get_state`, `sync_now`, `sync_list_devices`,
`sync_list_conflicts`, `sync_resolve`, `sync_list_copies` (see `electron/ipc/sync.ts`, `sync-review.ts`).

### Sync helpers (`lib/sync-flows.mjs`, `lib/sync-files.mjs`)

Import them directly in a suite (they are not on `ctx`). `suites/sync.mjs` uses both.

- `sync-flows.mjs`: `dialogDetails(d)` (`[{title, text}]`), `waitForDialog(d, title|regex)`,
  `waitForDisplaced(d)` (the soft-lock modal, "Vault locked" or "Opened on <device>", once the "Saving your
  last changes..." overlay has gone), `displacedShown(d)` (overlay or modal),
  `unlockOutcome(d)` (like `flows.waitForUnlockOutcome`, but rides out "Opening..." and the stale-file
  wait, pressing [Open now] after 30 s), `useHereFromTakeover(d)`, `useHereFromDisplaced(d, password)`,
  `conflictCount(d)`, `listConflicts(d)`, `entryById(d, id)`, `waitForEntry(d, id, pred)`,
  `waitForEntryInUi(d, name, {folder})` (docks the side bar; folders start closed, so `folder` opens the
  one the entry is in), `useVersionInReview(d, fieldLabel, value)`, `clickInReview(d, label)`,
  `closeReview(d)`.
- `sync-files.mjs`: `sharedEntries(file, scratchDir)` (reads the shared file through a private copy, so
  no side files appear next to it), `sqliteHeader(file)` (bytes 18/19), `openLikeIos105(file, scratchDir)`
  (`PRAGMA journal_mode = WAL` inside `BEGIN IMMEDIATE`, on a copy), `legacyEditInPlace(file, id, patch)`
  (a desktop 0.17 style in-place UPDATE, TRUNCATE checkpoint and clean close; returns side files left),
  `sideFilesNextTo(file)`, `deviceUuid(d)` (from `device.json`, to match lease rows), and
  `createSideFileWatch(root)` (polls every 200 ms for `-wal` / `-shm` / `-journal`; `expect(fn)` marks a
  window where they are intended).

### External agents and questions (`lib/external-agents.mjs`, `lib/approval-flows.mjs`)

Import them directly in a suite (they are not on `ctx`). `suites/approvals.mjs` and
`suites/external-agents.mjs` use both.

- `external-agents.mjs`: `connectExternalAgent(ctx, device, {name})` connects an outside program, the
  way an agent installed on the computer does: the harness itself starts the MCP server
  (`mcp/dist/index.js` from the device's launcher) with an environment built from nothing
  (`mcpServerEnv` in `lib/mcp.mjs`: PATH, the device HOME, `CONDUIT_ENV=preview` and the device socket;
  the MCP SDK adds only HOME, LOGNAME, PATH, SHELL, TERM and USER), so the app neither started it nor
  handed it anything. `name` (default `EXTERNAL_AGENT_NAME`, `verify-external-agent`) is the MCP client
  name the app shows for the agent. Returns the `connectMcp` client plus `name`; closed when the
  scenario ends. `startedBy(device, agent)` says who started the MCP server: `'harness'`, `'app'` (the
  device's Electron process) or `'other (<ppid>)'`.
- `approval-flows.mjs`: the questions the app asks before an agent may go on. `pendingQuestions(d)`
  (IPC `approval_list_pending`: `[{request_id, kind, choices, vault: {id, name}, agent_name,
  detail}]`, where a reveal's `detail` is `{type: 'reveal', secret_kind, target_id, target_name,
  owner_name, purpose}`), `waitForQuestion(d, {match})` (a waiting question whose dialog shows; `{request,
  text}`), `answerQuestion(d, question, label)` (clicks `label`, such as `Deny` or `Allow once`, in the
  dialog `[role=dialog][aria-label="Agent question"]` (`QUESTION_DIALOG`) and waits until the main
  process took the answer), and `askAndAnswer(d, call, label)`: starts `call` (an agent's tool call),
  answers the first new question it raises and returns `{question, result}`; `question` is null when
  the call ended without asking, which is how a scenario checks that an action asks nothing.

### Offline (`lib/net-proxy.mjs`)

Makes one device lose the backend while the shared stack keeps serving every other run:

```js
const proxy = await ctx.backendProxy();               // 127.0.0.1:<free port> -> localhost:8085
const d = await ctx.launchDevice('o1', { env: proxy.env });  // CONDUIT_DEV_APPWRITE_ENDPOINT
proxy.cut();      // resets open connections (HTTP keep-alive and the Realtime websocket) and new ones
proxy.stall();    // resets open connections; new ones are accepted and never answered (an open that hangs)
proxy.restore();  // lets connections through again
proxy.stats();    // {accepted, refused, reset, open}
```

`CONDUIT_DEV_APPWRITE_ENDPOINT` is honored only by unpackaged builds on the preview environment and only
for an http(s) loopback URL (`electron/services/env-config.ts`); packaged builds ignore it. Measured on
the Supabase stack before the move: after `cut()` the Realtime link drops at once, but the lease turns
unconfirmed (`status.sessionBadge` `'offline-device-check'`) only at the next failed heartbeat: up to
30 s later, or within about 3 s when an edit publishes (a publish triggers a heartbeat). A device that
opens while cut shows the badge at once. After `restore()` a device with a lease clears the badge at its
next heartbeat (about 30 s); a device that opened offline (no lease id) acquires at its next 60 s retry
(spec 6.2; measured 59.6 to 60.5 s). `startNetProxy(port)` is exported for other targets.

### Startup vault (`lib/startup-flows.mjs`)

`openVaultWithAutoUnlock(d, file, pw)` (unlock dialog checkbox, then Turn on in the warning),
`autoUnlockFiles(d)` (the sealed `auto-unlock/*.auto.enc` names), `closeWindow(d)` (the close button:
lock, then hide; waits for the hide) and `showWindow(d)` (reopening from the Dock or tray),
`watchScreens(d, done)` (every screen seen until `done`), `waitUnlocked(d)`, `recentRowMenu(d, file, id)`
(the Hub row menu with the popup answered `id`), `mainLogText(d)`. Relaunch with
`ctx.launchDevice(name, {args: ['--no-startup-vault']})` for the escape hatch.

A screen that lasts only while one IPC call runs (an opening screen) can end before `launchDevice`
returns, so sampling it after the launch is a race. Launch with `env: { CV_HOLD_IPC: '<channel>' }`
(comma-separated for more) and the launcher holds those invoke channels; check the screen, then
release with `ctx.ui.mainEval(d, () => globalThis.__cvReleaseIpc('<channel>'))`. `team-startup` holds
`team_vault_open` this way.

### Pairing plumbing (`lib/relay-service.mjs`, `lib/pairing-remote.mjs`, `lib/pairing-flows.mjs`, `lib/pairing-scenarios.mjs`)

Import them directly in a suite (they are not on `ctx`). `suites/pairing.mjs` uses them. The relay is
the real service (`relay/`, `docs/RELAY.md`). The stand-in phone speaks the real pairing protocol
(`docs/PAIRING.md`) on the app's own modules in `electron/services/pairing/`. The host probe is a
placeholder until the host side of the remote chat link exists.

- Relay: `startScenarioRelay(ctx, env)` starts the relay as a Node process on a free `127.0.0.1` port
  taking the local stack's relay tokens (`lib/relay-service.mjs`), and stops it when the scenario ends
  and again at run cleanup. `env` sets relay settings for that scenario, such as
  `{ RELAY_SESSION_MAX_MS: '8000' }`. Its log is `logs/relay-<port>.log` (events and close codes only).
  `relayHealth(relay)` reads the test-only loopback diagnostics for socket and link counts. Public health returns status only.
- Pairings for the relay-only scenarios: `pairedLink(ctx, user, {host, status, expiresAt})` writes a
  `pairings` row as the service and returns `{link, host}` (ids the relay routes by). Real pairing
  writes its rows through the app. `pairingRow(ctx, id)` reads one back as the service.
- Pairing in the app: `launchHost(ctx, name, relay, user, {env})` launches a device that reaches
  `relay` (`CONDUIT_DEV_RELAY_URL`), signs it in and opens a new vault (Settings opens from the
  workspace). `showPairingCode(device)` opens Settings, Paired phones, Pair your phone and returns the QR
  code's text, read off the screen and decoded as a camera would. `pairDialogState(device)` gives
  `{phase, code, text}`; `waitForPairPhase(device, phase)`, `answerAtHost(device, match)` and
  `closePairDialog(device, label)` drive the dialog. `pairingFiles(device)` lists the device's
  `pairing/` files with their bytes.
- Stand-in phone: `scanAndJoin(relay.url, {user, qr, name})` mints a relay token for the scanned pairing, joins the relay on it and
  returns `{offer, remote, hostName, hello(), confirm(), cancel(), resendLast(), resendHello(),
  nextMessage(), close()}`; `hello()` runs the handshake and returns the code the phone shows.
- Relay tokens: `relayToken(user, linkId)` (`lib/backend.mjs`) signs the user in and mints a relay
  token for that link (`relay_token`); `passwordSession(user)` and `relayTokenForSession(sessionSecret,
  linkId)` mint more from one session (it throws, with the server's `code`, when the server gives
  none). `endSessions(userId)` signs the user out everywhere.
- Remote: `connectStandInRemote(relay.url, {token, host, link, role})` (`lib/pairing-remote.mjs`) stands
  in for a paired phone: `send(bytes)`, `nextFrame({timeoutMs})` (rejects with
  `no frame within <n> ms`), `refresh(token)` (a fresh relay token over the link), `controls()`,
  `closedWith()`, `whenClosed()`, `close()`. A refused upgrade rejects with `RelayRefused` (its
  `status`); `relayAnswer(relay.url, target)` returns that status, or `'open'`. Close remotes with
  `ctx.onClose`.
- Host probe: for the relay-only scenarios, `joinRelayAsHost(device, relay.url, {token, host, link})` opens
  the link from inside the device's main process (its own `WebSocket` with the relay token) as a
  probe. `hostFrames(device)`, `waitForHostFrames(device, n)`, `hostSend(device, bytes)` and
  `leaveRelay(device)` use it.

Devices are `pa1` and up; new scenarios keep the `pa` prefix.

### Trust plumbing (`lib/trust-flows.mjs`, `lib/movable-clock.mjs`)

Import them directly in a suite (they are not on `ctx`). `suites/trust.mjs` uses them.

- Clock: `launchTrustDevice(ctx, name, {clockOffsetMs, ...launchOpts})` launches with `CV_CLOCK=<offset
  ms>`, and only then does the launcher install the movable clock in the main process
  (`lib/movable-clock.mjs`, `globalThis.__cvClock`) before the app's `main.js` loads.
  `advanceClock(d, ms)` moves it forward and returns the offset, `clockOffset(d)` reads it,
  `mainNow(d)` is `Date.now()` there, and `sleepGap(d, ms)` emits powerMonitor `suspend`, moves the
  clock and emits `resume`, as a real sleep reports it. Only `Date` moves (`Date.now()`, `new Date()`,
  `Date()`); timers do not fire early, and `performance.now`, file times, the renderer, the MCP server
  and the backend keep the real time. Code that checks time on a timer sees the move at its next check,
  so a scenario triggers that check (a `resume`, the action that checks) or waits one interval. The
  clock only goes forward. A device launched without `CV_CLOCK` keeps the real `Date`.
- Restart: `restartDevice(ctx, d, launchOpts)` quits normally (it throws if the quit was not clean) and
  launches the same name again; a moved clock stays moved. A relaunched local-mode device opens on the
  no-vault window (`waitForScreen(d, 'hub')`), not the sign-in screen.
- The launcher keeps each device's tray in memory, even with visible windows. It supplies the
  `Tray` import to the app entry point, so cached builds that import it there work unchanged.
  The app still builds the Electron menu and handles clicks. For a test that needs a real system
  icon, pass `env: { CV_NATIVE_TRAY: '1' }` to that device alone.
  `globalThis.__cvTray` records the tray, menu, tooltip and title in both modes. `trayState(d)` is `{visible, menu, items, toolTip, title}` (menu labels without separators,
  and each item's `{type, label, sublabel, enabled, checked}`), `clickTrayItem(d, label)` clicks a menu item,
  `closeToTray(d)` is the close button (`startup-flows` `closeWindow`: the close handler runs, then the
  window hides), `reopenFromTray(d)` clicks the tray menu's "Show Conduit" on macOS (a tray click
  elsewhere) and waits until the window is visible, and `processAlive(d)` says the app process still
  runs.
- Touch ID: a device launched with `env: {CV_FAKE_TOUCH_ID: 'success'}` (or `'cancelled'`) never asks
  the OS. The launcher (`lib/fake-touch-id.mjs`) answers the app's Touch ID helper (`conduit-auth`) with
  the real helper's output and exit status, writes an empty file instead of compiling it, and records
  each prompt in `globalThis.__cvTouchId.prompts`; set `globalThis.__cvTouchId.answer` to change the
  answer mid-run. Pass the same `env` to `restartDevice`. Setting up Touch ID for an open vault is
  `ui.invoke(d, 'biometric_enable', {vaultId})`; the device's mock keychain seals the entry.
- Notifications: the launcher records every desktop notification the app shows
  (`globalThis.__cvNotifications`); they reach the screen only with `CV_SHOW_NOTIFICATIONS=1` in the
  device env. `notifications(d)` lists `{title, body, actions, closed}`, oldest first, and
  `pressNotification(d, index, button)` presses one of its buttons as macOS reports it.

The movable clock, the Touch ID switch and the tray recorder live in the launcher app the harness writes under
`/tmp/cv-<id>/<name>/launcher/`, never in the app's own code, so a packaged build cannot contain
them; the same holds for `CV_HOLD_IPC`.

### Scheduled chat plumbing (`lib/scheduled-flows.mjs`)

Import it directly in a suite. `suites/scheduled.mjs` uses it with the trust suite's clock helpers
(`lib/trust-flows.mjs`). Scheduled chats are chats, so every scenario is wrapped in
`onProviderStandIns` (below) and launches with `standIns.env`.

- `launchScheduledDevice(ctx, name, standIns, {password, clockOffsetMs})` launches a stand-in chat
  device with `CV_CLOCK`, enters local mode, creates a vault and shows the Chat tab.
- `sendAndWait(ctx, d, text, replies)` sends in the open chat and waits for that many replies with the
  chat ready; `chatReplies(d)` is `{agent, status}`.
- Driving a scheduler: `advanceClock` or `sleepGap` move only the main process's `Date`, and timers do
  not fire early. A scheduler that waits on a `setTimeout` for its next firing never sees the move. So
  the scheduler re-checks what is due from `Date.now()` on powerMonitor `resume` (which `sleepGap`
  emits, and which catch-up needs anyway), so scenarios move the clock with `sleepGap`. The app also
  checks at least once a minute, when a vault opens and when a chat stops working. A missed-run scenario over a restart uses `restartDevice(ctx, d, { env:
  standIns.env })`, which keeps the moved clock. The renderer keeps the real time, so what it shows
  as "Today" or a time of day follows the real clock, not the moved one.

The run scenarios live in `lib/scheduled-run-scenarios.mjs`. They create a scheduled chat in the app
(the Scheduled button at the foot of the chat list) or over `scheduled_create`, move the clock past
its run time with `sleepGap`, and find runs as `chat_list` items with a `scheduleId`.

Devices are `sc1` and up; new scenarios keep the `sc` prefix.

### Provider stand-ins (`lib/provider-stand-ins.mjs`, `lib/provider-redirect.mjs`)

Chat scenarios never run the user's real Claude Code or Codex (only the opt-in `real-providers` suite
does, see below). `ctx.providerStandIns({claude: [...],
codex: [...]})` writes the fake programs from `scripts/provider-stand-ins/` into a folder of the run,
with the recordings named (see `docs/PROVIDER_STAND_INS.md` for the list and what each one shows).
Launch the device with `env: standIns.env`: it sets `CV_PROVIDER_STAND_INS`, and the launcher then
starts the stand-in whenever the app starts a program named `claude` or `codex`, by any path,
through `spawn`, `spawnSync`, `execFile` or `execFileSync`. It also sets `CLAUDE_CONFIG_DIR` and
`CODEX_HOME` to folders inside the stand-in. `ctx.providerSpawns(d)` lists every redirected start,
and `standIns.claude.state()` / `standIns.codex.state()` show what was replayed and whether the app
left the recording (`diverged`). A device launched without `standIns.env` starts whatever is
installed, so every chat scenario passes it. Code a scenario evaluates in the main process can import
a module with `globalThis.__cvImport(url)`. The switch and `__cvImport` live in the launcher, never in
the app's own code.

Devices start with "Name chats automatically" off (`seededSettings`), so titles stay first messages and
a stand-in sees only the chat. A scenario that names chats passes `settings: {name_chats_automatically:
true}`; each stand-in then answers the naming run outside its recordings with `standInTitle(message)`,
and `holdName: true` on `ctx.providerStandIns` holds each answer until a `standIns.claude.releaseName()`
(or `codex`) lets it go, oldest first. The `chats` suite's `chats-named-after-first-message` scenario does this.

### Real providers (opt-in, `lib/real-provider-scenarios.mjs`, `lib/real-provider-home.mjs`)

The `real-providers` suite is the one place a device runs the owner's installed Claude Code and Codex.
It is opt-in and never part of `all`, because every scenario uses the owner's own sign-in and some of
their plan (each scenario sends one to three short messages). Run one provider with `--only`:

```bash
node scripts/verify/run.mjs real-providers --only claude-reply --only claude-tool-call --only claude-saved
node scripts/verify/run.mjs real-providers --only codex-reply --only codex-tool-call --only codex-saved
node scripts/verify/run.mjs real-providers --only claude-memory
node scripts/verify/run.mjs real-providers --only codex-memory
```

The memory scenarios use four short messages each and a vault the scenario creates; run `codex-memory` once, not repeatedly, when Codex is on a free plan.

Before launching, each scenario finds the program as the app does (PATH, then the installers' folders)
and checks it is signed in (`claude auth status --json`, `codex login status`); if not, it fails with
the command to sign in (`claude auth login`, `codex login`). The device keeps its own home and data;
its launcher gets `CV_REAL_PROVIDER_HOME`, and only starts of `claude` and `codex` then get the real
`HOME`, so they find the sign-in in the keychain or `~/.codex`. A device cannot have both this and
`CV_PROVIDER_STAND_INS`. Each start is recorded in `ctx.providerSpawns(d)` with `realHome: true`.
The session files the programs write for the device's chat folders (in `~/.claude/projects` and
`~/.codex/sessions`) are removed when the scenario ends. Any note in the chat fails the scenario. Rewind is not covered: it reads Claude Code's sessions from the main
process, which keeps the device's own home. Devices are `rp1` to `rp11`.

`CONDUIT_VERIFY_CLAUDE=<path>` (or `CONDUIT_VERIFY_CODEX`) runs another copy of the program instead of
the installed one, for example an older or newer Claude Code installed in a scratch folder with
`npm install --prefix <folder> @anthropic-ai/claude-code@<version>` (the program is then
`<folder>/node_modules/.bin/claude`). Its folder goes first on the device's PATH, so the app finds the
same copy. `claude-version` checks the rule for whichever version runs, against the app's own
`OLDEST_VERSIONS` and `TESTED_VERSIONS`: older than the oldest supported version, no chat starts, the
chat names the version needed, the header shows no state and the chat is not kept; otherwise, two
chats run with no note.
`claude-crash-continue` and `claude-suspended-question` switch the chat to Haiku after a first short
reply, since a Claude chat lists its models only once it has started.

### Chat scenarios (`lib/chat-guard.mjs`)

Every chat scenario wraps its run in `onProviderStandIns(run)`, in whichever suite it lives (`chats`,
and the chat checks in `approvals` and `external-agents`). The wrapped `ctx.launchDevice` refuses,
before anything starts, a device whose env is not from a `ctx.providerStandIns(...)` call made in the
same scenario, and after launch checks in the device's main process that the launcher's provider
switch is on. A restart passes the same `standIns.env` again (`restartDevice(ctx, d, { env })`).
Devices are `ch1` and up; new scenarios keep the `ch` prefix. The switch covers `spawn`, `spawnSync`,
`execFile`, `execFileSync` and `node-pty`'s `spawn` (a terminal chat, recorded with `terminal: true`),
and puts the stand-ins first on the device's PATH. Started with no arguments in a terminal, a
stand-in runs its terminal mode (`scripts/provider-stand-ins/terminal.mjs`): typing
`call <tool> <json>` makes it call Conduit's tool through the MCP server the app configured, and
`standIns.claude.state().log` shows each start (`terminal`, with variable names only) and call
(`tool-call`).

### Settings file (`lib/settings-file.mjs`)

`settingsPath(deviceOrRoot)`, `readDeviceSettings(deviceOrRoot)` (`{}` when missing),
`writeDeviceSettings(deviceOrRoot, patch, {allowRunning})` (merge, tmp + rename; refuses a running
device because the app rewrites the whole file on every save), `waitForSetting(d, key, pred)`. For a
new device pass `launchDevice(name, {settings: {vault_idle_lock_minutes: 5, local_backup_path: ...}})`.

### Vault files (`lib/vault-files.mjs`)

- `snapshotSharedFile(file)` (bytes, plain read) to make a copy that differs later.
- `makeProviderConflictCopy(file, {style, owner, date, bytes})`: `dropbox` `<stem> (conflicted copy
  <stamp>).conduit`, `dropbox-named` `<stem> (<owner>'s conflicted copy <stamp>)`, `syncthing`
  `<stem>.sync-conflict-<stamp>-VERIFY1`; `providerCopyName(...)` gives the name only.
- `makeUserCopy(file, {name = '<stem> 2.conduit', bytes})`. Both write through a temp name without
  the `.conduit` extension and rename it in. Edit a copy with `sync-files.mjs legacyEditInPlace` to
  give it a change (it is then listed as needing review).
- `lineageIdOf(file, scratchDir)`, `syncRootOf(d)`, `workingCopyPath(d, lineageId)`,
  `corruptWorkingCopy(d, lineageId)` (device must be closed; overwrites the first 4 KiB, which SQLite
  reports as SQLITE_NOTADB), `parkedWorkingCopies(d, lineageId)` (after "Rebuild from shared file").
- `placeSideFiles(file, {wal: 'empty' | 'edit', edit: {entryId, patch}, scratchDir, shm})`: `-wal`
  (empty, or a real WAL with one unsaved UPDATE) and a 32 KiB `-shm`, like an older desktop that has
  the file open; `removeSideFiles(file)` returns what it removed. Remove them before the scenario ends
  (for example with `ctx.onClose`): the sync suite's watch treats any side file under the cloud folder
  as a violation.

### Teams (`lib/team.mjs`)

`createTeam(run, owner, opts)` (or `ctx.createTeam`) inserts `teams` and `team_members` (the
`trg_team_member_sync` trigger sets `user_profiles.is_team_member`) and sets `primary_team_id`, which is
where the app reads the team from. Create the team before `signIn`, or call `invoke(d, 'auth_refresh')`
after. `addTeamMember(team, user, role)`, `deleteTeams(ids)` (also removes what team vaults leave in
tables without cascades), `sweepStaleTeams()`. App IPC: `ensureIdentityKey(d)` (`identity_key_generate`
when needed), `createTeamVault(d, team, name)` (`team_vault_create`), `openTeamVault(d, id)`
(`team_vault_open`; the renderer is not told, dispatch `conduit:team-vault-unlock` with `{id, name}` for
the UI path). Entries written in an open team vault reach `vault_entries` through the 23-argument RPC.

### UI forms and toasts (`lib/ui-forms.mjs`)

`typeIntoLabeled(d, label, value, {scope})` (the sync dialogs' labeled password fields),
`selectOption(d, css, value)`, `setCheckbox(d, text, checked, {scope})`, `dialogSelector(title)`,
`clickInDialog(d, title, label)`, `banners(d)` / `waitForBanner(d, text)` / `clickBannerAction(d, text,
label)` (the `role=status` strips above the main area), `stubDialogs(d, {open, save})` (separate answers;
`open` may be a folder), `vaultRowMenu(d, 'change-password' | 'rename' | 'lock' | 'close' | 'remove', {vaultName})` (chooses an item of a vault row's menu in the Vaults panel by answering its popup; with no `vaultName` the row is the open vault in front),
`retryUntil(attempt, done, opts)`.

Toasts render in a separate overlay window created on the first toast, and a 5-second toast can be gone
before that window has loaded. The launcher therefore records every toast in the main process:
`toastLog(d)` (`[{id, type, title, message, actions, at}]` since launch), `toastMark(d)` and
`waitForToast(d, title, {after: mark})` (take the mark before the action when a title repeats),
`toasts(d)` (on screen now), `clickToastAction(d, title, label)` (sends the overlay's own
`overlay:action-clicked` message). `overlayPage(d)` is the overlay window itself.

### Settings flows (`lib/settings-flows.mjs`)

`openSettings(d, tab)` (tab ids in `SETTINGS_TABS`; waits until the dialog has loaded settings.json,
which otherwise overwrites an early edit), `switchSettingsTab(d, 'Security')`, `saveSettings(d)`,
`cancelSettings(d)`, `setIdleLockMinutes(d, 0|5|15|30|60)` (Security tab, then Save),
`setAllowExternalAgents(d, on)` (AI tab switch, then Save; returns what it showed before),
`externalAgentsSwitchOn(d)` (the AI tab, open, shows the switch on),
`readSyncTab(d)` (`{sections, status, detail, plan, devices, notices, paused, text}`),
`syncNowFromSettings(d)`, `openSyncTool(d, 'Review changes' | 'Recently deleted' | 'Other copies')` (the
panel opens above Settings, which stays open under it), `syncTabNoticeAction(d, text, 'Review' | 'OK')`,
`changeMasterPassword(d, current, next, {eraseRecentlyDeleted, vaultName})` (the vault row menu > Change password...;
`{ok: true}` or `{ok: false, error}`; `eraseRecentlyDeleted: true` ticks "Also permanently delete items
in Recently deleted", which the dialog shows only for a synced vault).

### Sync dialogs (`lib/sync-dialogs.mjs`)

- `promptKinds(d)`, `waitForPrompt(d, kind)` (engine prompts from `sync_get_state`).
- "Syncing paused" (a password changed on another device while this one runs):
  `answerEpochPrompt(d, password, {previousPassword, keep: 'this-device' | 'other'})` returns
  `{ok: true}` or `{ok: false, error}` ("That password didn't work."); `deferEpochPrompt(d)` ([Later]).
  A device that reopens with its own older password unlocks and then shows this prompt; there the
  old password is refused with "That is an older password. Enter the newest one."
- "Master password changed" at unlock: `submitPasswordChanged(d, newPassword, {previousPassword})`.
  It appears only while some file still holds the old password's verifier (4.8 redacts it once the
  change is published): the password suite brings back the pre-change shared file to reach it. With
  the current file an old password is just "Invalid master password".
- "This computer's copy is damaged" at unlock: `rebuildDamagedCopy(d)` returns the unlock outcome.
- Side files: `waitForSideFilesBanner(d)`, `confirmSideFilesBanner(d)` (clicks [Conduit is closed on my
  other computers], [Continue] or [Review unsaved changes first]; the last opens the candidate
  preview; toast "Syncing resumed.").
- File not found (the banner appeared about 35 s after the file moved): `waitForFileMissingBanner(d)`,
  `locateMissingVault(d, path)` (toast "Found the vault file. Syncing again."), `saveNewCopyHere(d,
  path)`, `keepWorkingHere(d)`.
- Copies: `keepCopiesSeparate(d, target)` / `mergeTwoCopies(d, copyPath)` ("Two copies of this vault"),
  `answerSameDeviceCopy(d, 'separate' | 'merge' | 'ignore', {copyName, targetPath})`. Opening another
  file of a vault the device already syncs shows "'<file synced before>' is a copy of '<opened
  file>'."; [Use as a separate vault] ends with the toast "Saved as a separate vault." and its [Open it].

### Sync panels (`lib/sync-panels.mjs`)

- Recently deleted: `recentlyDeletedItems(d)` (`[{title, detail, checked, erased}]`; an erased row has
  no title), `selectDeleted(d, titles)`, `restoreDeleted(d, titles)`, `deletePermanently(d, titles)`
  (confirms "Delete permanently?"), `deleteAllPermanently(d)`, `showOlderDeleted(d)`,
  `closeRecentlyDeleted(d)`.
- Other copies: `otherCopies(d)` (`[{name, path, text, actions}]`), `waitForCopy(d, name)` (presses
  [Scan again] between tries), `copyRowAction(d, name, label, {targetPath})`, `closeOtherCopies(d)`.
- Candidate preview "Merge '<label>'?": `candidatePreview(d)` (`{title, text, sections}`; section keys
  `Different values`, `Only in this copy`, `Deleted in this copy`, `Missing from this copy`),
  `mergeCandidate(d, {deleteMissing})` (toast "Merged", with "N changes to review." as its message when some are left),
  `discardCandidate(d)` ([Don't merge]; toast "Copy set aside", message "Nothing was merged.").
- Mass change (another device deleted 10 or more items; toast "A sync from another device deleted or
  changed N items." with [Review]): `massChangeDetails(d)`, `undoMassChange(d, {uncheck})`,
  `keepMassChange(d)`.
- "Restore from backup": `restorePreviewDetails(d)` (`{text, nothing, deletions, restorations}`),
  `rollBackFromPreview(d)`, `restoreAsNewVaultFromPreview(d, target)` (toast "Backup restored as a new
  vault."), `cancelRestorePreview(d)`.

### Backup flows (`lib/backup-flows.mjs`)

`enableLocalBackup(d, folder)` (Backup tab toggle with the folder picker stubbed; waits for the first
backup file), `localBackupNow(d)`, `listLocalBackups(d)`, `localBackupRows(d)`, `localBackupState(d)`,
`restoreLocalBackup(d, file, password, {mode, targetPath})` (IPC `local_backup_restore`; the app has no
screen for a local restore; a synced vault answers `{mode: 'preview', preview}`),
`enableCloudBackup(d)` (Pro and Team have it on after unlock already; then nothing is clicked),
`cloudBackupNow(d)`, `listCloudBackups(d)`, `openBackupManager(d)`,
`restoreFromBackupManager(d, password, {index})` (newest first; opens "Restore from backup"),
`closeBackupManager(d)`.
`openLocalRestorePreview(d, file, password)` opens the app's own "Restore from backup" dialog for a
local backup: `local_backup_restore` answers with a preview, which goes to the renderer hook vaultStore
uses for cloud restores (`showRestorePreview`, loaded with a dynamic `import()` from the dev server);
its buttons re-run `local_backup_restore` as a rollback or a new vault. Returns the preview
(`{deletions, restorations, replacements, unreadableSecrets}`). `cloudBackupSection(d)` (`{badge,
toggleDisabled, text}` of Settings > Backup > Cloud Backup), `pressCloudBackupToggle(d)` (one click;
`'clicked'` or `'disabled'`), `disableCloudBackup(d)` (toggle off, waits until off).

### Backup files (`lib/backup-files.mjs`)

`decryptLocalBackup(file, password)` (the SQLite bytes, format of `local-backup-crypto.ts`),
`inspectVaultBytes(bytes, scratchDir)` / `inspectVaultFile(file, scratchDir)` (`{header: {magicOk,
writeVersion, readVersion, freelistPages}, quickCheck, lineageId, vaultId, entries, history}` through a
private copy), `localBackupContent(file, password, scratchDir)` (cached: the KDF runs 600,000 rounds),
`waitForLocalBackup(d, password, scratchDir, pred, {timeoutMs, label})` (newest backup whose content
matches; `{file, info}`), `strayFilesIn(dir)` (`-wal`, `-shm`, `-journal`, `.tmp`), `sha256File(file)`,
`cloudObjects(userId)` (the user's `storage.objects` in bucket `vaults`: `[{name, created_at,
updated_at, size}]`), `waitNewCloudBackup(userId, '<user id>/<vault id>', known, {timeoutMs})` (first
new object under `backups/`). A Pro vault's backups are `<user id>/<vault id>/vault.enc` (upserted) and
`<user id>/<vault id>/backups/vault_<YYYY-MM-DD_HH-MM-SS>.enc`, plus `<user id>/manifest.json`.

### Password checks (`lib/password-flows.mjs`)

`sharedKeyState(file, scratchDir)` (`{salt, epochs: [{epochId, parent, hasSalt, hasVerification}],
wraps}` of the shared file, oldest epoch first), `sharedGrave(file, scratchDir, rowId)` (`{redacted,
hasRowJson}` or null), `entrySecrets(d, ids)` (plaintext `password`, `private_key`, `totp_secret` as the device's vault
stores them, read in its main process with `lib/stored-secrets.mjs`: the window never receives them), `entrySnapshot(d)` (entries without timestamps,
sorted by id, to compare devices), `recentlyDeletedList(d)` (`sync_recently_deleted`: `[{title,
redacted}]`; an erased item stays listed with no title), `unlockErrorLine(d)`, `cancelUnlockDialog(d)`.
A local edit publishes 2 s after the last edit, so `killDevice` right after an edit leaves it unpublished
(a normal quit's final sync would publish it).

### Lifecycle flows (`lib/lifecycle-flows.mjs`)

`renameVaultFromMenu(d, name, {vaultName})` (the vault row menu > Rename..., resolves with the toast 'Vault renamed to
"<name>"'), `unlockShownDialog(d, password)` (the unlock dialog the app opened by itself, for example
after the "Saved as a separate vault." toast's [Open it] or a recent vault clicked in the hub; returns
the unlock outcome), `recentlyDeletedIpc(d)` / `waitRecentlyDeleted(d, pred)` (poll
`sync_recently_deleted`; the panel itself loads once when it opens), and the idle auto-lock's inputs:
`stubSystemIdle(d, seconds)` sets the system idle time the device's main process reads (0 from launch,
see the launcher above; `getSystemIdleState` follows it) and returns the idle-lock checks so far, `idleChecks(d)` counts the reads made
by the idle lock since launch (`ipc/vault-idle.js`; the session host reads it too and is counted apart),
`emitLockScreen(d)` emits powerMonitor `lock-screen`. The idle lock checks every 30 s, so a threshold
test waits up to one interval per step, for `idleChecks` to pass the count `stubSystemIdle` returned.

### Vault inspection (`lib/vault-inspect.mjs`)

Read-only, through a private copy: `fileSha256(file)`, `vaultIdentity(file, scratchDir)`
(`{lineageId, genesisId, fileId, vaultId}`), `entryStorage(file, entryId, scratchDir)` (`{known,
contentRow, grave: {rowJson, redacted}, regs: {contentRegs, allRedacted}, history}`; `allRedacted`
means every register but `_life` has a zero vhash, flag bit 1 and no value), `storedPasswordCipher`,
`historyPasswordCiphers`, and `bytesContaining(file, {label: string | Buffer})` (labels found in the
raw bytes; a Buffer is also searched as base64 and hex, since a grave holds a secret as
`{"$b64": ...}`). Publishing uses VACUUM INTO, so erased values leave no free pages behind in the
shared file.

### Copies (`lib/copy-flows.mjs`, `lib/scenario-helpers.mjs`)

- `copy-flows.mjs`: `legacyEditedBytes(file, scratchDir, {deletes, patches})` (the bytes of a desktop 0.17
  session on a private copy: `DELETE FROM entries` per id, UPDATE with a fresh `updated_at` per
  `{id: patch}`, TRUNCATE checkpoint, clean close; hand them to `makeUserCopy` / `makeProviderConflictCopy`
  so the copy appears already edited, in one rename), `sha256Of(file)`, `lineageDir(d, lineageId)`,
  `sideFilesFolders(d, lineageId)` (`[{name: 'sidefiles-<ts>', files: [{name, size}]}]`),
  `listSnapshots(d)` / `undoPreview(d, id)` (pre-merge snapshots, 5.10), `waitForStatus(d, pred)` (the
  engine status: `kind`, `pauseReason`, `pendingPublish`, `unsyncedOps`, `prompts`, `otherCopies`;
  a timeout names the last one), `createFolder(d, name)`, `deleteFolder(d, id)` (the recursive delete),
  `listFolders(d)`, `presenceDevicesIn(file, scratchDir)` (device uuids with a presence register in a
  file) and `sessionFileHints(ctx, email)` (`[{device_id, status, file_id, file_name, location}]`).
- `scenario-helpers.mjs`: `vaultAt(ctx, ...dirs)`, `waitShared(ctx, file, pred, label)`,
  `signedInDevices(ctx, role, names)` (`{user, devices}`), `openVaultHere(ctx, d, file, password,
  {promptAtUnlock})` (requires an unlock; rides out a stale-file wait; `promptAtUnlock` is a dialog the
  engine may raise over the unlocked vault), `addNumberedEntries(ctx, d, prefix, net, n, extra)`,
  `entryFingerprint(ctx, d)` / `sharedFingerprint(ctx, file)` for "nothing changed" checks, `rowOf`,
  `scratchDir(ctx)`.
- The status stays `up-to-date` while side files are present and nothing needs publishing; it turns
  `paused` / `side-files` with the first local edit.
- After [Conduit is closed on my other computers] the confirming device publishes at once: the other
  device's side-files flag in its cached session rows was reported before the click, so the recorded
  confirmation (`local.json` `sideFilesConfirmedAtMs`) covers it (spec 5.5). A flag reported after the
  click still pauses, and a cycle runs as soon as a heartbeat shows the flag gone. Measured: the held
  edits reached the shared file 0.3 s after the click in 5 of 5 runs; `side-files-pause` allows 5 s.

### Offline and leases (`lib/offline-flows.mjs`)

`sessionFacts(d)` (`{badge, kind, limit, source, lineageId, softLocked}` from `sync_get_state`;
`source` is the effective limit's `server`, `local-json`, `tier-cache`, `default` or `dev-override`),
`waitSessionFacts(d, pred)`, `syncTabStatus(d)` (Settings > Sync `{status, detail, plan}`, then Cancel;
`detail` is `OFFLINE_TEXT` while unconfirmed), `leaseRowsOf(email, deviceUuid)`,
`ownerClaimOf(file, scratchDir)` (device uuid of the provisional `_sync/owner/owner` claim, or null),
and `deliverFile(from, to)`: a cloud drive delivering one device's file to another device's folder
(temp name, then rename). Give two devices their own folders with the same parent name
(`vaultAt(ctx, 'x', 'devA', 'Drive')` and `vaultAt(ctx, 'x', 'devB', 'Drive')`, so both have the
location `<kind>:Drive`) when one device must not see the other's publishes: in one shared folder a
Free device whose lease is unconfirmed is displaced by the other device's owner claim (spec 6.7) as
soon as it merges, before any server answer.

### Team flows (`lib/team-flows.mjs`)

`recoverIdentityKey(d, passphrase)` (a second device of the same user, with the passphrase
`ensureIdentityKey` returned), `activeVaultType(d)` (the kind of the vault in front, from `open_vaults_list`), `openTeamVaultInUi(d, {id, name})`
(the event the hub and the vault menu dispatch after locking the personal vault; waits for the main
screen), `openSidebar(d)`, `lockFromVaultPanel(d, vaultName)` (the Lock button of the vault's section in the Vaults panel;
closes a team vault), `teamVaultFile(d, id)` (`<dataDir>/team-vaults/<id>.conduit`),
`serverTeamEntries(id)` (`vault_entries` rows) and `lineageDirs(d)` (`m-<hw>/<lineage>` folders under the
device's syncRoot).

### Export and import (`lib/vault-transfer.mjs`)

`exportVault(d, outputPath, passphrase, {scope, folderIds})` (`export_execute` of the active vault;
`{folderCount, entryCount}`), `previewExport(d, file, passphrase)` (`import_preview_export`),
`importExport(d, file, passphrase)` (`import_execute_export` into the active vault, then the renderer
reloads). The importer only creates folders and entries (new ids); it never writes an existing row.

## UI hooks and the text the harness reads

The harness reads the app through stable hooks, never through styling classes, so a change of look
does not break the suites.

### Stable `data-cv-*` hooks (`lib/selectors.mjs`)

- `SELECTORS` maps each thing the harness reads to `{hook}`: a `data-cv-*` attribute (or
  `data-sidebar-panel`).
- Page code gets the helpers as its second argument and the hooks as `cv.S`:
  `evaluateIn(d, (root, cv) => cv.pickAll(document.querySelector(root), cv.S.deviceRow).length, root)`.
  `pickAll(scope, p)` and `pickOne(scope, p)` return nothing for a missing scope, `usesHook(scope, p)`
  says whether the scope holds the hook, and `pickClosest(el, scope, p)` is `el.closest(p.hook)`
  limited to ancestors inside `scope`. The function travels to the renderer as source text
  (`inPage`), so it may use only its arguments and page globals, never a constant of its module.
  Node-side helpers: `existsIn(d, p, {scope})`, `textIn(d, p, {scope})` and
  `clickIn(d, label, p, {scope, exact, index})`, which clicks like `ui.clickText` and queries again on
  every try. `scope` is a CSS selector; each matching element is
  its own scope (one per dialog for `[data-dialog-content]`).
- Markup puts a hook on the element the harness reads or clicks: the button itself for the review
  button, the side bar toggle and the vault switcher, the text element for the banner text, the plan
  line and the notice text. Keep the attributes other code relies on (`data-dialog-content`,
  `data-tabbar`, `data-sidebar-panel`, `data-docked`, `data-content-area`, `data-context-menu`,
  `data-popover`, `data-toast`, `data-bare`, `data-session-keyboard`), the placeholders the flows type
  into, the recent vault `title` paths, the `Close` and idle-lock `aria-label`s, and `label > input`
  for checkboxes and radios.
- Hover-revealed actions hide with `opacity: 0` only. Clicks skip elements that are
  `visibility: hidden` or have no layout box.
- A new hook needs a fixture in `scripts/__tests__/verify-selectors.test.ts`; the test fails for a
  hook without one. Each fixture holds decoys: elements that keep the old styling classes next to the
  hooked one, earlier in the document or nearer as an ancestor. The readers must ignore them, and on
  markup without the hooks they find nothing.
- The review panel's version lines: `reviewVersion` finds the line of a `Use this` button with
  `pickClosest(button, panel, cv.S.reviewVersion)`; the line holds the value, the `In use now` badge and
  the button. `useVersionInReview` and the MCP suite's pick both read the panel as
  `[role=dialog][aria-label="Review changes"]`.

### Dialog detection

`openDialogs`, `dialogDetails` and the scoped sync-dialog clicks read `[role=dialog][aria-label]`
(`SYNC_DIALOG`). The Dialog primitive names ordinary dialogs with `aria-labelledby` and sets
`aria-label` only through `harnessLabel`, which only the sync-style shells pass. A dialog that sets
`aria-label` counts as a sync dialog, and `waitForUnlockOutcome` then reports `{outcome: 'dialog'}`.

### Busy texts

The flows wait on these texts, so each stays visible text inside its dialog or button while the work
runs: `Opening...` (take-over), `Please wait...` (unlock), `Checking...` (Syncing paused), `Loading...`
(Recently deleted, mass change), `Looking for copies...` (Other copies) and `Comparing...` (candidate
preview). Use `Button loading loadingLabel="..."` or `Spinner text="..."`. A bare spinner, `aria-busy`
alone or a visually hidden label breaks the waits.

### Text on permanent chrome

Permanent chrome is what every main screen shows: the side bar header and footer, the pane tab bars
(hamburger, tabs, `+`). It comes before any dialog in the DOM,
so the unscoped lookups would find it first.

1. No button's visible text equals `Review`, `Use here instead`, `Lock Current Vault`, `New vault`,
   `Not now` or `Open vault file`: the flows click those with `selector: 'button'` and take the first
   match. (`Lock Current Vault` lives in the vault switcher menu, which is closed while the flows run.)
2. No visible text on chrome contains `Loading...`, `Please wait...`, `Opening...`, `Checking...`,
   `Comparing...`, `Looking for copies...`, `Sync now`, `Nothing to review`, `Unlock vault`,
   `Set a master password`, `Open or create a vault to get started` or `Continue without signing in`: the
   flows look for them in the page text.
3. The loading screen's whole text is exactly `Loading...`.
4. No `role="dialog"` or `role="status"` on chrome; `role="status"` belongs to the sync banners, which
   `banners(d)` reads. The offline banner has no role.
5. Icon-only chrome buttons that gain a name get an `aria-label` and a native `title`, never visible text.

## The restyle suite (opt-in)

`suites/restyle.mjs` proves what a change of look did: every screen of the app, in light and dark, as a
picture and as a list of its controls, against a reference recorded before the change. Run it by name,
whole (about 2 and a half minutes) or one area (10 to 45 seconds):

```bash
node scripts/verify/run.mjs restyle                          # every area
node scripts/verify/run.mjs restyle --only settings          # one area; repeat --only for more
node scripts/verify/run.mjs restyle --only settings --match  # the pictures must look the same too
node scripts/verify/run.mjs restyle --only settings --record # save this run as the reference
```

| Area | Shows |
|---|---|
| `start` | Sign-in, no vault open, create and unlock a vault, an empty vault, starting up, Claude Code not signed in |
| `first-run` | The first-run tour step by step, What's New |
| `home` | Home wide, scrolled, narrow and with no side panes, Needs attention, Customize, five open sessions, addresses hidden, two vaults, an empty vault |
| `vaults` | The Vaults pane: tree, search, favorites, vault menu, 240 and 480 px wide, two vaults, a locked one, addresses hidden, a rename, a drag over a folder |
| `tabs` | The tab strip with one pane, two, three and too many tabs, a document tab |
| `entries` | Entry pages by type, password history, the folder page |
| `sessions` | SSH, who drives it, connecting, an error, remote desktop states, host keys, a web page and a dialog over it, a command |
| `chats` | A new chat, one that asks, one that is done with a session beside it, menus, rewind, narrow |
| `chat-states` | Every kind of message and question in a chat, and its edges |
| `scheduled` | The Chats pane with a history, scheduled chats, their runs and dialogs |
| `activity`, `knowledge` | Agent activity; knowledge articles of an asset, a folder and the vault, one article, history, editing |
| `settings` | Every page of Settings |
| `new-entry` | The type picker, the form of every type, Edit entry with its icon and color pickers |
| `dialogs` | Quick Connect, folders, tools, import and export, vault dialogs, questions from agents, sync |
| `menus` | Popup menus with their submenus, the items of the application menu |
| `toasts`, `picker` | The messages in the corner; the login picker window |
| `looks` | Every color scheme and icon pack, and that the pack is kept after a restart |
| `sidebar-signed-in` | Trial, account, a team with a shared vault, vault settings, offline. The only area that needs the local Appwrite |

**Chat states.** The `chat-states` area shows what the `chats` area cannot: every kind of
message in one long chat, every question as a card in the chat and as the dialog an outside agent gets, the
edges (working, paused, ended, signed out, saved chats that cannot be read, a failed send, Full auto, no
Claude Code, a terminal chat, a long title, open menus), and a busy chat 400 px wide beside a session and in
an 860 by 700 window. The chats are made up and put into the app's own stores, and the questions arrive on
the app's approval events, so no provider runs. It is the longest area (about 45 seconds, over 100 pictures)
and adds about 20 seconds to a whole run. With `--match`, the two terminal chat pictures now and then differ
in how heavy the terminal draws its letters; run the area again before looking for a change.

```bash
node scripts/verify/run.mjs restyle --only chat-states
CV_CHAT_EXTRA=/path/to/more.json node scripts/verify/run.mjs restyle --only chat-states
```

`CV_CHAT_EXTRA` adds stops without changing the area: a JSON list of chats,
`[{ "name": "my-stop", "chatId": "my-stop", "messages": [...] }]`, with the other fields `showChat` in
`lib/restyle/chat-states-stage.mjs` takes. A script of your own can use `showChat`, `ask` and `answered`
from that file, and the sample chats and questions from `lib/restyle/chat-states-data.mjs`.

**What an area does.** `lib/restyle/areas/<area>.mjs` drives one device through its stops. The light and
the dark device run side by side, and two areas run at once, so at most four windows. At each stop
(`s.shot(name)`) the suite takes `.verify/<runId>/restyle/<area>/<mode>-<name>.png` at twice the window's
size, reads the controls of one region, and checks the layout rules. `s.menu` does the same for a popup
menu, `s.windowShot` for the login picker. A stop that breaks (`s.part`) is reported, with a picture in
`shots/`, and the rest of the area still runs. `report.txt` next to the pictures lists every problem.

**Quiet facts.** The Vaults pane can put a fact beside a name: an address or a folder's count at the end of
a tree row (`[data-meta]` in a `treeitem`), a vault's counts under its name (`[data-cv-vault-count]`). Home's
"Open now" cards show their session's screen (`[data-cv-session-preview]` in `[data-cv-home-open]`), which is
drawn text nobody can press. The words of a control are read without these three, so a row or a card is still
compared by its name. Nothing else is left out, and a button among them is still listed. The `vaults` area
reads the facts on purpose against the sample vault (`lib/restyle/quiet-facts.mjs`), and the `home` area
checks that every card draws its screen.

**Added stops.** A stop the reference does not have yet is taken with `s.shot(name, { added: true })`. It
gets a picture, its list of controls (in `added-controls.json` beside the pictures) and the layout rules,
is compared with nothing, and the run prints one line naming it. Once a stop is recorded its mark has to go:
a marked name that the reference has fails.

**What fails.** A control that is missing, new, renamed or out of order; a layout rule; a picture on one
side only; with `--match`, a picture in which more than 0.002% of the pixels look
different (about 90 pixels, less than one small icon).

**Reference.** The pictures are in `~/.conduit-verify/design-before/<area>/` (or `--before <dir>`, or
`CONDUIT_RESTYLE_BEFORE`), outside the repo; `fixtures/restyle/pictures.json` holds their names and
SHA-256, so a changed reference is noticed. The control lists are in `fixtures/restyle/controls/<area>.json`,
one per screen, the same for light and dark. `--record` replaces both for the areas it ran, and only when
nothing broke. A difference the new design makes on purpose goes in `fixtures/restyle/control-changes.json`
with its reason; its `screen` is one name, or a list of screens that change the same way. A change to a popup
menu is recorded the same way, with the menu's items. Never record again to make a lost control disappear.

**Layout rules** (`lib/restyle/rules.mjs`). They compare parts of the window with each other, so a new
size passes and one part out of line fails: `bars` (the pane headers and top tab strips share a height and
a top edge), `panes` (the side panes touch the window's edges), `vaults` (header, search and footer in
order, the footer at the bottom), `tabs` (each tab in its strip, each close button in its tab), `dialog`
(inside the window), `width` (the page never scrolls sideways), `freeze` (a dialog over a web page takes the
native page off the window, which would draw over the dialog).

**Why two runs look the same.** Every device starts at 10:24 on March 14, 2028 in New York
(`lib/restyle/clock.mjs`), its cursor does not blink, the pointer rests in a corner, and Claude Code and Codex
are stand-ins. A picture waits until the vault is saved, fonts and images are loaded, animations are at their
end and nothing has changed for a moment. What seconds, ports, ids and temporary folders still change is
written the same way in the page while the picture is taken (`lib/restyle/canonical.mjs`). Compare pictures
only from one Mac: fonts are drawn differently elsewhere.

**Speed.** The compiled main process is kept in `.verify/builds/` by a hash of its sources and used again
(`keepBuild` in the suite), so a change to the renderer alone starts at once. Each run has its own Vite
cache, so several agents can shoot from one checkout. Only the newest six runs keep their pictures.

Restyle devices also launch with `CV_KEEP_POPUPS=1`: popup menus and the picker close when they lose
focus, and a test device is rarely the active app, so the launcher keeps them open until the suite closes
them. The launcher also records global shortcuts instead of registering them (`globalThis.__cvShortcut`).
The devices launch with the system's light or dark mode emulated as the area's mode (`launchDevice(name,
{colorScheme})`; left out, Playwright emulates `light`, and `null` turns the emulation off), and `start`
runs on the theme `system`, a new install's default.

Every device runs in quiet mode: its windows are invisible and click-through, it never takes keyboard
focus, and on macOS it has no Dock icon, so a run does not interrupt whoever is using the machine. The
harness drives pages over CDP, which needs neither. To watch a run, set `CV_QUIET=0`
(`CV_QUIET=0 node scripts/verify/run.mjs sync`). The app reads window focus for heartbeat activity
and toast overlays, so the two suites that depend on them ran in quiet mode before this became the
default: `node scripts/verify/run.mjs ownership sync` passed all 17 scenarios in 218.6 s on
2026-09-29. If a focus-dependent check fails only in quiet mode, rerun it with `CV_QUIET=0` before
calling it an app bug.

## One-off screenshots

`node scripts/verify/capture-spacing.mjs <before|after> [--mode dark|light]` launches one quiet device
per mode and walks it through every screen with no scenarios and no checks (about 2 minutes a mode):
sign-in, the Vault Hub with four recent vaults (one with the Startup badge, automatic unlock and a Quick
Unlock fingerprint), the unlock dialogs, the side bar, panes and tab bars, popup menus,
entry dialogs, every Settings tab, the sync panels, toasts and the automatic unlock fallbacks
(`lib/spacing-screens.mjs`). Shots are page screenshots at CSS scale, since a quiet window captures
empty, and go to `.verify/spacing/<set>/<mode>-<nn>-<name>.png` with an `INDEX.md`; the same command
gives the same names, so a before and an after set line up file for file.

`node scripts/verify/capture-promo.mjs [--scene s1,s2,s3,s4,s5,s6] [--out <dir>]` writes the desktop footage of
the 0.18 promo video: 1440x900 windows at device scale 2 (PNG 2880x1800), Modern scheme, dark unless a
shot says light, in local mode with the fictional "Acme Infrastructure" vault (`lib/promo-data.mjs`; its
SSH tabs connect to a local mock server, `lib/promo-ssh.mjs`). Scenes: s1 Home and search typing, s2 sync
(conflict review, Settings > Sync, Use here instead; needs Docker and local Appwrite, and renames the two
devices through `CV_HOSTNAME`), s3 the six icon packs and light mode, s4 side bar pinned, floating and
hidden plus the pill tabs, s5 a terminal script and the AI activity card, s6 the startup settings. Each
run also merges a `shots.json` into the output folder: per file, a description and the pixel rects of the
elements a viewer should look at. The page screenshot has no native window frame, so the macOS window
buttons are drawn on, as in `capture-titlebar.mjs`.

`node scripts/verify/capture-tour.mjs [--clip vault,connections,...] [--mode dark,light] [--out <dir>] [--keep <dir>]`
records the first-run tour clips again (`src/assets/onboarding/*.webm`, one per step with a video in
`src/components/onboarding/onboarding-steps.ts`, each in dark and light), for example after a layout change. It
takes about 25 minutes and needs Docker and the local Appwrite for `your-phone` (a Pro user paired through a local
relay), `cloud-sync` (two devices of a Pro user) and the team clips (an admin and a member of a test team). Each
scene sets up its own devices and data, so a failing scene is reported at the end and the others still record.
Scenes find controls by role and accessible name (`lib/tour-scenes.mjs`). Each clip is a quiet 720x640 device at
scale 2 with the chats pane hidden and the Vaults panel at 240px, so the window is one clip region wide; it sits
against the screen's right edge so popup menus in the Vaults panel open inside it. Chromium's screencast takes the
frames of the main window and of its popup menus and toasts, which are windows of their own and are laid over it at
their place (`lib/tour-capture.mjs`). Every frame is cropped to a 720x360 region (1:1 in the tour's 720px column, or
480x240 at 1.5:1) placed from a real element's bounds, never a typed pixel box. No pointer is drawn. The render cuts
time spent waiting on sync or the server and encodes VP9 at 1440x720 and 20 fps. The two chat stills of the tour
and the What's New picture come from `capture-whatsnew.mjs`, cut the same way at 1:1: the stills to 720x360
on a tour device, the picture (a session on Home, the vault's card, the approval card) to 436x245 (the What's New
dialog's media slot); a crop that cannot keep some of the app around its card fails the run
(`--tour-only` writes the stills alone). Take the live lock first. `--keep` keeps each
clip's raw frames and manifest.

## Knowledge base checks

`node scripts/verify/capture-knowledge-interact.mjs [outDir]` drives the knowledge and secret chip screens like a
user (local mode, no backend) and prints a pass or fail per check.

`node scripts/verify/capture-knowledge-agent.mjs [outDir] [--model <m>] [--only <task>]` runs the real `claude` CLI
(your own login, so it costs tokens) against one isolated device. It seeds an asset, folder and vault articles,
then runs seven headless tasks at once from the app's own `agent/claude-code` folder and `CLAUDE.md`: work on an
asset, answer from an article, find folder knowledge, save a fact the user gives, generate a password, ask for a
password, and look at notes that should be moved. Each task's tool calls decide pass or fail; transcripts land in
`outDir` (default `.verify/knowledge/agent`). It deletes the memory folder Claude Code makes for the agent folder
under `~/.claude/projects/`. One pass is one sample: rerun a task with `--only` before trusting a change to the
instructions.

## Gotchas

- Playwright locator clicks time out in this app. Use `ui.clickText` / `ui.clickSelector` (DOM clicks);
  `page.keyboard` works.
- Every page call has a timeout. A device blocked by a macOS keychain prompt shows up as a timeout;
  never answer the prompt, `killDevice` it and fix the isolation.
- IPC calls change data but not renderer state. The flows use the UI for vault open and create so the
  renderer stays in sync; entry helpers send `vault:entry-changed` like MCP writes do.
- All devices run on one machine, so they share the sync identity's hardware hint (`hw_hint`, the
  macOS IOPlatformUUID); each still gets its own device id.
- Native web views do not appear in page screenshots.
- Serve a page the app's browser opens with `startPageServer(ctx.run, label, handler)` (`lib/page-server.mjs`;
  `htmlPage(html)` is a handler for one fixed page). For an https page nobody trusts, pass
  `{tls: selfSignedCert(ctx.run)}` (`lib/self-signed-cert.mjs`, which needs `openssl` on the PATH). The browser opens connections before it has a
  request for them, and a plain `server.close()` waits on such a connection forever; `stop()` closes
  them all. A cleanup step a scenario stops early has the same 45 s limit as one run cleanup stops.
- A device root (`/tmp/cv-<id>/<name>`) lives for the whole run, so a later scenario that launches the
  same name would get the earlier sign-in, settings, recent vaults and device id. `ctx.launchDevice`
  therefore refuses a name another scenario of the run already launched (a relaunch inside the same
  scenario is fine). Names and cloud folders are run-wide, not suite-wide: each suite uses its own
  prefix (approvals `ap`, backup `b`, copies `c`, external-agents `xa`, lifecycle `l`, mcp `m`,
  password `p`, resilience `r`, sync `s`; smoke uses `a`, `b`, `m`, `r` and `sp`) for its devices and its `<cloud>/<scenario>/` folders.
  `flows.createVault` refuses a path that already exists, since the hub would open that file instead.
- A relaunch after "Continue without signing in" opens with no vault open, because local mode is
  remembered for the app version: wait for `hub` after the relaunch, do not call `enterLocalMode` again.
- "Two copies of this vault" (another device syncs a different copy) fires when the other device's
  file hint has a different `file_id` or provider kind (`electron/services/sync/divergence.ts`). A byte
  copy carries the same `file_id` and a device opening it adopts it, so two copies in plain folders
  (both `local:`) are only caught by the 24-hour uncovered-marker rule, and a copy next to the shared
  file showed as needing review instead. The copies suite puts the two copies in folders named
  `Dropbox` and `OneDrive` (`dropbox:` and `onedrive:` locations) to get the prompt.
- The Settings dialog loads settings.json after it opens and then replaces its form; use
  `openSettings` (it waits) before changing a field.
- Cloud backup is per vault and off until turned on: in Settings > Backup, or by the new-vault form's
  "cloud backup" box, which is checked by default for Pro and Team (`createVault` leaves it so). A
  vault turned on while empty uploads nothing until its first edit, so the oldest cloud backup holds
  the first content; a restore from it can still remove every later entry.
- Vite serves the renderer in development mode, so React StrictMode runs every effect's cleanup once
  right after mount. Renderer code that clears state in an unmount cleanup breaks here first.
- A missing shared file is rebound (or the file-not-found banner shown) 30 s after the first missed read
  (spec 5.9 debounce); a rename on another device took 33 s to rebind in the lifecycle suite.
- The idle lock menu offers 5, 15, 30 and 60 minutes; any other positive whole number stored in
  settings.json shows as "Custom (N min)" and is kept on save (the main process honors it).
  `stubSystemIdle` makes the minute count irrelevant to wall time.
- On macOS every `/Volumes/...` path counts as a network path (`network-lock.ts`: polling, DELETE
  journal mode) and gets location kind `smb`; the devices list says "syncs on an external or network
  drive" for the run's cloud folder on an external disk.
- Every lock and quit of a synced vault publishes the shared file again (the final cycle writes
  `session_open = 0`, spec 6.4), so compare a shared file's content, not its bytes, across a lock.
- Cloud backup snapshot names carry milliseconds and a random tag
  (`vault_2026-09-26_14-03-07-412_a1b2c3.enc`, `electron/services/vault/cloud-backup-name.ts`), so
  uploads in the same second each keep a snapshot; order them by the object's `created_at`.
- The main process reads the plan at sign-in, start-up and token refresh (hourly); cloud backup
  checks call `authService.reloadProfile()` first, so `ctx.setTier` takes effect for them at once.
  Other main-process plan reads (tier capabilities) see the change only after such a reload, a
  token refresh or a relaunch; device limits come from the server.
- Test windows start with the sidebar collapsed, so the sidebar's sync indicator and vault menu are
  not in the DOM; `openSidebar(d)` opens it (or read the status from Settings > Sync).
- An agent terminal nobody typed into (or
  quiet for 2 minutes) is no AI task, so idle test devices report `busy.jobs = 0` and the take-over
  and displaced dialogs mention no AI task.
- A device relaunched behind a cut proxy comes up in cached auth mode (`authMode: 'cached'`, the
  user id kept, "Working offline" banner on the hub), so it still counts as signed in (spec 6.8).
