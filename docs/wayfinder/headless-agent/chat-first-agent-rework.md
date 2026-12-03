# Chat-first agent rework: product spec and build plan

Status: planning, private. Do not push, publish or open issues from this file. The repo is public.

This document assembles what the [wayfinder map](map.md) and its tickets decided. It makes no new decisions. Words in **bold** on first use are defined in the [glossary](../../GLOSSARY.md); every term here means what the glossary says.

- Part 1 is the product spec, for the owner.
- Part 2 is the build plan, for engineers and coding agents.

Research files live on local branches only (not pushed). Read one with `git show <branch>:<file>`. They are cited as `research/<name>` and all sit at `docs/research/<name>.md` on their branch.

---

# Part 1. Product spec

## 1. What Conduit becomes

- Conduit becomes a chat-first app.
- You talk to an AI **agent** in a **chat**.
- The agent works on your servers and vaults for you.
- Many chats can run at the same time. Each has its own agent and its own **sessions**.
- The app keeps the same Conduit look and brand. The layout is new.

What stays:

- Your vaults stay.
- The list of **assets** stays.
- You can still open SSH, RDP, VNC and web sessions by hand. These are **manual sessions**.
- **External agents** (Claude Code or Codex run outside Conduit) still work through Conduit's tools.
- Windows, Linux and macOS ship together.

## 2. The desktop layout

- Chats on the left. The open chat in the middle. Vaults on the right. ([layout decision][t16])
- On a narrow window, the left and right fold into one rail you switch.
- One tab strip sits over the middle. The chat is always the first tab. Its session tabs follow.
- A chat can stay open beside a full session tab.
- An "Open sessions" list shows every live session and who owns it: a chat, or "Manual".
- "Start a chat about this asset" is offered on manual sessions and on assets.

## 3. Chats

- Each chat is one conversation with one agent.
- Chats run side by side.
- The chat list has a "Working now" group at the top. It holds chats that need you, are running, or are paused.
- Below that: Pinned, Today, Yesterday, Earlier.
- Archived and Scheduled sit at the bottom.
- You can pin or archive a chat.
- A second view, "Needs you", lists every question waiting for you. It shows a count.
- Terminal chats sit in the same list (see section 13).

What a chat can reach:

- By default a chat can use every open vault. "Open" means trusted, or unlocked by you.
- A chat set to "all open vaults" also gains vaults you open later.
- You can limit a chat to chosen vaults. Do it when you start the chat, or later from the vault chips in its header.
- The chat header shows which vaults it can reach.

What a chat saves:

- Chats are saved on the **host** only. That is the computer that runs them.
- They are saved encrypted. The key sits in the computer's own secure store. You need no extra password to open them.
- Secrets are scrubbed out before saving.
- Screenshots are saved too. Screenshots older than 30 days are dropped to save space.
- Chats stay until you delete or archive them.
- A setting can auto-delete chats older than a time you pick.
- Chats are never synced to the cloud.

After a crash or quit:

- Every chat is saved as it goes.
- After restart, chats that were running show as paused, with a note.
- Their sessions are gone, and the agent is told so.
- A question that was waiting for you is asked again.
- You press Continue to go on. Nothing restarts by itself.

## 4. Agents and providers

- A **provider** is who powers the agent: Claude or Codex. No others.
- You pick the provider when you start a chat. It stays fixed for that chat.
- You can change the model inside that provider.
- To switch provider, start a new chat. The app can carry over a summary.
- Conduit uses your own Claude Code or Codex, installed and signed in by you.
- It runs under your own plan with that maker.
- Nothing from Claude or Codex ships inside Conduit.
- If none is found, Conduit shows how to install one.
- Conduit says which versions of each it supports.
- Conduit never shows a Claude or OpenAI login screen.
- Conduit never touches your Claude or OpenAI login details.
- Using your own API key stays an option.

([Codex sign-in route][t21], [Phasing and migration][t18])

## 5. Approval modes and always-ask actions

Every chat has an **approval mode**. There are three.

- **Ask**: every action needs your OK. Even looking.
- **Ask for changes**: looking is free. Changing things needs your OK.
- **Full auto**: the agent acts freely, except for always-ask actions.

Looking means things like: listing and searching entries, reading notes and documents, taking screenshots, reading a terminal or web page, and opening a session to an asset.

Changing means things like: running commands, typing, clicking, and creating or changing entries.

**Always-ask actions** need your OK in every mode, even Full auto. There are four:

- Deleting an **entry**.
- Revealing a secret.
- Typing a secret anywhere other than its own asset (see section 6).
- Creating or changing a scheduled chat.

How a question looks:

- It shows as a card inside the chat.
- A bar above the message box jumps to it.
- Every question names the vault.
- Normal questions offer three choices: Once, This asset in this chat, or Deny.
- "This asset in this chat" allows that kind of action on that one asset, in that one vault, for the rest of the chat.
- Deny can carry a short note that tells the agent why.
- Always-ask questions offer only Once or Deny.

Where you can answer:

