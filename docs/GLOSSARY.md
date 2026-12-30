# Conduit

Conduit is a remote connection manager where the user and AI agents work on the same vaults and live connections. This glossary fixes one meaning for each term, so product copy, tickets and the spec all use the same words.

## Language

### Vault contents

**Entry**:
Any item in a vault: a server, desktop, website, credential, document or command.
_Avoid_: Asset, when the item is a credential, document or command

**Asset**:
An entry you can connect to (SSH, RDP, VNC or web). Every asset is an entry; a credential alone is not an asset.
_Avoid_: Entry, when you mean only the connectable kind; connection

**Trusted vault**:
A vault that agents may open without asking. The user sets trust per vault.
_Avoid_: Unlocked vault, approved vault

### Conversations and connections

**Chat**:
One conversation with an agent.
_Avoid_: Session, thread

**Agent**:
The AI working inside one Conduit chat.
_Avoid_: Bot, assistant

**External agent**:
A tool outside Conduit (for example Claude Code or Codex in a terminal) that connects to Conduit's tools.
_Avoid_: Outside agent

**Provider**:
Who powers an agent: Claude or Codex. A chat keeps its provider for life; its model can change within it.
_Avoid_: Engine

**Session**:
A live connection to an asset. Never used for a conversation with an agent.
_Avoid_: Chat, conversation, connection

### Messages in a chat

**Step**:
One batch of tool calls inside an agent's reply. After it the agent looks at what came back, and at any waiting message, before it goes on.
_Avoid_: Turn, action, iteration

**Waiting message**:
A message the user sent while a reply was running, which the agent has not read yet.
_Avoid_: Queued message, pending message, draft

**Held**:
Said of waiting messages that go nowhere until the user says so. The product shows it as "on hold".
_Avoid_: Paused (that is a chat), blocked, stuck

**Send now**:
Stop the reply that is running and send this one message next, by itself.
_Avoid_: Interrupt, force send, skip the queue

### Working with sessions

**Session card**:
The small live view of a session inside a chat.
_Avoid_: Session preview, session widget

**Take over**:
The user drives the session by hand and the agent pauses on it.
_Avoid_: Interrupt, hijack

**Hand back**:
The user gives the session to the agent again.
_Avoid_: Release, resume

**Manual session**:
A session opened by the user with no chat.
_Avoid_: Plain session, user session

### Approvals

**Approval mode**:
One of three settings, chosen per chat. Ask: every action needs the user's OK. Ask for changes: looking is free, changing needs the user's OK. Full auto: the agent acts freely except always-ask actions. Full auto starts locked.
_Avoid_: Permission mode, autonomy level

**Full auto lock**:
The setting that decides whether any chat, scheduled chat or external agent may use Full auto. Only the user can open it, in the desktop's Settings ("Allow Full auto"). While it is locked, whatever is set to Full auto runs as Ask for changes.
_Avoid_: Bypass switch, unlock mode

**Always-ask action**:
An action that needs the user's OK in every approval mode, for example deleting an entry, revealing a password or running a risky command.
_Avoid_: Protected action, dangerous action

**Risky command**:
A command, or text typed into a session, that Conduit reads as one that could do lasting harm (deletes files, wipes a disk, restarts a machine, cuts off access and the like), or whose text does not say what it runs. It is an always-ask action, and its question names the kind of risk.
_Avoid_: Dangerous command, blocked command

**Tool class**:
What an approval mode looks at for each agent tool call: Look (reads, screenshots, opening a session to an asset), Act (types, clicks, runs or changes something) or Always-ask. Some calls change class with their details, for example a credential read that reveals the value, or a risky command, is always-ask.
_Avoid_: Tool category, risk level

### Phone and desktop

**Host**:
The desktop that runs chats.
_Avoid_: Paired desktop, server

**Remote**:
A phone paired to a host.
_Avoid_: Paired device, companion

**Pairing**:
The act of linking a remote to a host. One remote can pair with several hosts.
_Avoid_: Linking, registering

### Scheduled work

**Scheduled chat**:
A saved setup (instructions, timing, vaults) that runs by itself on a timer.
_Avoid_: Automation, job

**Run**:
One firing of a scheduled chat. Each run shows up as a normal chat.
_Avoid_: Execution

### Memory

**Memory**:
A short, one-line note about the user and how they work, kept in a vault and given to every chat when it starts. Facts about one machine belong in that machine's knowledge base instead.
_Avoid_: Note, learning, knowledge

**Memory home**:
The personal vault that holds the user's "about you" memories. The user picks it; memories about one vault stay in that vault.
_Avoid_: Home vault, primary vault, default vault

**Team memory**:
A memory in a team vault. It belongs to the team: everyone who can open the vault gets it, and only the vault's editors and admins, and their agents, add or change it.
_Avoid_: Shared memory

### History

**Rewind**:
Going back to an earlier point in a chat. It does not undo actions already taken on assets or in vaults.
_Avoid_: Undo, restore, roll back
