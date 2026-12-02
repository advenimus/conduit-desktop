# Domain language

Type: grilling
Status: resolved
Blocked by: none

## Question

What are the canonical terms for this rework, and how do they relate? Fix one meaning each for: chat, agent, asset versus entry versus connection, session, trusted vault, paired device, approval mode, scheduled chat.

For each term: a one-line definition, what it is not, which other terms it owns or points to (for example: does a chat own its sessions; is an agent one per chat; is a scheduled chat a kind of chat or a template that starts chats), and the words to avoid. Check the terms against today's code and UI (both repos) and note any clash.

Start `GLOSSARY.md` with the result. Desktop repo first; decide whether the iOS repo gets its own copy or points to this one.

## Answer

Decided with the user on 2026-12-02. Full definitions and words to avoid are in `docs/GLOSSARY.md` (desktop repo, not the root).

- Entry: any item in a vault. Asset: an entry you can connect to. A credential alone is not an asset.
- Session: a live connection to an asset, never a conversation. Chat: one conversation with an agent.
- Agent: the AI inside one chat. External agent: a tool outside Conduit that uses Conduit's tools.
- Provider: Claude or Codex (not "engine").
- Trusted vault: a vault agents open without asking, set per vault.
- Host: the desktop that runs chats. Remote: a phone paired to a host. Pairing links them; one remote can pair with several hosts.
- Approval mode (per chat): Ask, Ask for changes, Full auto. Always-ask action: needs the user's OK in every mode.
- Scheduled chat: a saved setup that runs on a timer. Run: one firing; each run appears as a normal chat.
- Session card, take over, hand back, manual session: how the user sees and drives a session from a chat.
- Rewind: back to an earlier point in a chat. It does not undo actions on assets or in vaults.
