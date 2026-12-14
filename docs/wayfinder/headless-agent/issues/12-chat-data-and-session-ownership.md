# Chat data and session ownership

Type: grilling
Status: resolved
Blocked by: 02, 03, 08

## Question

Chat history lives on the desktop only, and each session belongs to the chat that opened it.

- What a stored chat contains: messages, tool calls and results, screenshots, approvals, the provider's own session id, settings like approval mode and vaults in use.
- Where and how it is kept: file or database, encrypted or not and with which key, and how long (forever, a limit, user delete).
- How secrets are kept out of transcripts: revealed passwords, typed credentials, screenshots of password fields, tool results that echo secrets.
- Session lifecycle: what happens to a chat's sessions when the chat ends, is closed, is deleted, or the app restarts; keep, close, or hand over to the user.
- Claim conflicts: two parallel chats wanting the same asset or session, and the user taking over a session an agent is using.
- Terminal-fallback chats: whether they get stored transcripts and rewind, and if not, how that is shown to the user.
- Rewind (the user called this very important): what point a chat can be rewound to, what happens to sessions the chat opened and to vault changes made after that point, whether rewind forks a new chat or rewrites the old one, and how it is explained to the user so they do not think server actions were undone.

Use the findings of Claude Agent SDK fit and Codex integration path for what each provider stores itself.
- Inherited from Multi-vault model: sessions must record their vault and entry, so a per-vault lock can find and close its own sessions and pause the right chats (see `issues/10-multi-vault-model.md`, Carried to other tickets).
- Inherited from Approval rules: how a pending approval survives an app quit or a provider process crash. Claude `canUseTool` and Codex elicitation requests both die with their process, and the user decided approvals never time out (see `issues/11-approval-rules.md`, Answer).

## Answer

Decided with the user on 2026-12-02.

1. Storage: chats are saved encrypted on disk on the host. The key sits in the computer's secure store, so chats open with the app and need no extra password. Secrets are scrubbed before saving. Screenshots are saved too.
2. Retention: chats stay until the user deletes or archives them. A setting can auto-delete chats older than a time the user picks. Screenshots older than 30 days are dropped to save space.
3. Rewind: in place, keeping the old part. The chat goes back to the chosen message with the user's old text in the box to edit and resend. The part rewound past is kept as a hidden branch the user can reopen. Before rewinding, the app lists what the agent did after that point that cannot be undone (commands run, entries changed). Sessions stay open. Rewind never undoes actions on assets or in vaults.
4. Session end: when a chat is archived or deleted, or after sitting idle for a while once the agent is done, the sessions its agent opened close. A session the user took over becomes a manual session and stays open.
5. Two chats, one asset: each chat opens its own session. A session belongs to one chat at a time. If an asset allows only one connection, the second chat waits and tells the user.
6. Reach: by default a chat can use every vault that is open (trusted, or unlocked by the user). The user can limit a chat to chosen vaults when starting it or later. The chat header shows which vaults it can reach.
7. Provider: fixed per chat (Claude or Codex), chosen at the start. The model can change within that provider. To switch provider the user starts a new chat. (Carrying over a summary was removed by the owner on 2026-12-14.)
8. After a quit or crash: every chat is saved as it goes. After restart, chats that were running show as paused with a note. Their sessions are gone and the agent is told so. A pending approval is asked again. The user presses continue to resume. Nothing restarts by itself.
9. Earlier premises that still hold: chat history lives on the host only and the remote views it live; chats run in parallel.

### Known constraints

- Both providers rewind by forking at an earlier message (Claude SDK `forkSession`; Codex `thread/fork` or `thread/revert`). The Claude SDK's app-owned `sessionStore` cannot be combined with its file rewind, so research recommends keeping the provider's own transcripts plus Conduit's own chat record. Conduit's record is what the UI and the remote read.
- Codex pending approvals die if its child process dies. Claude `canUseTool` waits only while the app is open. This is why approvals are asked again after a restart.
- Sessions record no vault or entry today (see ticket 10). They will need vault, entry and owning chat.
- `safeStorage` is readable by any same-user process on Windows, and on Linux it depends on the secret store. So "encrypted with a key in the system store" protects against other users and disk theft. It does not protect against malware running as the user.
- Exact-match scrubbing is an accident guard only (see ticket 20). It does not cover screenshots, usernames or one-time codes. So saved screenshots can contain secrets shown on screen. This is carried to Test strategy and Phasing.

### Carried to other tickets

Not decided here.

- External agents under the new trust model (14): how terminal fallback chats are stored and whether they can be rewound. They are treated as external agents under the Approval rules decision.
- Pairing and phone identity (13): what a remote may see of a chat, including screenshots.
- Desktop chat-first layout (16): how long "idle for a while" is, the chat list grouping, pinning and archive design, and how the hidden rewind branch is shown.
- Test strategy (19): tests for storage, scrubbing, rewind, session ownership and restart recovery, including that saved screenshots can hold secrets.
- Phasing and migration (18): build order for chat storage, rewind and session ownership, including the screenshot secrets limit.