- Normal questions: in the chat, in the "Needs you" view, or from a notification.
- Always-ask questions: they open the chat first.
- From a phone: normal questions take one tap. Always-ask questions need Face ID each time (or the phone's passcode, see AR9).

Rules:

- Nothing is ever approved or denied by waiting too long. The chat pauses and waits as long as it takes.
- The first answer wins, from any screen or device.
- A new chat starts in the mode you used last. That includes Full auto (see AR5).
- When an agent creates or changes something, it names the vault. If unsure, it asks you. The chat shows which vault changed.

([Approval rules][t11], [Scheduled chats][t15])

## 6. What Conduit promises about secrets

This is the exact promise, from [ticket 20][t20]:

> Agents use your secrets without seeing them. A secret is only typed into the asset it belongs to. Anything else needs your OK.

What it means:

- A secret is typed with no question only into a session of its own asset.
- Or into an asset that is set to use that secret.
- For a website, only when the page address matches the site saved on the entry. Like a password manager.
- Anywhere else (your own computer's shell, a server the agent picked, another asset) counts as revealing it. You are asked. This holds in every mode.

The docs must also say plainly:

- An agent that controls a server could still read what is typed there.
- AR4 below weakens this promise on web pages.

## 7. The multi-vault app

- Many vaults can be open at once: personal and team, and several team vaults.
- There is no limit on how many.
- Each vault gets its own section in the vault panel. It shows the name, a lock icon and a trust badge.
- Locked vaults stay in the list, greyed, with an Unlock button.
- One search box searches every open vault. Each hit says which vault it came from. Locked vaults are not searched, and the results say so.
- Locking a vault that chats are using shows a warning first.
- If you go ahead, that vault's sessions close and those chats pause with a note. They carry on once the vault opens again.

The Free plan rule stays:

- On Free, a vault can be open on one device at a time.
- If another device takes it, the host's chats pause with a note. Its running sessions stay up, as today.
- Pro and Team have no such limit.

([Multi-vault model][t10])

## 8. Trusted vaults

A **trusted vault** is one that agents may use without asking you to unlock it.

Turning trust on:

- You choose trust per vault.
- You type that vault's master password again.
- You see a plain warning of what agents can then do.
- The vault then shows a trust badge everywhere.
- You can turn trust off with one click. No password needed.
- "Trust this vault" is offered in the vault list and in a chat paused because its vault is locked.
- A team vault can be trusted only if a team admin allows it.
- What agents do in a team vault goes to the team's audit log.

Each time the app starts:

- One prompt lists your trusted vaults.
- One Touch ID (or Windows Hello) opens every one that has it set up.
- The rest ask for their password.
- After that, agents use them with no prompts until the app quits.
- Nothing extra is saved to disk for trust.
- If you skip the prompt, chats wait. Your phone shows "host needs unlock".

While the app runs:

- Closing the window keeps trusted vaults open. Agents keep working.
- Locking the screen keeps them open too.
- The window opens again with no unlock (AR1).
- Showing or copying a password in the window asks for nothing (AR2).

Trust turns off by itself, and must be granted again, when:

- You sign out of Conduit on that computer. This ends trust for every vault there.
- The vault's master password changes. This ends trust on every computer.
- You lose rights to the vault: a team admin turns agent trust off, you leave the team, or the vault belongs to another account.
- No agent has used the vault for 30 days.

Vaults that are not trusted keep today's rules:

- They lock when the window closes to the tray.
- They lock on idle or screen lock, if you turned that on.
- Agents cannot open them. Agents ask you to unlock.

([Trusted vault lifecycle][t09])

## 9. Sessions and session cards

- A session an agent opens shows in the chat as a small live view. This is the **session card**.
- The card can open to a full tab.
- **Take over** always opens the full tab. You drive, and the agent pauses on that session.
- **Hand back** gives the session to the agent again.
- A bar in the tab says who is driving: the agent (you watch) or you.
- A session belongs to one chat at a time.
- If two chats need the same asset, each opens its own session.
- If an asset allows only one connection, the second chat waits and tells you.

When sessions close:

- When a chat is archived or deleted, the sessions its agent opened close.
- Sessions an agent opened also close after 30 minutes idle, once the agent is done.
- A session you took over becomes a manual session and stays open.

([Chat data and session ownership][t12], [Desktop layout][t16])

## 10. Rewind

**Rewind** takes a chat back to an earlier message. You called this very important.

- Press rewind on one of your own messages.
- Before it happens, the app lists what the agent did after that point that cannot be undone. For example, commands run and entries changed.
- The chat goes back to that message. Your old text is back in the box, ready to edit and send again.
- The part you rewound past is kept as a hidden part. A marker in the chat lets you reopen it or switch back to it.
- Every hidden part is kept, not just the last one.
- Sessions stay open.
- An optional box, unticked by default, says "also close sessions opened after this point".

What rewind does not do:

- It never undoes anything on a server, desktop or website.
- It never undoes changes in a vault.
- It only changes what the agent remembers.

Known gap: after a rewind, a session opened in the hidden part stays live, but its card is gone from the chat. Only the "Open sessions" list and the tab strip still show it.

## 11. Scheduled chats

A **scheduled chat** is a saved setup that runs by itself on a timer. Each firing is a **run**. Each run shows up as a normal chat.

- Timers only: every day, week or month at a set time, or every so many hours.
- You create scheduled chats in the app.
- An agent can suggest one. Creating or changing one is an always-ask action.
- Each scheduled chat has its own approval mode, set when you create it.
- When a run needs your OK, it pauses, shows "needs you" and notifies the desktop and your phone. It waits for you. It never times out.
- Always-ask actions in a run always wait.
- Missed runs: if the host was asleep or off, or its trusted vault was not unlocked yet, the run starts once, late, as soon as it can. It carries a note that it ran late.
- Missed runs never pile up. Only one catch-up run happens.
- You are told when a run is waiting on an unlock.
- Scheduled chats sit in their own group in the chat list.
- A phone can see scheduled chats and their runs, pause or resume one, and start a run now. Creating or changing a schedule is done at the host.

([Scheduled chats][t15])

## 12. External agents

An external agent is a tool outside Conduit, like Claude Code or Codex in your own terminal, that uses Conduit's tools.

- One setting, "Allow external agents", decides whether they can connect at all. It is off until you turn it on.
- While it is off, nothing outside Conduit can connect to Conduit's tools. A program that tries is refused with a message that says where to turn the setting on.
- While it is on, any program running as you on this computer can connect, as today. Conduit asks nothing when a program connects and cannot tell programs apart (AR11).
- An external agent can use any open vault, under the same approval rules as a chat.
- A locked vault stays closed to it.
- One approval mode covers every external agent. It starts at Ask for changes.
- The secret rule in section 6 applies to them the same way.
- Their questions pop up from Conduit, and also go to your phone.
- Today, after an automatic unlock at startup, agents wait until you touch the app. That wait is removed (AR6).
- The desktop keeps its own log you can view of what agents and external agents did. For an external agent, the log shows the name the program gives itself, marked as such.

([External agents][t14] and its 2026-12-02 addendum, [Phasing and migration][t18])

## 13. The terminal fallback

- Any chat can be started as a terminal chat instead.
- A terminal chat runs Claude Code or Codex in a terminal pane, as today's app does.
- If a normal chat cannot start, the app offers a terminal chat.
- Only Claude and Codex. The six other terminal agents in today's app are removed.
- Terminal chats are not saved by Conduit. They cannot be rewound.
- They have no session cards.
- Conduit treats them as external agents. Questions pop up over the window, not in the chat.
- A terminal chat works with "Allow external agents" off, because Conduit starts it and gives it its own session token (decision D9 in the build plan, decided by default on 2026-12-03 while the owner was away).
- A strip in the chat lists what it lacks.
- A terminal chat has an "Open as a normal chat" button.
- On the phone, terminal chats show greyed and open only on the host.

## 14. Running with no window

- Conduit keeps chats and sessions running from the tray with no window open.
- It can start when you log in.
- The tray icon shows a count of questions waiting.
- The tray menu lists only chats that need you or are working, plus Show Conduit and New chat.
- The tray shows how many vaults are open.
- Quit says what it will stop.
- Desktop notifications tell you when an agent needs you.
- A normal question's notification offers Once, Deny and Open chat.
- An always-ask question's notification offers only "Open to answer".

## 15. Hosts, remotes and pairing

- The **host** is the desktop that runs chats.
- A **remote** is a phone paired to a host.
- **Pairing** links them. One phone can pair with several hosts.

How pairing works:

- The host and the phone are signed in to the same Conduit account.
- The host shows a QR code. It expires after a few minutes.
- The phone scans it.
- Both show a short code. You confirm the codes match on both the phone and the host.
- Pairing makes fresh keys just for this link.
- A paired phone does not use up one of your device slots.

What a remote can do:

- Read and send messages.
- Start new chats, and pick their approval mode and vault reach.
- Approve or deny.
- Rewind.
- See screenshots and session cards as pictures.

What a remote cannot do:

- It cannot take over a session by hand.
- It can never see a password. A reveal approved from the phone goes to the agent, not onto the phone's screen.

Face ID:

- Asked each time you open Chats after the app was closed or in the background for more than about a minute.
- Asked for each always-ask approval.
- Not asked for every message.
- When Face ID fails or is not set up, the phone's passcode works for all of these (AR9).

Removing a phone:

- From the host's settings, or from your account on any signed-in device.
- It loses access at once.
- The host lists every phone paired to it, and when each was last used.
- A removed phone shows a "removed" screen once, then drops that host.

When the host is off or asleep:

- The phone keeps no chat history.
- It shows only the host's name and when it was last seen.

When the host needs an unlock after a restart:

- The phone still shows the host's chats, paused, with a banner.
- New chat is turned off until someone unlocks at the host.

The live link:

- A small relay service beside Conduit's backend carries the link.
- Messages are end-to-end encrypted. The relay passes them along and cannot read them.
- It runs on the same server as the rest of the backend.
- It works from anywhere and needs a signed-in account.

([Pairing and phone identity][t13])

## 16. The phone's Chats area

- Chats opens full screen over the app.
- You reach it from a Chats row on the vault list, and from a Chats button in the tab strip.
- The rest of the app stays as it is.
- Chats works after Face ID even when no vault is open on the phone. The phone's own vaults stay locked.
- With one host, the phone skips the host list and opens that host's chats.
- With several hosts, a "Needs you" section across all of them sits on top of the host list.
- Each host's chat list has three views: All chats, Needs you, and Scheduled.
- Long-press your own message to rewind. A tip shows this once.
- Session pictures refresh only while on screen. They cannot be saved or shared.
- A new chat from the phone uses that host's last used approval mode.
- Settings gets a Chats section: paired hosts and chat notifications.
- iPad in landscape uses two columns: the chat list and the chat.
- Free users see the Chats row. Tapping it opens a plan sheet.

([iOS Chats area][t17])

## 17. Notifications

On the desktop: see section 14.

On the phone:

- Only three messages are ever sent: "Your agent needs you", "Your agent replied" and "Your agent is done".
- They never name the host, the chat or the work.
- Press and hold one, and the phone fetches the real question from the host. You never approve blind.
- From there, normal questions offer Once, Deny and Open chat.
- Always-ask questions open the chat.
- If the host already answered, the phone shows "Already answered".

## 18. What is free and what is paid

- Desktop chats: free on every plan.
- Pairing a phone: Pro and Team.
- Scheduled chats: Pro and Team. No cap on how many.
- Free plan: a vault can be open on one device at a time. Pro and Team have no such limit.
- When a paid plan ends: pairings stop working and scheduled chats stop running. Both are kept. They work again on renewal.

## 19. Accepted risks

You accepted each of these. They are stated plainly. Part 2 refers to them by number.

- **AR1.** With the window closed or the screen locked, trusted vaults stay open and agents keep working. The window reopens with no unlock. ([t09])
- **AR2.** Anyone at the unlocked computer can read every password in a trusted vault. Showing or copying a password asks for nothing. ([t09])
- **AR3.** After a restart while you are away, remote chats cannot use a trusted vault until someone unlocks it at the host. The phone shows "host needs unlock". Scheduled runs wait too. ([t09], [t15])
- **AR4.** Running a script in a web page is a normal action, not always-ask. A script the agent runs in a page could read a secret Conduit just typed into that same page. This weakens the secret promise. ([t11])
- **AR5.** A new chat starts in the last used approval mode, including Full auto. A chat can begin with no questions except always-ask ones. ([t11])
- **AR6.** After an automatic unlock at startup, with "Allow external agents" on, an external agent can use that vault before you are present. ([t14])
- **AR7.** Driving your own signed-in Claude Code and Codex carries a policy risk. OpenAI's docs say: "App-server authentication has never been permitted for commercial or hosted services." Anthropic's pages can be read two ways. Either maker could change its rules or block this. ([t01], [t21])
- **AR8.** The relay service is one more server piece to run and watch. Accepted as a cost. ([t13])
- **AR9.** Anyone who knows the phone's passcode can approve anything from the phone, including revealing a secret to an agent. ([t17])
- **AR10.** Today's shipped app has a confirmed secret leak: an agent can have a secret typed anywhere with no question. The fix ships only with the whole desktop rework. Until then the leak stays, and it is kept quiet because the repo is public. ([t18], [t20])
- **AR11.** While "Allow external agents" is on, any program running as you on this computer can connect and act under the external agent approval mode. Conduit cannot tell programs apart. The action log can only record what each program says about itself. ([t14] addendum 2026-12-02)

## 20. Out of scope

- Grok. It has no agent kit and only a test version of its command-line tool.
- Android. There is no Android app.
- Cloud sync of chat history. Chats live on the host only.
- A separate always-on background service. The tray does this job.
- A direct phone link on the same network. The link goes through the backend relay.
- Event triggers for scheduled chats, such as an asset going offline. Timers only for now.

## 21. Mockups

Rough mockups. They are throwaway and none of it ships. Open each `index.html` in any browser.

- Desktop: [prototypes/desktop-layout/index.html](prototypes/desktop-layout/index.html), notes in [NOTES.md](prototypes/desktop-layout/NOTES.md). The decisions on it are in [ticket 16][t16]. Layout 1A was chosen; 1B is the narrow-window fallback.
- Phone: [prototypes/ios-chats/index.html](prototypes/ios-chats/index.html), notes in [NOTES.md](prototypes/ios-chats/NOTES.md). The decisions on it are in [ticket 17][t17]. Option B was chosen.

---

# Part 2. Build plan

Read this part as the working brief for each build step. Part 1 holds the product rules; each step links to the Part 1 sections it builds and to the tickets that decided them. Facts carry the tickets' tags: **verified** (read in source or a primary doc, or run), **not verified**, or **recommendation** (research advice the owner did not decide on).

## R. Release shape

- One big desktop release holds build steps 1 to 5. No betas before it. ([t18] decisions 1 to 3)
- The phone phase follows as its own release: the relay service, pairing, the iOS Chats area and push, plus a desktop update for the host side.
- The secret leak fix (step 1) ships inside the desktop release, not earlier (AR10).
- Coordinated releases: only the phone phase needs desktop and iOS to ship together.
- Every release tag needs `docs/releases/vX.Y.Z.md` merged first ([../../releases/README.md](../../releases/README.md)).

Backend needs by step:

| Step | Backend change |
|---|---|
| 1 | None found. |
| 2 | None in schema (the lease row already allows several vaults per device, verified). Check the heartbeat and release paths with several vaults (step 2 checks). |
| 3 | None. |
| 4 | A team admin policy field for agent trust (no field exists in `appwrite/src/schema/tables.ts`, verified). |
| 5 | A plan gate for scheduled chats (where it is enforced is still to design). |
| Phone | The relay service on the same server, pairing records, push through Appwrite Messaging, a plan gate for pairing. |

## Research recommendations that were not adopted

These sit in the research files and tickets 01 to 06. A later decision overrides each. Build to the decision, not the research.

| Research said | Decided instead |
|---|---|
| Ship API keys first; ask before the subscription route ([t01], [t02]) | Drive the user's own signed-in programs now; API keys stay an option ([t21]) |
| Bundle a pinned Codex, with a setting for the user's install ([t03]) | Nothing bundled; the user's own install only ([t18] decision 6) |
| Rows plus Realtime for the live chat in v1 ([t05]) | A small relay service for the live link ([t13] decision 8) |
| A separate UI unlock for the window (walk-up guard) ([t06]) | No walk-up guard (AR1, AR2) |
| A phone can never approve a reveal ([t06]) | A phone approves anything; always-ask needs Face ID or passcode ([t11], [t17]) |
| Keep the startup MCP hold ([t06], [t14] recommendation) | Hold removed (AR6) |
| A strict default mode for new chats ([t07]; Ask for changes in [t11] recommendation) | Last used mode (AR5) |
| Always-ask for `website_execute_js` ([t11] recommendation) | Act (AR4) |
| Face ID itself for always-ask on the phone ([t17] recommendation) | Passcode also works (AR9) |

---

## Step 1. Secret rule fix and external agent approval

**Goal.** Close the off-asset secret leak, add the "Allow external agents" switch (off by default), and put every external agent call behind Conduit's own approval gate.

**Scope.** Builds Part 1 sections 5 (as it applies to external agents), 6 and 12: the "Allow external agents" switch and its update notice, the single external agent approval mode, and removing the startup hold. Also the desktop's viewable log of agent and external agent actions. No program is identified on any OS.

**Decisions implemented.** [Secret references][t20] decisions 1 to 4; [External agents][t14] decisions 2 to 5 and the 2026-12-02 addendum (the "Allow external agents" switch, which replaces decision 1); [Approval rules][t11] classes and always-ask list; [Phasing][t18] decision 9 (external agents start in Ask for changes; the desktop log exists).

**Technical approach.**

- The leak (verified, [t20]): `substitutePayload` in `electron/ipc-server/secret-guard.ts` and `electron/services/secrets/secret-resolver.ts` resolve `{{secret:}}` and `{{cred:}}` references after checking only that the vault is unlocked, never the destination.
- Add the destination check where references are resolved. The tools that take a reference are `terminal_execute`, `terminal_send_keys`, `rdp_type`, `vnc_type`, `website_type`, `website_fill_input` and `connection_open` (password field). A destination that fails the rule raises an always-ask prompt.
- Tool classes come from the table in [ticket 11][t11] (summarised under "Security model" below). The only category map today is `mcp/src/tool-categories.ts`, and it has no delete or always-ask category (verified).
- Existing approval plumbing: `electron/ipc/approval.ts`, `electron/services/reveal-approvals.ts`, `electron/ipc-server/credential-reveal.ts`. Today it times out after 60 s and auto-denies with no window (verified). Both behaviours contradict [t11] decision 3 (no timeouts).
- Remove the startup hold: `electron/ipc-server/mcp-hold.ts`, checked first in `handleRequest` in `electron/ipc-server/server.ts`, released from `electron/ipc/startup-vault.ts` (verified, research/trusted-vault-key-storage).
- Desktop log, recommendation (research/trusted-vault-key-storage section 6): log every vault-touching socket request in the main process with agent name, tool, entry id and result, secrets redacted; send team vault events through `logAudit` in `electron/services/audit.ts`.
- The switch: check it first in `handleRequest`, where the startup hold sits today. With it off, refuse every request that does not carry a valid session token, with a message naming where to turn it on. Agents Conduit starts itself get a per-session token through an environment variable, so they are never counted as outside Conduit (recommendation, same research). Nothing identifies outside programs.

**Known constraints.**

- Agent identity on the socket is self-declared: `parseAgentIdentity` in `electron/ipc-server/agent-requests.ts` accepts any `{id, pid, client}` (verified).
- The Unix socket is mode 0600. The Windows named pipe uses Node defaults with no explicit access list; what it really allows is not verified.
- The main process keeps no audit log of tool calls. Only `mcp/src/audit.ts` writes one, so a direct socket call leaves no trace (verified).
- Output scrubbing (`electron/services/secrets/secret-scrubber.ts`) is exact-match only. It does not cover screenshots, usernames or one-time codes (verified). It is an accident guard only.
- `ssh_key_generate` says "REQUIRES USER APPROVAL" in its tool text, but no such prompt exists (verified, [t11]). It is Act under the new classes.
- AR4, AR6, AR10, AR11 apply.

**Spikes or checks owed.**

- Read every typing handler in `electron/ipc-server/server.ts` that takes a secret reference. A destination check there is not ruled out (not verified).
- The Windows pipe's real access rules. With the switch on, only the current user's programs should reach it; this is set up in the switch ticket and checked on a real Windows machine.

**Still to design during build.**

- The wording of the switch, its settings line, the refusal message and the update notice ([t14] addendum).
- What the desktop log records, how long it keeps it, and where it is shown ([t14]). Program names from external agents are self-declared and shown as such.
- Correct `docs/KNOWLEDGE_BASE.md` and `docs/FEATURES.md` to the new promise ([t20]).
- Found while writing this spec, not in ticket 18's sweep: the rule needs to know which entry a session was opened from. Sessions record no vault or entry today ([t12]); step 2 is where sessions gain vault, entry and owner. How step 1 learns a session's entry before step 2 is open.
- Found while writing this spec: where step 1's code lives before release. Pushing it to the public repo reveals the leak (AR10).

**Tests named up front.**

- Unit (Vitest, `electron/ipc-server/__tests__/` and `electron/services/secrets/__tests__/`): the secret typing rule (own asset, asset set to use the credential, matching web address, every other destination asks in every mode); tool classes and always-ask per mode.
- MCP layer (`mcp/vitest.config.ts`): tool classes from `mcp/src/tool-classes.ts`.
- External agents: switch off by default (fresh install and after the update); every outside call refused while off, with the message; calls allowed while on; Conduit's own agents pass with the switch off by their session token; locked vault stays closed; one mode for all, starting at Ask for changes; startup hold removed; log records the self-declared name.
- Live suites (new): `approvals`, `external-agents`. Re-check the existing `mcp` suite and the `mcp-after-auto-unlock` scenario in `docs/AUTO_UNLOCK.md`, which expects the hold.
- Mutation scope, held to 80 percent: the secret typing rule (first in line), approval rules, the "Allow external agents" switch and the external agent approval mode.

**Definition of done.** Every listed test written red then green; `npx tsc --noEmit` and `npm run build` pass; mutation score of 80 percent or more on the security parts above, each survivor killed or noted harmless with a reason; `approvals` and `external-agents` live suites pass; the switch is off by default and the update notice shows once; `docs/FEATURES.md` entry written.

---

## Step 2. Multi-vault app and the new layout

**Goal.** Let many vaults be open at once, give every session a vault, entry and owner, and put the new chat-first shell in place.

**Scope.** Builds Part 1 sections 2 (shell, panels, tab strip, "Open sessions" list) and 7. Chat panes stay empty until step 3.

**Decisions implemented.** [Multi-vault model][t10] decisions 1 to 5; [Desktop layout][t16] decisions 1 and 2 (shell parts); [Chat data][t12] (sessions record vault, entry and owning chat); [Domain language][t08] (terms on screen).

**Technical approach.**

- Characterisation tests first: pin today's single-vault behaviour before touching it ([t19]).
- Replace the single active vault with a set of open vaults. Every lock path finds and closes only its own vault's sessions.
- Every MCP tool call names its vault. Every prompt names it. "This asset in this chat" covers that asset in that vault only ([t11]).
- Layout per [prototypes/desktop-layout](prototypes/desktop-layout/index.html) pages 1 and 5.

**Known constraints** (verified by code survey, [t10]).

- `AppState.vault` and `getActiveVault()` have about 110 call sites in 28 files, plus about 100 direct uses. About 210 in all.
- The sync slot allows exactly one personal vault. Personal and team vaults are mutually exclusive today.
- `closeAllSessions` (`electron/services/state.ts`) is global. Sessions record no vault id.
- The lock reason is one global value. The renderer vault store holds one vault. Idle lock and auto-unlock assume one vault.
- MCP tools take no vault parameter.
- A soft lock (another device took the vault) clears the key and leaves sessions running. A manual lock closes all sessions.
- The device lease (`personal_vault_sessions`) is one row per user, vault and device, so one device can hold several vaults. The 5-device cap counts devices, not vaults.
- Team vault sync is last-write-wins per entry, and agents now write too. Left as is ([t10]).
- Not verified: iOS behaviour with several vaults; server heartbeat and release paths for a device holding several vaults.

**Spikes or checks owed.**

- Server heartbeat and release paths with several vaults on one device.
- The iOS app against an account whose desktop holds several vaults.

**Still to design during build.**

- The vault on tool calls: a vault parameter or a vault-qualified entry id ([t10]).
- The final name of the vault panel, "Vaults" in the mockups ([t16]).
- "Birchwood Clinic" is cut short in the 1A vaults panel ([t16]).

**Tests named up front.**

- Characterisation tests pinning today's behaviour, before the refactor.
- MCP layer: vault parameter on tools.
- Unit: per-vault lock closes only its own sessions and pauses only its chats; locking a vault in use warns; Free plan one-device rule pauses chats and keeps sessions.
- Live suites: ticket 18 names no new suite for this step. Run the existing suites that cover what the refactor touches (for example `sync` and `ownership` for leases and sync), per `CLAUDE.md`.
- Mutation scope: report-only, except any change to approval rules or the secret typing rule, which stays at 80 percent.

**Definition of done.** Characterisation tests pass before and after; listed tests red then green; `npx tsc --noEmit` and `npm run build` pass; affected live suites pass; mutation mark held on any touched security part; `docs/FEATURES.md` entry written.

---

## Step 3. Native chats for Claude and Codex

**Goal.** Chats with a structured, saved, rewindable conversation on the user's own Claude Code and Codex, with approvals and session cards.

**Scope.** Builds Part 1 sections 3, 4, 5 (per-chat modes, cards, "Needs you", notifications inside the app), 9, 10 and 13.

**Decisions implemented.** [Claude Agent SDK fit][t02]; [Codex integration path][t03]; [Codex sign-in route][t21]; [Chat data and session ownership][t12] decisions 1 to 9; [Approval rules][t11]; [Desktop layout][t16] decisions 2 to 6; [Chat app patterns][t07]; [Phasing][t18] decisions 5 to 7.

**Technical approach, Claude** (research/claude-agent-sdk-fit, all recommendations unless tagged).

- Rebuild `electron/services/ai/engines/claude-code-engine.ts`. Its defects (verified by reading the file): `bypassPermissions` with a no-op `respondToApproval`; a dead `partial_assistant` branch (the real type is `stream_event`, only with `includePartialMessages: true`); a non-existent `user_replay` type; in-memory sessions only; "rewind" that starts a new conversation; a packaged spawn built for the old `cli.js`; an old SDK pin (`^0.2.45`, lockfile 0.2.141; latest 0.3.334 has breaking changes).
- Point the SDK at the user's install with `pathToClaudeCodeExecutable`. Probe known install paths: a Finder-launched app may not inherit the shell `PATH` (assumed).
- Approvals on `canUseTool` plus `PreToolUse` hooks. `canUseTool` can wait with no limit while the app runs (documented). Hooks time out at 600 s, so the long wait never goes in a hook.
- Build the child `env` by hand. A stray `ANTHROPIC_API_KEY` silently beats the subscription (documented). The init message reports the active method in `apiKeySource`.
- Keep the provider's own transcript files and write Conduit's own record from the stream. Do not use `sessionStore`: it cannot be combined with file checkpointing; the SDK throws (verified in the package).
- Rewind by forking: `forkSession({upToMessageId})`, then resume the new id. `resumeSessionAt` on disk is not verified.
- Keep the stdio MCP server in `mcp/` for chats and external agents alike.
- `settingSources: []` and an empty built-in tool list keep a chat on Conduit's tools only.
- Naming: Anthropic's pages allow "Claude" or "Claude Agent" in menus, not "Claude Code" as a product label (research/subscription-login-rules).
- One child process per chat.

**Technical approach, Codex** (research/codex-integration-path, recommendations unless tagged).

- Drive `codex app-server` over stdio JSON-RPC, not `@openai/codex-sdk`. The SDK runs `codex exec`, which cancels every MCP tool approval (verified in source).
- Rebuild `electron/services/ai/engines/codex-engine.ts`. Its defects (verified against the protocol): spawns `--app-server` (the command is the subcommand `codex app-server`); calls the removed `thread/rollback`; wrong field names on deltas and usage; `turn/interrupt` without `turnId`; no MCP approvals (they fall into an invalid error reply); one global stream, so only one chat at a time; in-memory sessions.
- One app-server per app run serving many threads, initialised with `experimentalApi: true` and a stable `clientInfo.name`. Parallel turns on one app-server are not verified.
- Attach Conduit's MCP server per thread through the `config` map on `thread/start`, `thread/resume` and `thread/fork`, under a name that cannot collide with the user's own `conduit` entry. Re-send the same config on every resume and fork.
- Approvals arrive as `mcpServer/elicitation/request`. No timeout in source (not tested live). Also answer `item/commandExecution/requestApproval`, `item/fileChange/requestApproval` and `item/permissions/requestApproval` so a chat never hangs. Reply only `accept`, `decline` or `cancel`; do not surface the `persist` "always" option.
- Conduit's tools carry no read-only hints, so generate per-tool `approval_mode` from the class map. Policy `on-request`.
- Set `tool_timeout_sec` explicitly: docs say 60 s, source says 300 s.
- Rewind with `thread/fork` and `lastTurnId` (non-destructive). `thread/revert` is destructive.

**Technical approach, both providers.**

- Version check at start, with the supported versions stated, and install help when none is found ([t18] decision 6).
- Chat storage: encrypted on disk, key in the OS store through Electron `safeStorage`. Use the async API: Electron 45 deprecates the sync calls and 46 removes them (verified, research/trusted-vault-key-storage).
- Approvals that die with the provider process are asked again after restart ([t12] decision 8).
- Terminal fallback through the external agent approval mode ([t11] decision 6). Whether it needs "Allow external agents" on is an owner decision still open (build README). Remove the six other harnesses in `electron/services/ai/cli-harnesses.ts`: `grok`, `cursor`, `openclaw`, `gemini`, `copilot`, `opencode` (verified ids).

**Known constraints.**

- Today's chat is a terminal pane: `terminalMode` is hard-coded `true` in `src/stores/aiStore.ts` (verified).
- Provider programs change almost daily. The user's install drifts in version, and app-server is labelled experimental.
- `safeStorage` is readable by any same-user process on Windows, and on Linux depends on the secret store (`basic_text` is unprotected). Chat encryption protects against other users and disk theft, not malware running as the user.
- Saved screenshots can hold secrets that scrubbing misses.
- Terminal-pane Codex today writes a project `.codex/config.toml` into the user's project (verified).
- `docs/FEATURES.md` claims Codex edit-and-retry through `thread/rollback`, which no longer exists.
- AR5 and AR7 apply.

**Spikes or checks owed.**

- Five chats in parallel: memory and CPU.
- Codex: parallel turns on one app-server; removing built-in shell tools; ignoring the user's `config.toml`; tool timeout.
- Claude: hours-long waits in `canUseTool`; `resumeSessionAt` on disk; whether the `defer` hook works through the SDK.
- Whether plan credits cover SDK-launched Claude Code (not verified).
- The real-provider suite before release.

**Still to design during build.**

- How to handle, and tell the user, that saved screenshots can hold secrets ([t12]).
- "This asset in this chat" crowds the approval row: a short label with a tooltip, or a second line ([t16]).
- Full auto is easy to miss on New chat with only a "Last used" tag ([t16]).
- Wording for a chat that reaches all open vaults, including vaults opened later ([t16]).
- After a rewind, a session opened in the hidden part stays live but its card is gone ([t16]).
- Found while writing this spec, not in ticket 18's sweep: how the API-key option is set up, given Conduit never handles provider credentials ([t21]).
- Found while writing this spec: which provider versions are supported, and how that statement is shown.
- Found while applying the 2026-12-02 addendum: whether terminal chats need "Allow external agents" on ([t14] addendum).

**Tests named up front.**

- Provider stand-ins replaying recorded streams, stamped with the program version: approvals per mode, resume, fork rewind, a process dying mid-approval (asked again after restart).
- Terminal fallback through the external agent approval mode, and with the switch as decided.
- Chat data: encrypted storage, scrubbing, the 30-day screenshot drop, rewind with a hidden branch, session ownership, waiting on single-connection assets, restart recovery with approvals asked again, 30-minute idle close.
- Live suites (new): `chats` (send, save, rewind branch, restart shows paused), `approvals`. The real-provider suite before release.
- Mutation scope, held to 80 percent: approval rules (modes, "This asset in this chat" scope, first answer wins, no timeout), chat storage encryption and scrubbing.

**Definition of done.** Listed tests red then green; stand-ins recorded for both providers; `npx tsc --noEmit` and `npm run build` pass; 80 percent on the security parts above; `chats` and `approvals` live suites pass; six harnesses removed; `docs/FEATURES.md` updated (new chats, removed harnesses, rollback claim).

---

## Step 4. Trusted vaults and running from the tray

**Goal.** Trusted vaults that stay open for agents, and sessions and chats that keep running with no window.

**Scope.** Builds Part 1 sections 8 and 14, the "host needs unlock" state, and team admin control of agent trust.

**Decisions implemented.** [Trusted vault lifecycle][t09] decisions 1 to 8; [Trusted vault key storage][t06] (in memory, nothing new on disk); [Sessions without a window][t04]; [Windowless session spikes][t23]; [Desktop layout][t16] decision 7 and pages 6 and 10; map settled item 5.

**Technical approach.**

- Trust is in memory for the app run, one human unlock per app start, nothing new on disk ([t06], [t09]).
- Lock rules for trusted vaults only. Today the window `close` handler in `electron/main.ts` calls `lockVaultFromMain('window-close')`, which runs `lockPersonalVault` in `electron/ipc/vault-lock-flow.ts`: `closeAllSessions()`, backups torn down, `vault.lock()` (verified). Idle and screen lock live in `electron/ipc/vault-idle.ts` and `electron/services/vault/idle-lock.ts`.
- Web sessions (from the spike on macOS, [t23]): a dedicated hidden session host window always holds the views. After every load, call `webContents.setBackgroundThrottling(false)` at runtime on each view and on the host; the `webPreferences` flag alone is not enough. Never use `paintWhenInitiallyHidden: false`. A view must always live in some window: change `hideSession`, `hideAllSessions` and `captureAndHide` in `electron/services/web/manager.ts` to hand views back to the host. Keep `sendInputEvent`; it worked with no focus. If `capturePage` throws "surface not available", run one DevTools `Page.captureScreenshot`, then retry. Put a timeout on every capture. The host window must outlive the UI window. Keep `powerSaveBlocker` as cheap insurance.
- VNC: move the protocol to the main process with `rfb2`, and make the VNC view a frame viewer like RDP ([t04]). Today VNC tools relay to the renderer and time out after 10 s with no mounted view, and the renderer holds the VNC password (verified).
- RDP: replace the one-time `setWindow` binding with an attach call, so an agent-opened session can send frames to a window opened later (`electron/ipc-server/open-session.ts`, `electron/services/rdp/session.ts`).
- Replace `getAllWindows()[0]` in `electron/ipc/engine.ts` and `electron/services/ai/provider.ts` with `AppState.getMainWindow()` before any second long-lived window exists.
- Approval prompts reach the user through notifications and the tray badge instead of auto-denying when no window exists (`electron/ipc/approval.ts`).
- Recommendation ([t04]): add pull calls so a newly opened window can list live sessions and pending approvals; today the renderer only learns of agent sessions from push events.
- Recommendation ([t04]): on Windows, agent web sessions opened with no window use the Chromium engine, because the WebView2 helper's window is owned by its host window and cannot be adopted.

**Known constraints.**

- Windows, Linux and VNC login are untested (see "Platform coverage").
- A view in no window cannot be screenshotted reliably: one capture, then hangs (verified on macOS). Conduit's current MCP screenshot of a background web tab is likely unreliable today (inferred, not tested in the app).
- `rfb2` is not installed. The repo uses `@novnc/novnc` 1.6.0. `rfb2` 1.x was rewritten in October 2026, about seven weeks before research.
- The overlay window hides with the UI window, so toasts cannot show agent events with no window.
- `safeStorage` weakness on Windows and Linux. The macOS run-as-Node gap might open the Keychain item (not verified).
- Quick Unlock (Touch ID) is macOS only; it is a stub on Windows and Linux (verified, research/trusted-vault-key-storage). "One Windows Hello" in [t09] needs new work.
- No team admin trust policy field exists in the schema.
- `second-instance` in `electron/main.ts` recreates the window without updating the main window reference (looks like an existing bug; not tested).
- The lease focus signal in `electron/services/vault-session/host-electron.ts` uses `getFocusedWindow()`; with only a hidden window the app reads as unfocused (how long the lease holds was not read).
- Team vaults may already stay open in the main process after window close (not tested, research/trusted-vault-key-storage section 5).
- AR1, AR2 and AR3 apply.

**Spikes or checks owed.**

- `rfb2` with a test login against macOS Screen Sharing (Apple security types) and Windows and Linux VNC servers.
- Windows occlusion, screen lock and the WebView2 helper under a hidden owner.
- Linux X11 and Wayland capture and tray.
- Soaks of 30 minutes and 2 hours on a packaged, signed macOS build.
- Whether the macOS run-as-Node gap opens the Keychain item.
- Windows Hello and TPM prompt behaviour.
- Team vault behaviour on window close today.

**Still to design during build.**

- The team admin policy for agent trust: its schema field and screens, and how much detail the team audit log records for agent actions ([t09]).
- Windows and Linux specifics for the tray, start at login and key storage (map).
- Whether the window should show that trusted vaults stay open after window close and screen lock; today only the tray says "3 vaults open" ([t16]).

**Tests named up front.**

- Unit with a fake clock: start unlock; close to tray; each trust-ending trigger (sign-out, master password change, lost rights, 30 days unused, sleep gaps).
- Web host: the runtime throttling call is made after every load; every capture has a timeout.
- A separate Windows path, since the live harness runs only on macOS or Linux.
- Live suite (new): `trust` (start unlock, close to tray, each trust-ending trigger).
- Mutation scope, held to 80 percent: trusted vault unlock and every trust-ending trigger. Electron-only code (windows, capture) gets no real mutation signal; live suites cover it.

**Definition of done.** Listed tests red then green; spikes recorded per OS; `npx tsc --noEmit` and `npm run build` pass; 80 percent on trust parts; `trust` live suite passes; `docs/FEATURES.md` and the `rfb2` lines in `CLAUDE.md` correct.

---

## Step 5. Scheduled chats

**Goal.** Chats that run on a timer, unattended, and stop to ask when they need the user.

**Scope.** Builds Part 1 section 11 and the paid gate in section 18.

**Decisions implemented.** [Scheduled chats][t15] decisions 1 to 5; [Phasing][t18] decision 8; [Desktop layout][t16] (Scheduled group).

**Technical approach.** A scheduler in the main process with time triggers only. It depends on step 4: runs need the app alive in the tray and trusted vaults unlocked since app start.

**Known constraints.** A restart while the user is away blocks runs until someone unlocks at the host (AR3).

**Spikes or checks owed.** None found beyond step 4's long soaks.

**Still to design during build.**

- How the paid gate is enforced: client check, server check, or both ([t15]).

**Tests named up front.**

- Unit with a fake clock: the scheduler; catch-up runs exactly once, late; a run pauses on "needs you".
- Server (`appwrite/tests/unit`, `npm run test:server`): plan gate tests.
- Live suite (new): `scheduled` (catch-up runs once, pause on "needs you").
- Mutation scope: the always-ask rule for creating or changing a schedule, held to 80 percent. The scheduler itself is report-only.

**Definition of done.** Listed tests red then green; `npx tsc --noEmit` and `npm run build` pass; `scheduled` live suite passes; `docs/FEATURES.md` entry; then the full `npm run verify` and the real-provider suite for the desktop release candidate, and `docs/releases/vX.Y.Z.md`.

---

## Phone phase. Relay service, pairing, iOS Chats, push

**Goal.** A paired phone acts as a remote for one or more hosts, from anywhere.

**Scope.** Builds Part 1 sections 15, 16 and 17 (phone), and the pairing gate in section 18. Ships with a desktop update for the host side. iOS work is in the iOS repo (see [map](map.md), Repos).

**Decisions implemented.** [Phone to desktop relay][t05] (keys and push findings); [Relay speed spike][t24]; [Pairing and phone identity][t13] decisions 1 to 9; [iOS Chats area][t17] decisions 1 to 4; [Test strategy][t19] (iOS part); [Phasing][t18] decisions 8 and 9.

**Technical approach.**

- A small WebSocket relay service on the same server as the backend. It forwards opaque, end-to-end encrypted frames between a user's remote and host and cannot read them.
- Recommendation ([t05]): the relay validates the user's Appwrite session; Appwrite JWTs live 15 minutes, so it must re-authenticate.
- Recommendation ([t24]): keep rows plus Realtime only for low-rate durable messages (approval requests and replies, turn done, the offline queue). If rows ever carry chunks, batch every 1000 ms, send the first chunk at once, and keep at most one write in flight per stream.
- Pairing keys: new per-device keys and fresh per-link keys. The existing `user_public_keys` key must not be reused: it is one key per user copied to every device, backed up on the server behind a 42-bit passphrase (verified, research/phone-to-desktop-relay).
- Handshake with forward secrecy and replay protection by sequence counter ([t13] constraints). Recommendation: a reviewed Noise-style library on both sides, not hand-rolled; none was evaluated.
- Recommendation ([t05]): bind each remote approval to the approval id, a hash of the exact tool call and an expiry; the host re-checks all three.
- On the phone, X25519 keys go in the Keychain, this-device-only. The Secure Enclave holds only P-256 keys (verified).
- Push through Appwrite Messaging with the three fixed texts. On Appwrite 2.3.0 a push can only be a generic wake-up: no `mutable-content` (verified).
- Press and hold uses a notification extension that fetches the question from the host with the pairing keys.

**Known constraints.**

- The relay is one more server piece to run and watch (AR8).
- All relay numbers came from localhost. Real networks, a production-sized server and a lean relay RPC were not measured.
- Through the `api` function, one stream at 5 writes per second failed, and many streams failed at 25 calls per second in total. Direct row writes are capped at 120 per minute per user (verified, [t24]).
- A Realtime subscription is not live right away. Re-reads must run after it is live, not just after open (verified, [t24]).
- The production Appwrite version is not verified. `docs/LOCAL_APPWRITE.md` says the local stack matches production.
- The iOS app has no push, camera or QR code today, and its whole shell is gated behind an open vault.
- App Store rules on pointing Free users to purchases.
- AR9 applies.

**Spikes or checks owed.**

- The notification extension fetching from the host with the pairing keys: memory, time, key sharing.
- APNs sandbox pushes, and iOS Realtime through background and foreground.
- A Noise-style handshake library for Node and Swift.
- Relay load at about 50 streams on a server sized like production.
- The production Appwrite version.
- A Muter run on ConduitSync and the app target.

**Still to design during build.**

- How the relay is deployed and monitored, and whether pairing records and presence still use Appwrite tables ([t13]).
- How the paid gate for pairing is enforced: client check, server check, or both (map).
- A desktop or phone notification answered on the other device goes stale; it must update or vanish ([t16]).
- Clearing a phone notification the host already answered; until then it shows "Already answered" ([t17]).
- The notification extension's limits and how it gets the pairing keys ([t17]).
- SF Symbols for each icon, listed in [the iOS NOTES.md](prototypes/ios-chats/NOTES.md) ([t17]).
- Two accent colours between phone and desktop ([t17]).
- The crowded workspace tab strip ([t17]).
- Where "See plans" leads for Free users ([t17]).
- Full auto easy to miss on the phone's New chat ([t17]).
- "This asset in this chat" tight on iPad ([t17]).
- Screens not mocked: sidebar footer Chats icon, paused and archived chats, the sideways picture, swipe actions, changing mode or reach from the header chips ([t17]).

**Tests named up front.**

- Server (`appwrite/tests/unit`): pairing rows, relay messages, the pairing plan gate.
- Desktop unit: pairing, handshake and revocation.
- iOS: ConduitSync tests (`swift test`) with Chats logic in packages so Muter reaches it; views stay thin. The Face ID and passcode gate.
- Live suite (new): `pairing`.
- Mutation scope, held to 80 percent: pairing and its encryption (StrykerJS on the desktop side, Muter on iOS), the Face ID gate.

**Definition of done.** Listed tests red then green on both repos; relay load measured at the stated size; `pairing` live suite passes; 80 percent on pairing and the Face ID gate; release notes for the desktop host update and the iOS release.

---

## Testing rules

From [Test strategy][t19]. Sections it marked **Default** were chosen for the owner and can change.

- Test-first in every step with the `mattpocock-skills:tdd` skill. Each step lists its seams and behaviours before any code (the lists above). Write tests one at a time, red then green; never all tests first.
- Test through public seams. Mock only system edges: provider programs, clock, keychain, network. Use glossary words in test names. Take expected values from this spec.
- A bug fix starts with a failing test.
- Before the single-vault refactor (step 2), characterisation tests pin today's behaviour.
- Provider stand-ins for daily work: recorded Claude SDK messages and `canUseTool` calls; recorded Codex app-server JSON-RPC with `mcpServer/elicitation/request`; stamped with the program version; re-recorded on provider updates, and a changed shape fails loudly.
- Real providers before each release and when a provider updates: a few chats per provider, signed in once on the test Mac. Each run uses a little of the owner's plan (amount not verified).
- Live suites (`scripts/verify/`, see [README](../../../scripts/verify/README.md)): run only the suite for the area changed. The full `npm run verify` runs only when asked or for a release candidate. New suites: `chats`, `trust`, `approvals`, `external-agents`, `pairing`, `scheduled`.

Test layers:

| Layer | Runs | Holds |
|---|---|---|
| Vitest, root `vitest.config.ts` | every change | All new logic, engines on stand-ins. Main process in `electron/services/<area>/__tests__/` (node environment); UI in `src/`. |
| MCP, `mcp/vitest.config.ts` | every change | Vault parameter on tools, tool classes. |
| Server, `appwrite/tests/unit` | every change | Pairing rows, relay messages, plan gates. |
| Live suites, `scripts/verify/` | changed area; all for a release | End-to-end paths. |
| Real-provider suite (new) | before release and on provider updates | A few real chats per provider. |

Mutation testing:

- Desktop: StrykerJS with `@stryker-mutator/vitest-runner`. Verified: peer `vitest >=2.0.0` (repo has 4.1.10), v10.1.1 (2026-10-23), `thresholds.break` fails a run below the mark, `--incremental` re-tests changed code, no Browser Mode. Not verified: a run on this repo; mixed jsdom and node files.
- iOS: Muter. Verified: v17 (2026-11-25), active, SwiftPM and Swift Testing, macOS 13+. Not verified: a run on ConduitSync (tools 6.0, Swift 5 mode) or the app's Swift 5.10 target.
- Two configs: security parts break at 80 percent; everything else report-only.
- Security parts: the secret typing rule (first in line); trusted vault unlock and every trust-ending trigger; approval rules (classes, modes, always-ask); pairing and its encryption; the "Allow external agents" switch and the external agent approval mode; chat storage encryption and scrubbing; the Face ID gate.
- Each surviving mutant is killed by a new test or noted harmless with a reason.
- When: changed security modules before merge (incremental); full run nightly or before release.
- Install StrykerJS from a native arm64 shell, never from the agent shell.

Each step's report shows the tests written, the live suites run, the mutation score on security parts with each harmless survivor and why, and before a release, the real-provider result.

## Platform coverage

macOS, Windows and Linux ship together (map settled item 16).

Tested on macOS only (spike, 5-minute soak, unpackaged): hidden web sessions in a session host window, input with no focus, moving a view between windows ([t23]).

Untested on any OS:

- VNC login, frames and input through `rfb2`. Only the handshake was reached on macOS.
- Soaks past 5 minutes, a packaged signed app, screen lock, sleep and wake, real sites, cookies.

Untested on Windows:

- Hidden web sessions, the runtime throttling call, native occlusion and screen lock.
- The WebView2 helper under a hidden owner.
- Tray and start at login.
- Key storage: `safeStorage` is readable by any same-user process.
- Windows Hello (the biometric path is a stub today) and TPM prompts.
- The named pipe's real access rules.
- The live harness does not run on Windows; Windows needs its own test path.

Untested on Linux:

- Hidden web sessions on X11 and Wayland, never-mapped window capture.
- Tray support (some desktops show no tray, which would leave a tray-only app with no way back).
- Key storage depends on the secret store; `basic_text` is unprotected.
- The screen-lock event is macOS and Windows only, so Linux gets idle time only.

Build targets today: macOS arm64 and Windows x64 (research/claude-agent-sdk-fit, from `electron-builder.yml`).

## Provider integration

- Claude: the Claude Agent SDK driving the user's own installed, signed-in, unmodified Claude Code. Details in step 3.
- Codex: `codex app-server` JSON-RPC driving the user's own installed, signed-in Codex. Details in step 3.
- Nothing is bundled. If neither is found, Conduit shows how to install one.
- Version support: Conduit checks the installed version and states which versions it supports. The supported range is still to design (step 3).
- Conduit never shows a provider login and never reads, stores or forwards provider credentials or tokens.
- The user's own API key stays an option; how it is set up is still to design (step 3).
- Conditions from Anthropic's pages, recommendation (research/subscription-login-rules): no claude.ai login screen; never touch tokens; never pay for or pool usage; run the binary unmodified; no account pooling or switching; no "Claude Code" product label.
- Policy risk: AR7. [Ask Anthropic and OpenAI in writing][t22] is open and optional; it blocks nothing. A policy change or a breaking provider update could force design changes late.

## Security model summary

Product rules are in Part 1; this is how they map onto the system.

- **Trust.** A trusted vault's key and master password stay in main-process memory for the app run (`ConduitVault.encryptionKey`, `AppState._masterPasswordBuf`). Nothing new is written to disk. The existing optional auto-unlock stays the only path that seals a vault secret ([t06], [t09]).
- **Approvals.** Every agent and external agent tool call is classed and checked against the chat's mode, or the single external agent mode. No timeouts; first answer wins; prompts name the vault.
- **Tool classes** (final, [t11]; 75 tools registered in `mcp/src/index.ts`):
  - Look (30): `terminal_read_pane`, `rdp_screenshot`, `rdp_resize`, `rdp_get_dimensions`, `vnc_screenshot`, `vnc_get_dimensions`, `website_screenshot`, `website_read_content`, `website_get_dimensions`, `website_get_elements`, `website_list_tabs`, `website_close_tab`, `website_switch_tab`, `connection_list`, `connection_open_entry`, `connection_close`, `credential_list`, `credential_read`, `entry_info`, `document_read`, `entry_list`, `entry_search`, `kb_context`, `kb_search`, `kb_read`, `kb_write`, `kb_log`, `kb_verify`, `kb_archive`, `kb_dismiss_migration`.
  - Act (43): `terminal_execute`, `terminal_send_keys`, `local_shell_create`, `rdp_click`, `rdp_type`, `rdp_send_key`, `rdp_mouse_move`, `rdp_mouse_drag`, `rdp_mouse_scroll`, `vnc_click`, `vnc_type`, `vnc_send_key`, `vnc_mouse_move`, `vnc_mouse_drag`, `vnc_mouse_scroll`, `website_navigate`, `website_click`, `website_type`, `website_send_key`, `website_mouse_move`, `website_mouse_drag`, `website_mouse_scroll`, `website_click_element`, `website_fill_input`, `website_execute_js`, `website_create_tab`, `website_go_back`, `website_go_forward`, `website_reload`, `connection_open`, `credential_create`, `secret_create`, `secret_rotate`, `secret_commit`, `secret_discard`, `secret_capture`, `entry_update_notes`, `entry_edit_notes`, `document_create`, `document_update`, `ssh_key_generate`, `command_execute`, `kb_import_notes`.
  - Always-ask (2): `credential_delete`, `secret_reveal`.
  - Call-dependent: `connection_close` and `website_close_tab` are Look for the chat's own session or tab, Act otherwise. `credential_read` with `reveal: true` is always-ask. Any secret reference typed outside its own asset is always-ask. Creating or changing a scheduled chat is always-ask. A tool's class does not change with the vault it targets.
  - Mode table: Ask asks for Look and Act; Ask for changes asks for Act; Full auto asks for neither. Always-ask asks in every mode, Once or Deny only.
- **The secret rule.** Enforced in the main process where references are resolved (step 1). Scrubbing stays an accident guard only.
- **External agents.** One "Allow external agents" switch, off by default. Off: every request without a Conduit session token is refused before any tool runs. On: any program running as the user can connect (AR11); its calls go through the single external agent approval mode. No program is identified on any OS; agent names on the socket stay self-declared and the log says so. Terminal chats use the external agent approval mode; whether they need the switch on is an owner decision.
- **Chat storage limits.** Encrypted with a key in the OS store. On Windows any same-user process can read that key; on Linux it depends on the secret store. Saved screenshots can hold secrets that scrubbing misses. The remote sees screenshots as pictures it cannot save or share, and never a password.
- **Pairing crypto requirements.** Same account on both sides; QR with a short expiry plus a short code confirmed on both sides; fresh per-device and per-link keys, never the existing `user_public_keys` key; a handshake with forward secrecy; replay protection by sequence counter; the relay sees only ciphertext; push text carries nothing about the work.

## Migration

- **Removed CLI harnesses.** `grok`, `cursor`, `openclaw`, `gemini`, `copilot` and `opencode` leave `electron/services/ai/cli-harnesses.ts` in step 3. Users of those lose them in the desktop release.
- **Terminal fallback.** Today's terminal-pane chat becomes the fallback for Claude and Codex. It is not saved by Conduit and cannot be rewound.
- **Existing users' vault lock behaviour.** Vaults stay untrusted until the user grants trust, so they keep today's lock rules. Granting trust changes close-to-tray and screen lock for that vault (AR1, AR2). The startup hold after automatic unlock is removed for everyone with auto-unlock on (AR6).
- **External agents off after the update.** "Allow external agents" starts off for everyone, including current users. Claude Code, Codex or any other program that used Conduit's tools stops connecting until the user turns the switch on. The update shows a notice once saying external agents are now off and where to turn them on (Settings), and the release notes say the same. A refused program sees the same direction in its error message.
- **Docs that must be corrected:**
  - [`docs/KNOWLEDGE_BASE.md`](../../KNOWLEDGE_BASE.md) section 2.2 says agents "never receive the value". Replace with the promise in Part 1 section 6, plus the plain line that an agent controlling a server can read what is typed there (step 1).
  - [`docs/FEATURES.md`](../../FEATURES.md): the same promise (step 1); line 61 says VNC uses `rfb2` while the code uses noVNC (true again after step 4); line 445 claims Codex edit-and-retry through the removed `thread/rollback` (step 3); new entries for each step.
  - [`docs/AUTO_UNLOCK.md`](../../AUTO_UNLOCK.md) section 4.8 and the `mcp-after-auto-unlock` scenario describe the startup hold, which is removed (step 1). Its line that the reveal approval lives only in the MCP process is out of date; it is in the main process (verified, research/trusted-vault-key-storage).
  - [`docs/LOCAL_APPWRITE.md`](../../LOCAL_APPWRITE.md) says the local 2.3.0 stack matches production; the production version is not verified ([t05], [t24]). It has no recovery steps for the missing `runtimes` network and Mailpit container that [ticket 24][t24] hit.
  - [`CLAUDE.md`](../../../CLAUDE.md) lines 17 and 38 say VNC uses `rfb2`. The code uses noVNC until step 4 moves VNC to `rfb2`.

## Risk register

Accepted risks are in Part 1 section 19 and are not repeated here: AR1 to AR11 are owner decisions, accepted. The rows below are open.

| Risk | Status | Mitigation |
|---|---|---|
| Provider route breaks: policy change or a breaking update | Open (map "still foggy") | Version check and supported range; provider stand-ins fail loudly on shape change; real-provider suite on each provider update; terminal fallback; [t22] optional |
| Windows and Linux behaviour unknown for hidden sessions, VNC, tray, start at login, key storage | Open | Step 4 spikes per OS before design is fixed; separate Windows test path |
| Single-vault refactor, about 210 sites | Open | Characterisation tests first; done as its own step |
| Current users lose external agents until they turn the switch on | Open | Update notice and release notes; refusal message says where to turn it on |
| Conduit's session token could be read by another program running as the user | Open | Step 1 check of how the token is passed; within AR11 |
| Windows named pipe access rules not verified | Open | Limit the pipe to the current user in step 1; check on a real Windows machine |
| No main-side audit of socket calls today | Open | Desktop log in step 1 |
| Scrubbing is exact-match; saved screenshots can hold secrets | Open | Accident guard only; screenshots dropped after 30 days; how to tell the user is step 3 design |
| Stray `ANTHROPIC_API_KEY` beats the subscription | Open | Build the child environment by hand; show the active method |
| Pending approvals die with the provider process | Open | Asked again after restart ([t12]) |
| Five parallel chats' memory and CPU unknown | Open | Step 3 spike |
| Codex parallel turns on one app-server not verified | Open | Step 3 spike |
| `rfb2` is new (rewritten October 2026) | Open | Parity spike on three real servers before switching |
| WebView2 helper cannot be adopted from a hidden owner | Open | Recommendation: Chromium engine for windowless agent web sessions on Windows |
| `safeStorage` weak on Windows and Linux; macOS run-as-Node Keychain gap | Open | Nothing new on disk for trust; step 4 check of the Keychain gap |
| Electron 46 removes the sync `safeStorage` API | Open | Use the async API for new code; migrate existing callers |
| Team vaults may already stay open after window close | Open | Step 4 check |
| Team vault last-write-wins with agents writing | Left as is ([t10]) | Listed so it is watched |
| Relay numbers are localhost only; production Appwrite version unknown | Open | Phone phase load test at production size; check the version |
| Realtime subscription not live at once | Open | Re-read after the subscription is live |
| App Store rules for Free users and plans | Open | "See plans" destination is phone phase design |
| Plan credits for SDK-launched Claude Code not verified | Open | Step 3 check |
| Where step 1's quiet fix lives before release | Open (found writing this spec) | Owner decision needed before step 1 code is pushed anywhere |

## How to start

The build is broken into tickets in [build/README.md](build/README.md). Start from its frontier list.

1. Run real build work through the repo's `/development` workflow. It handles research, planning, tests, review and commits.
2. Read step 1 above, then [ticket 20][t20], [ticket 14][t14] and [ticket 11][t11].
3. Ask the owner where step 1's code lives until release (risk register, last row). Keep the work off any public branch until then.
4. Read every typing handler in `electron/ipc-server/server.ts` that takes a secret reference, and record which ones check the destination.
5. List step 1's seams and behaviours to test, from "Tests named up front", before writing code. Then go red then green with `mattpocock-skills:tdd`, starting with the secret typing rule.
6. Install StrykerJS from a native arm64 shell, set the 80 percent break config for the security parts, and run it on the secret typing rule first.
7. Build the "Allow external agents" switch (off by default, with the update notice) once the approval queue and the external-agents live suite exist. No program identification work is needed.

[t01]: issues/01-subscription-login-rules.md
[t02]: issues/02-claude-agent-sdk-fit.md
[t03]: issues/03-codex-integration-path.md
[t04]: issues/04-sessions-without-a-window.md
[t05]: issues/05-phone-to-desktop-relay.md
[t06]: issues/06-trusted-vault-key-storage.md
[t07]: issues/07-chat-app-patterns.md
[t08]: issues/08-domain-language.md
[t09]: issues/09-trusted-vault-lifecycle.md
[t10]: issues/10-multi-vault-model.md
[t11]: issues/11-approval-rules.md
[t12]: issues/12-chat-data-and-session-ownership.md
[t13]: issues/13-pairing-and-phone-identity.md
[t14]: issues/14-outside-agents-under-the-new-trust-model.md
[t15]: issues/15-scheduled-chats.md
[t16]: issues/16-desktop-chat-first-layout.md
[t17]: issues/17-ios-chats-area.md
[t18]: issues/18-phasing-and-migration.md
[t19]: issues/19-test-strategy.md
[t20]: issues/20-secret-references-bypass-reveal-approval.md
[t21]: issues/21-codex-sign-in-route.md
[t22]: issues/22-ask-anthropic-and-openai-in-writing.md
[t23]: issues/23-windowless-session-spikes.md
[t24]: issues/24-relay-speed-spike.md
