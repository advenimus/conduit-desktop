# Scheduled chats

Type: grilling
Status: resolved
Blocked by: 11, 09

## Question

Scheduled chats are in scope and paid (Pro/Team). How do they work?

- Triggers: time-based only, or also events (app start, an asset going offline)? How the user sets them up.
- What an unattended run may do: which vaults (trusted only?), which approval mode, which tools.
- Approvals when nobody is there: wait, skip, fail the run, or push to the phone; how long a run may wait.
- Results and notifications: where the outcome shows, what is sent to the phone, what goes in the team audit log.
- What happens if the desktop is asleep, off, or the vault is not trusted at the scheduled time.
- Paid gating: what a free user sees and what happens to their schedules on downgrade.
- Inherited from Trusted vault lifecycle: decide what a scheduled chat does when its trusted vault is not yet unlocked after a restart (see `issues/09-trusted-vault-lifecycle.md`, Carried to other tickets).
- Inherited from Approval rules: approvals never time out and a chat waits as long as needed, so decide what an unattended run does while it waits for an approval (see `issues/11-approval-rules.md`, Answer).

## Answer

Decided with the user on 2026-12-02.

1. Unattended approvals: each scheduled chat has its own approval mode, set when it is created. When a run needs the user's OK, it pauses, marks itself "needs you", and notifies the desktop and paired remotes. It waits for the user. Always-ask actions always wait. Nothing is ever approved or denied by timing out (ticket 11).
2. Triggers: time only for now. Every day, week or month at a set time, or every so many hours. Event triggers (for example an asset going offline) are out of scope for this plan.
3. Missed runs: if the host was asleep or off, or its trusted vault was not yet unlocked since app start, the run starts once as soon as the host is awake and the vault is open, with a note that it ran late. Missed runs do not pile up. Only one catch-up run happens. The user is told a run is waiting on an unlock.
4. Who schedules: the user creates scheduled chats in the app. An agent in a chat can propose one, but creating or changing a schedule is an always-ask action. The always-ask set from ticket 11 now gains "create or change a scheduled chat".
5. Earlier premises that still hold: scheduled chats are a paid feature (Pro and Team). Each run shows up as a normal chat (see docs/GLOSSARY.md).

### Known facts

- Research found that in Claude desktop and Codex, scheduled runs open as normal chats. In Codex, unattended runs fail instead of prompting. Conduit chose pause and notify instead.
- One unlock per app start (ticket 09) means a restart while the user is away blocks runs until someone unlocks at the host.

### Carried to other tickets

Open details, not decided here.

- Phasing and migration (18): any cap on the number of scheduled chats or runs per plan, and how the paid gate is enforced.
- Desktop chat-first layout (16): how scheduled chats and their runs appear in the chat list and tray.
- Pairing and phone identity (13): whether a remote can create or edit scheduled chats.
- Test strategy (19): tests for the scheduler, catch-up and pause behavior.
