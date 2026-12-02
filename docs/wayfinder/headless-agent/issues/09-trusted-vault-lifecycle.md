# Trusted vault lifecycle

Type: grilling
Status: resolved
Blocked by: 06, 08, 20

## Question

How does a vault become trusted, how does it stop being trusted, and what happens to trusted vaults in each of these events?

- Granting and revoking trust: where the user does it, what they are told, whether it needs a fresh unlock or Touch ID / Windows Hello, and whether trust is per device.
- Close-to-tray (today this locks the vault and kills all sessions and agent terminals).
- Screen lock, sleep, and idle lock.
- Sign-out and app quit.
- Another device taking the vault over (device leases in `personal_vault_sessions`).
- After startup auto-unlock, given today's MCP hold that blocks agents until real user input.
- A chat driven from the phone (Face ID on the phone first) versus one driven on the Mac.

For each event, say what agents can still do, what running chats and sessions do, and what the user sees. Use the findings of Trusted vault key storage for what is safe on each platform.

## Answer

Decided with the user on 2026-12-02.

1. One unlock per app start. After the app starts, a person unlocks each trusted vault once (Touch ID or password). After that, agents use it with no prompts until the app quits. Nothing extra is saved to disk for trust. This replaces the earlier "no prompt at all" premise (settled item 4 in the map, now reconciled here). Known downside the user accepted: after a restart while the user is away, remote chats cannot use the vault until someone unlocks it at the host.
2. Start unlock for several vaults: one prompt at start lists the trusted vaults. One Touch ID (or Windows Hello) opens every one that has biometric unlock set up. The rest ask for their password. Remotes see "host needs unlock" until it is done.
3. Granting trust: the user re-enters the vault's master password and sees a plain warning of what agents can then do. The vault shows a trust badge everywhere. Trust can be turned off with one click, no password.
4. Window closed to tray, or screen locked: everything stays open. Agents and chats keep working, and the window reopens with no unlock. The user chose this over the recommended "window re-locks for people".
5. Walk-up guard: none. After a screen lock or window close, showing or copying a password in the window does not ask for Touch ID. The user chose "fully open" over the recommended guard.
6. Trust turns off by itself, and must be granted again, on:
   - signing out of Conduit on that computer (all vaults there)
   - a master password change (that vault, every computer)
   - losing rights to the vault: a team admin turns off agent trust, removal from the team, or the vault belongs to another account
   - 30 days with no agent using the vault
7. Vaults that are not trusted keep today's lock rules: lock on close to tray, and on idle or screen lock if enabled. Agents cannot open them. They ask the user to unlock.
8. Earlier premises that still hold: a chat driven from a remote needs Face ID on the remote first. Revealing a secret to an agent is an always-ask action. Team vaults can be trusted only if a team admin allows it.

### Accepted risks

Stated plainly. The user accepted each one.

- Item 4: with the window closed or the screen locked, the vault stays open and agents keep working. The window reopens with no unlock.
- Item 5: anyone at the unlocked computer can read every password in a trusted vault. Showing or copying a password asks for nothing.
- Away after a restart: until someone unlocks at the host, remote chats cannot use the trusted vault, and the remote shows "host needs unlock".

### Carried to other tickets

Open details, not decided here.

- External agents under the new trust model (14): the startup auto-unlock feature and the MCP hold that follows it need a rule for trusted vaults and external agents.
- Scheduled chats (15): what a scheduled chat does when its trusted vault is not yet unlocked after a restart.
- Pairing and phone identity (13) and iOS Chats area (17): the "host needs unlock" state shown on the remote.
- Desktop chat-first layout (16): the trust badge and the start-unlock prompt.
- Phasing and migration (18) and Test strategy (19): the lock-rule changes (close-to-tray, idle lock, screen lock exceptions for trusted vaults) as an early build slice, plus a test for every trust-ending trigger.
- Team admin policy for agent trust has no schema field today (Phasing and migration, 18, for backend needs; map "Not yet specified" already lists the policy screens).
