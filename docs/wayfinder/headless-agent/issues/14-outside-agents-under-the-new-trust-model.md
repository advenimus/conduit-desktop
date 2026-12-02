# External agents under the new trust model

Type: grilling
Status: resolved
Blocked by: 09, 11

## Question

External agents (Claude Code or Codex run outside Conduit) keep working through Conduit's MCP tools. Under the new trust model:

- Do external agents get trusted-vault unlock with no prompt, or do they still need the vault opened by the user?
- Do approval modes apply to them, and if so which mode, set where?
- How are they identified, given that agent identity on the local socket is self-declared today? Is a stronger identity needed (per-agent token, pairing, OS process checks), and what does it cost existing users?
- How do their actions show up for the user and in the team audit log, compared with in-app chats?
- Apply the rule from Secret references bypass reveal approval to external agents: decide how the always-ask rule for off-asset secrets reaches them.
- Inherited from Multi-vault model: external agents also need a vault parameter or a vault-qualified entry id on every MCP tool call (see `issues/10-multi-vault-model.md`, Carried to other tickets).
- Inherited from Trusted vault lifecycle: the startup auto-unlock feature and the MCP hold that follows it need a rule for trusted vaults and external agents (see `issues/09-trusted-vault-lifecycle.md`, Carried to other tickets).
- Inherited from Chat data and session ownership: decide how terminal fallback chats are stored and whether they can be rewound. They are treated as external agents under the Approval rules decision (see `issues/12-chat-data-and-session-ownership.md`, Answer).

## Answer

Decided with the user on 2026-12-02.

1. Letting in (replaced on 2026-12-02, see the addendum below): the user approves each program once. The first time a program connects (for example Claude Code in a terminal), Conduit shows its name and location and asks the user to allow it. Allowed programs are listed in settings and can be removed. Unknown programs get nothing.
2. Vault access: an allowed external agent can use any open vault (trusted, or unlocked by the user) under the approval rules, the same as a chat agent. A locked vault stays closed to it.
3. Approval mode: one mode for all external agents, a single setting. The user chose this over the recommended per-program mode. The starting value of that setting is not decided (see "Open details").
4. Startup hold: removed. Today, after an automatic unlock at startup, agents are held back until the user touches the app. The user chose to remove this, so external agents can work as soon as the vault opens with nobody there. The recommendation was to keep it. See "Accepted risks".
5. From earlier tickets, applied here as decided there:
   - Terminal fallback chats are treated as external agents (Approval rules).
   - The secret rule applies to external agents the same way: a secret is typed with no prompt only into its own asset, and anywhere else is an always-ask action (Secret references bypass reveal approval).
   - Approval pop-ups come from Conduit and also go to paired remotes (Approval rules).

### Accepted risks

Stated plainly. The user accepted each one.

- Item 4: after an automatic startup unlock, an allowed program can use that vault before the user is present. (Since the 2026-12-02 addendum: any external agent, while the switch is on.)

### Known constraints

From the code survey.

- Agent identity on the local socket is self-declared today (uuid, pid, client name) with no authentication. So "approve each program once" needs a real way to identify the connecting program. (History: no longer needed after the addendum below.)
- The socket is mode 0600, so only the same user can connect.
- The main process keeps no audit log of tool calls. Only the MCP process writes one, and direct socket clients bypass it.
- MCP tools take no vault parameter today (see `issues/10-multi-vault-model.md`).

### Open details

Not decided here.

- How a program is identified reliably on macOS, Windows and Linux, and what happens when it updates or moves (Phasing and migration, 18; Test strategy, 19). Closed by the addendum below: no program is identified.
- The starting value of the single external agent mode (Phasing and migration, 18).
- How terminal fallback chats are stored and whether they can be rewound. Carried from Chat data and session ownership (12), still open (Phasing and migration, 18).
- A desktop-side audit log of agent and external agent actions. Already listed in the map under "Not yet specified".

### Addendum 2026-12-02: generic switch replaces per-program approval

Decided by the user on 2026-12-02, after the decisions above. In the user's words: "If it's easier instead of external programs being identified to give that approval, just have a generic switch allowing it or not." Asked whether the switch starts on or off: "Off until you turn it on."

The decision now:

- One setting, "Allow external agents", off by default.
- While it is off, nothing outside Conduit can connect to Conduit's tools.
- While it is on, any program running as the user on that computer can connect, as today.
- There is no per-program approval, no list of allowed programs, and no program identification on any OS.
- Current users who rely on external agents turn it on once after the update. The update tells them.

What it replaces:

- Decision 1 above (the user approves each program once; allowed programs listed in settings; unknown programs get nothing). The text of decision 1 is kept above as history.
- The open detail "How a program is identified reliably on macOS, Windows and Linux, and what happens when it updates or moves". It is no longer needed and is closed.
- In decision 2 and accepted risk "Item 4", "an allowed external agent" and "an allowed program" now mean any external agent while the switch is on.

What stays: decisions 2 to 5. An external agent can use any open vault under the approval rules. One approval mode covers all external agents, starting at Ask for changes (set in Phasing and migration, 18). The startup hold is removed. Terminal fallback chats are treated as external agents. The secret rule applies. Always-ask actions always ask. The desktop action log records external agent calls.

Not decided by the user: whether terminal fallback chats need the switch on. It is left as an owner decision in the build plan.

New accepted risk:

- While the switch is on, any program running as the user can connect and act under the external agent approval mode. Conduit cannot tell programs apart. The action log can only record what each program says about itself.
