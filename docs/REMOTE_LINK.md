# The chat link between a phone and its host

Once a phone is paired (`docs/PAIRING.md`), it reaches the host's chats over the same link: it lists
and reads them, sends messages, starts new chats, picks and changes a chat's model, effort, approval
mode and vault reach, continues, names, pins, archives and searches chats, answers the questions agents
ask and the chat's memory notes, rewinds a chat and switches back,
sees a chat's pictures and its sessions' pictures, sees its scheduled chats, pauses or resumes one and
runs one now, and hears what changes. This page is the contract
for the phone side. The host side lives in `electron/services/remote/` (the session, the messages,
the requests) and `electron/ipc/remote-chats.ts` and `remote-links.ts` (the chats they reach and the
app's links).

A remote acts with the user's authority, so the host never gives it a way around the rules the user
meets at the desktop. Every request goes through the same code as the desktop's own screens: New chat
checks the provider, approval mode and vault reach the same way, a message reaches the chat as one
typed in the window, and what the agent then does is asked about, refused or allowed by the chat's
approval mode, the always-ask actions, the secret rule and the chat's vault reach exactly as for a
chat started at the desktop. An answer to a question goes through the same answer path as the
desktop's Allow once, This asset in this chat and Deny, and the first answer wins from any screen or device.
The phone sees only the signed-in account's chats. Each request is
written to the host's action log under the phone's name (Settings, Agent activity shows it as
"<phone> (paired phone)").

## When the host serves a link

- The host keeps one relay link per phone paired to the account signed in there, as `role=host`.
  Signed out, or signed in to another account, it keeps none. Pairing another phone opens its link at
  once.
- The link keys come from the sealed link store; where the key store cannot keep secrets nothing is
  kept, so there is nothing to serve.
- The relay checks the plan on every connection. With a plan that does not include pairing the link
  waits (`403`, `4403`) and nothing is served.
- The host checks the plan too, before it serves any request: it asks the server
  (`pairing_allowed`) at most once a minute, and again at once when the relay refuses the plan or
  the account changes. Offline, the plan it last read decides (the profile, else the cached tier copy
  up to 7 days old). With no plan that includes pairing, every request is answered `plan_needed`, and
  the watches of open sessions (chats and session pictures) end. Pairings are kept, and are served again as soon as the plan is
  renewed; nothing is paired again.
- The host learns of a removal from the server, never only from the relay: every relay token it mints
  (to join, and to refresh at least every three minutes while the link is open, on its own clock)
  says whether the link is live. A token that no longer lists the link, or a `P0002` ("no such
  pairing") answer, stops it at once, as `4404` would: the host closes it, asks the server for the
  pairing's status, and drops the link with its keys when the server says it is `removed`
  (`docs/PAIRING.md`, "Removing a phone"). So a removed phone loses the host within about three
  minutes even through a relay that keeps forwarding.
- When the server gives no answer about the link (unreachable, another error), the host keeps an
  open link and asks again from 10 s later, but serves it for at most 5 minutes after the last token
  that listed it as live; then it closes the link and joins again only with a live token
  (`docs/RELAY.md`, "No answer"). The phone keeps the same rule for its side.
- When the relay says the link was removed (`404`, `4404`) or another connection of this host took it
  (`4409`), the host stops that link until the app starts again.
- When the relay drops, the host joins again by itself (`docs/RELAY.md`, reconnect rules).

## Sessions

- The phone starts a session with handshake message 1 of the link (`docs/PAIRING.md`, Later
  sessions) when it joins the relay and whenever the relay says the host came up
  (`{"type":"peer","state":"up"}`). A frame sent while the host is not there is dropped by the relay.
- The host answers only the phone key paired to the link, with the link secret. Anything else gets no
  answer at all.
- A session ends when the relay link drops on either side, when the phone leaves (`peer` `down`), when
  a frame does not open in its place (sent again, out of order, from an earlier session, changed),
  when a message breaks the rules below, or when a new handshake from the paired phone replaces it.
  The phone then starts a new one. A handshake that does not check out leaves an open session as it
  is.
- The host's answer to the hello (handshake message 2) carries the UTF-8 JSON payload
  `{"run":"<1 to 64 of A-Z a-z 0-9 - _>"}`: the run id, which names the host's memory of the requests
  it acted on for this link (below). It stays the same for every session while that memory lasts and
  is new whenever the memory starts empty: when the app starts, and when the link is opened again
  (after a sign-out, say). An older host sends an empty payload; a payload with no usable `run` names
  no run (vectors: `electron/services/remote/__vectors__/remote-session-open.json`). An older phone
  ignores the payload.
- Nothing carries over from one session to the next except what the host remembers of requests by
  their id (below) and the offers to answer questions it made on this link, until they expire. Watches
  end with their session.

## Messages

Every transport frame carries one UTF-8 JSON object. A message longer than one frame (65,519 bytes)
goes as parts, in order, with nothing else between them:

```json
{"v":1,"t":"part","of":<number of this split message>,"i":<0-based part>,"n":<parts>,"data":"<base64 of up to 48,000 bytes>"}
```

The receiver joins the parts and reads the whole as one message. A part out of order, a part with no
first part, a whole message between parts, a changed part count, or a message larger than the
receiver takes ends the session. The host takes messages of up to 1 MiB from a phone; a phone should
take at least 16 MiB from the host. The phone lets a message in parts larger than it takes go part
by part instead, and the session goes on: an answer fails its own
request with "The host's answer is too large to show here.", and the request is not sent again.

### Requests (phone to host)

```json
{"v":1,"id":"<1 to 64 of A-Z a-z 0-9 . _ : ->","t":"<request>","args":{...}}
```

- `v` is the protocol version, `1`. Another version is answered `unsupported_version`.
- `id` is the phone's own, unique on the link. A request with no usable id gets no answer.
- `args` is an object; a request that takes none may leave it out.

### Answers (host to phone)

```json
{"v":1,"re":"<id>","ok":true,"result":{...}}
{"v":1,"re":"<id>","ok":false,"error":{"code":"<code>","message":"<plain words for the user>"}}
```

Every answer starts with `v`, then `re`, in that order, so a phone that cannot take a whole answer can
still read from its first bytes which request it answers (Messages, above).

| Code | Meaning |
|---|---|
| `bad_request` | The arguments are not well formed |
| `unknown_request` | The host does not take that request |
| `unsupported_version` | Another protocol version |
| `not_found` | No such chat, or not one of this account's |
| `refused` | The host refuses it now (signed out there, too many watches), or it is done only at the host (creating or changing a scheduled chat) |
| `failed` | The chat refused or could not do it; `message` says why, as the desktop would. It may carry what the provider said after the marker `"\n\nDetails: "` (a blank line, `Details:`, a space): show the words before it as the failure line, and what follows behind a Details fold, as the desktop's message box does. Vectors: `electron/services/remote/__vectors__/remote-words.json` `details` |
| `already_answered` | The question is no longer waiting: answered at the host or on another device, or its agent stopped waiting. Show "Already answered" |
| `expired` | The offer to answer is past its time, or the host does not know it (it restarted). Fetch the question again with `question.get` |
| `not_verified` | An always-ask question was allowed without a good signature by the phone's approval key over that offer, or by a phone paired without one (below) |
| `needs_unlock` | `chat.start` while the host needs an unlock (Host states, below) |
| `plan_needed` | The account's plan does not include pairing now: show the plan sheet (Host states, below) |

Answers can come in a different order from the requests.

### Sent again after a drop

Every request is one of three kinds when it comes again under its id (vectors:
`electron/services/remote/__vectors__/remote-requests.json`; host `REQUEST_KINDS`, phone `LinkRequest`):

- **Acts:** `chat.send`, `chat.stop`, `chat.start`, `chat.continue`, `chat.mark`, `chat.switch_back`,
  `chat.rewind`, `chat.queue_remove`, `chat.queue_send_now`, the four `chat.set_*` requests,
  `question.answer`, `scheduled.set_paused`, `scheduled.run_now`, `memory.undo`, `memory.keep` and
  `memory.offer_decline`. Sent again under the
  same id, in the same session or a later one, they are not acted on twice: the host answers with the
  first answer. It remembers the last 200 such ids per link, in the memory the run id names
  (Sessions, above), and forgets them when that memory starts over.
- **Read:** every other request but the watches. Read again whenever it is sent again.
- **Watch:** `chat.watch`, `chat.unwatch`, `session.watch` and `session.unwatch`. One still waiting
  when its session ends is not sent into the next: watches end with their session.

The phone sends every request still waiting for its answer again under its id when a session opens,
including after the app was in the background: leaving the app pauses the link and fails nothing,
and a request's 30 s time to answer runs only while the link is up. A read goes whenever a session
opens, however long it waited. A request that acts goes, or goes again, only within 2 minutes of
when the user asked, by the phone's own clock (it runs on while the phone sleeps); the phone checks
this when the app comes back and again when a session opens. Past that it fails and never goes:

- One that never went fails with "Conduit did not send this in time, so the host did not do it. Try
  again if you still want it."
- One that went fails with "Conduit can't tell whether the host did this. Check before you try
  again."

Within the 2 minutes, one that never went is sent. One that acts and already went is sent again only
into the memory that may hold it:

- When the session that opens, or the one the request first went in, names a run, the phone sends it
  again only if both name the same run.
- When neither names one (an older host), the phone sends it again only if it has not seen the host
  leave the relay since it went.

Otherwise it fails with "Conduit can't tell whether the host did this. Check before you try again."
A retry after a refusal needs a new id. Besides that, only signing out or losing the pairing fails
what is still on its way.

### Pushes (host to phone)

```json
{"v":1,"t":"chats.changed"}
{"v":1,"t":"chat.event","chatId":"<chat>","index":<n>,"event":{...}}
{"v":1,"t":"chat.queue","chatId":"<chat>","held":false,"midReply":true,"messages":[...]}
{"v":1,"t":"session.picture","chatId":"<chat>","sessionId":"<session>","picture":{...}}
{"v":1,"t":"session.picture","chatId":"<chat>","sessionId":"<session>","ended":true}
```

- `chats.changed`: a chat started, stopped, asks something, got an answer or was rewound, got its
  name from its first message, or was named, pinned or archived on the computer, or a
  scheduled chat changed, started a run or started or stopped waiting; the phone lists again (and
  asks `scheduled.list` again while it shows Scheduled). Changes that come together are told once.
- `chat.event`: an event of a watched chat, numbered by its place in the chat (0 is the first).
- `chat.queue`: the waiting messages of a chat watched with `queue` (Waiting messages, below).
- `session.picture`: a picture of a watched session (`session.watch`, below), or that the session
  left the chat and is no longer watched.
- `host.changed`: a vault opened or locked on the host, or a provider check changed what
  `host.info` `newChat.blocked` says, so what `host.info` and `host.summary` say may have changed; the
  phone asks again. Changes that come together are told once.

```json
{"v":1,"t":"host.changed"}
```

## Pushes to the phone

When the phone is away the host cannot tell it anything over the link, so the server pushes to it
(APNs). A push only ever shows one of four fixed texts, and names no host, chat or work:

| Push | Text | When the host asks for it (`push_send`) |
|---|---|---|
| `needs` | Your agent needs you | A question starts waiting at the host (any chat or an external agent) |
| `answered` | Your agent's question was answered, quietly (not shown at all where the phone holds Apple's notification filtering entitlement) | A question it told is answered, anywhere |
| `replied` | Your agent replied | A turn ends in a chat after a message the phone sent or a chat it started |
| `done` | Your agent is done | A scheduled chat's run finishes its reply (once per run; later turns in that chat push like any chat's) |

The host asks only while it serves paired phones of the signed-in account on a plan with pairing,
and only while the user is away from it: at the computer it already shows what happened, so a push
there would only buzz the phone. The user is at the computer when the system idle time is under
three minutes and the screen is not locked; anything else is away, including an idle state the system
cannot report and the system sleeping. At the computer:

- `needs`, `replied` and `done` are not sent. A `replied` or `done` skipped this way is dropped.
- A question that starts waiting is held. If it still waits when the user goes away (idle past three
  minutes, the screen locks on macOS and Windows, or the system sleeps) its `needs` goes out then,
  once, with the app icon count of that moment. Answered before that, it is never pushed. On Linux
  the screen lock is not reported, so there only the idle time counts.
- A held question is either delivered or still held. A `needs` the server did not take (the system
  went to sleep before it left, the network was down, the server refused it) is held again for the
  host ids it did not reach, and only those are sent it again. It goes again at the next lock or
  sleep; at a wake with the user away (a wake that came while the push was on its way sends only that
  question again, once); and, while the user is at the computer (at a wake, or when the failure comes
  back), once the idle time then passes three minutes. A `needs` that fails while the user is away and
  stays away is also tried 1, 5, 15 and 60 minutes after the failure, all such questions together;
  a fresh failure (not one of these tries) starts the schedule again at 1 minute, and a push that gets
  through with nothing failed left ends it. The tries stop once none is held, the user is back (the
  idle rule takes over) or a signal sends them; after the last, the question waits for the next lock,
  sleep or wake. When any other push gets through while the user is away, every question still held
  after such a failure (its last try used or not) goes once at that moment, to the host ids it
  missed; that send getting through or failing starts nothing more. So a failing server is never
  tried in a loop. This applies to a `needs` sent while the user was away too.
- `answered` still goes for every question that was pushed as `needs`, wherever the user is, so the
  phone takes the notification away and corrects its icon count. For any other question that is
  answered (held, or never pushed), a quiet `answered` goes only when the count of questions waiting
  now differs from the last count this computer gave the phones, so the icon never stays too high.

The server sends to each phone paired to that host that registered a device token and wants that
kind (`pairing_push_register`, below). An `answered` push goes to the phones that want `needs`.
The desktop waits up to 35 seconds for one push request to finish before sending the next,
keeping the answer and updated badge behind the original question. The server sends only after commit. A successful
`push_send` counts the notifications APNs accepted. A retired device token is dropped.
If APNs fails, the server returns HTTP 503 with code `55000` and the failed pairing IDs as a
JSON array in the `error.details` string. For a waiting question the desktop sends those IDs as
`p_pairing_ids` on the next try, even if it loses its connection in between. The server still
checks account, host, active pairing and notification preferences. A failure without a list
(for example missing APNs configuration) keeps the same targets for the next attempt.

What a push carries besides the text: `aps.mutable-content` (the phone's service extension runs for
every push), `aps.category` `conduit.agent` on a question (press and hold), and
`{"conduit":{"v":1,"k":"needs"|"answered"|"replied"|"done","h":"<host id>","r":"<request id>"|"c":"<chat id>"}}`.
`aps.badge` is the app icon's count: how many questions wait on the user at the host that asked
for the push, counted as that host's `host.summary` counts its `needsYou`. Every kind carries it, so an
`answered` push that leaves nothing waiting clears the icon. A phone paired to several hosts shows, while
the app is closed, the count of the host that pushed last; once the app is open it shows the sum across
its hosts again. A push from an older host carries no `aps.badge` and leaves the icon as it is.

A question's pushes share one `apns-collapse-id`, and a chat's replies share another, so a later push
takes the earlier one's place. A `needs` sent again (above), or sent twice because the server took it
but its reply was lost, replaces the first notification for that question rather than adding one,
though the phone may alert again. An `answered` push is sent at priority 5, with no sound and the
`passive` interruption level.

On the phone:

- **While the app is in use**, a push shows nothing only when a window of the app is fully active
  and the app's link to that push's host is up and not refused for the plan; the app already shows
  it. Otherwise it shows as before.
- **Whatever the push says**, the service extension shows only the fixed text of its kind. For an
  `answered` push it removes that question's other notifications, and every earlier `answered` one.
  Where the build holds Apple's notification filtering entitlement it shows the `answered` push not
  at all; without it the push replaces the question's notification quietly, in place, as "Your agent's
  question was answered".
- **Press and hold** on a question's notification fetches it from the host the push came from, afresh
  each time, as a lookup (`docs/RELAY.md`, Lookups) with that pairing's lookup credential:
  `question.get`, which on a lookup session answers the question without its `call` or `offer`, so a
  lookup can never answer it. A question no longer waiting shows "Already answered". A lookup session
  takes no other request (`refused`). Whether a locked phone shows this follows the phone's own
  Show Previews setting.
- **Under the question it read**, press and hold offers buttons: a normal question its own Allow once and
  Deny, and Open chat (Open Conduit for a question outside a chat); an always-ask question only Open
  chat, since allowing it needs the signed proof Face ID or Touch ID gives in the app (The approval key,
  `docs/PAIRING.md`); a question no longer waiting, nothing. Allow once and Deny ask a locked phone to
  unlock first. The app answers them, never the extension: its own link to that host (joined for it
  even while Chats is closed) fetches the question afresh with `question.get` and answers with its
  `call` and that fresh `offer`, as a tap in Chats would. Deny from a notification has no note.
- **A tap** opens Chats on the question's chat (asked of the host with `question.get` on the app's own
  link), on the host for a question outside a chat or one no longer waiting, and on the chat for a
  reply or a finished run.
- Before the phone's first unlock after a restart the extensions cannot read the pairing keys, so a
  push shows its text and fetches nothing.
- **Only the signed-in account**: the extensions act only for the account signed in on the app. Press
  and hold asks no other account's host, and a push for no pairing of that account never sets the
  app icon's count (with the filtering entitlement it shows nothing).
- **Signing out**, while its session still works, the phone calls `pairing_push_register` with a null
  token for each of the account's pairings. Then, and whenever the session ends elsewhere, it drops
  every lookup credential, every delivered notification and the app icon's count.

`pairing_push_register(p_id, p_device_token, p_kinds)`: the phone's own session, for each of its
active pairings, at sign-in, after pairing and when its notification settings change. `p_device_token`
is the APNs device token in hex (null stops pushes for that pairing); `p_kinds` lists the wanted
kinds of `needs`, `replied` and `done`. A device token belongs to one account: registering it ends the
pushes other accounts had on it. Answers `{"lookup":{"credential":"…","expires_at":"<iso>"}}`
(`lookup` null where the server signs none). `P0002` means the server no longer has that pairing.

## Requests

### `host.info`

Optional argument `recheck` (true: check the providers again now, for New chat's Check again). Result:

```json
{"hostName":"Studio Mac","needsUnlock":false,"lockedVaults":[],
 "newChat":{"providers":["claude","codex"],"approvalMode":"ask_for_changes","vaults":[{"id":"<open vault id>","name":"Work"}],
            "provider":null,"models":{"claude":{…},"codex":{…}},"effortHint":"Higher effort means …","noEffort":"This model has no effort setting.",
            "modes":[{"value":"ask","label":"Ask","hint":"Every action needs your OK, even looking."},…],
            "examples":["List my SSH hosts","Open a host and check its disk space","Find the login for my router"],
            "blocked":{"claude":null,"codex":{"title":"Codex is not signed in"}},
            "memory":"on"}}
```

`needsUnlock` and `lockedVaults` are the host's state (Host states, below).

`approvalMode` is the mode a new chat starts in unless the phone picks one: the mode used last on the
host. `vaults` are the vaults open now (trusted, or unlocked by the user) that a new chat can be
limited to.

`provider`, `models`, `effortHint` and `noEffort` are what New chat's model button offers, built by the
desktop's own menu code (Model, effort, mode and reach, below). Older hosts leave them out: the phone
then offers no model or effort and the chat starts on the host's defaults.

The rest is the desktop start view's words, so the two cannot drift (older hosts leave each out; the
phone then keeps its own):

- `modes`: the approval modes in menu order, each with its name and one-line hint. While Full auto is
  locked in the host's Settings it is not in the list, and `approvalMode` is never `full_auto`: offer
  only the modes listed. Older hosts always list all three.
- `examples`: the three things to ask; a tap fills the message box.
- `blocked`: per provider, the title of the start view's warning when Claude Code or Codex is not
  installed, too old or not signed in (`"Claude Code is not installed"`, `"… needs an update"`,
  `"… is not signed in"`), else null. The phone shows the title with "Fix this at the computer." and
  Check again, and keeps Send off for that provider. The host runs the same check as Settings, Chats and agents,
  which runs the programs and can take seconds, so `host.info` never waits for it: it gives the last
  result (nothing blocked before the first check ends) and reads the installs again in the background
  once that result is a minute old; `host.changed` follows when the answer changes. How a program is
  signed in is asked only on `recheck` (it starts a whole `codex app-server`), which waits for the
  fresh check; a "not signed in" answer stands until the next `recheck`. A check that could not run
  blocks nothing: `chat.start` still checks the program.
- `memory`: `on`, or `off_settings` when Settings, Memory turns memory off for every chat (New chat
  then offers no "Don't use memory").

### `host.summary`

No arguments. What a phone paired to several hosts asks each one for, to show its hosts and one Needs
you section across them, without listing every chat. Result:

```json
{"hostName":"Studio Mac","needsUnlock":true,"lockedVaults":[{"id":"…","name":"Work"}],"needsYou":[…]}
```

`needsYou` is the same list, with the same `call` and a fresh `offer` on each question, as in
`chats.list`, so a question in the section is answered from there as from the host's own list.

### `chats.list`

No arguments. Result:

```json
{
  "chats": [
    {"chatId":"…","provider":"codex","title":"Check the backups","createdAt":<ms>,"updatedAt":<ms>,
     "pinned":false,"archived":false,"activity":"needs_you","questions":1,"scheduleId":null,"scheduleName":null,"ranLate":false,"failed":false}
  ],
  "needsYou": [
    {"requestId":"…","kind":"normal","choices":["once","asset_in_chat","deny"],"vault":{"id":"…","name":"Work"},
     "agentName":"Claude","selfDeclared":false,"chat":{"id":"…","name":"Check the backups"},"mode":"ask_for_changes",
     "detail":{"type":"tool_call","tool":"terminal_execute","tool_class":"act","target":"web-01","summary":"systemctl restart nginx","summary_cut":false},
     "title":"Run a command on web-01?","why":"This chat is in Ask for changes, so changes need your OK.","toolCallId":"toolu_01…"}
  ]
}
```

- Chats are newest activity first. `activity` is `needs_you` (a question waits in it), `running` (a
  reply is in flight), `paused` (a restart or a vault lock stopped it; it waits for a message to carry
  on) or `idle`. The phone groups them as the desktop does: Working now is everything not `idle` and
  not archived (needs you first), then Pinned, Today, Yesterday, Earlier by `updatedAt` in the phone's
  own time, then Archived. Scheduled is the chats with a `scheduleId` (runs of that scheduled chat).
  `scheduleName` is that scheduled chat's name, scrubbed, for the row's "From <name>" line; null for a
  chat the user started or a scheduled chat since deleted (absent from older hosts).
  `failed` is true when the chat's last reply ended in an error; Scheduled shows such a run as Failed
  (absent from older hosts: read it as false).
- A terminal chat running on the host (Claude Code or Codex in a terminal pane) comes after the saved
  chats with `"kind":"terminal"`; a saved chat has no `kind`. Conduit does not save a terminal chat, so
  its row carries only what it is: `chatId` (its terminal's id), `provider`, `title` ("Claude Code in a
  terminal" or "Codex in a terminal", the desktop's words), `createdAt` and `updatedAt` (when it
  started), and `activity` `running` while its program had input or output in the last two minutes,
  else `idle`; the other fields are the empty values. The phone shows it greyed with no actions and
  the line "Terminal chat. Opens only on <host>.". Every request about it (`chat.read`, `chat.watch`,
  `chat.send`, `chat.stop`, `chat.settings`, `chat.continue`, `chat.mark`, the `chat.set_*` requests,
  rewinds, pictures, sessions and memory answers) is answered `not_found`. `chats.changed` is pushed
  when one starts, closes, or starts or stops working (absent from older hosts).
- `needsYou` is every question waiting on the user, from this account's chats and from external
  agents (`chat` null, `selfDeclared` true: the program named itself). Every text in it is scrubbed of
  the open vaults' secret values. `detail.type` is `tool_call`, `reveal` or `type_secret`; a reveal
  names what would be revealed, never its value. The detail is the host's question detail as is: a
  `tool_call` has `target`, `summary` and `summary_cut` (shown above); a `reveal` has `secret_kind` (`credential` or
  `secret`), `target_name`, `owner_name` (the asset a secret is kept with, or null) and `purpose`; a
  `type_secret` has `secrets` (each with `target_name`, `owner_name` and `part`) and `destination`
  (`name`, `kind`, `connection_type`, `address`), and `reason` when every secret goes to its own
  asset but the agent could read it back there (`command`, `terminal`, `screen`, `field` or
  `page_script`; absent: off its asset, and from older hosts), and `summary` and `summary_cut`, read as
  a `tool_call`'s: the text the secret is typed in, with the line gathered so far and the secret's ref
  in place of its value (absent for a new connection and from older hosts). A `tool_call` that reads a page a
  secret was typed into, or sends it input that could copy its text out (copy keys, a drag), or sends
  input that could paste (paste keys, a right or middle click, a drag) to any tab of a web session
  while a page of it holds a secret, carries `reason` `page_has_secret`; a page script on a page given a
  secret carries `page_given_secret`. A `tool_call` that runs a risky command, or types one into a session,
  is `always_ask` and carries the kind of risk as `reason`: `deletes_files`, `wipes_disk`, `restarts`,
  `stops_service`, `cuts_access`, `changes_users`, `deletes_data`, `runs_hidden_code`,
  `destroys_infrastructure`, `unreadable` (the text does not say what runs) or `not_checked` (the check
  itself failed). One that connects to a server the computer has not trusted yet carries `new_server`; allowing it
  trusts that server from then on. The `summary` of a risky command is the whole command, with the line gathered so far for text typed in
  parts. The phone shows the host's `title` and
  `why`, which say this in the desktop's words; an unknown `reason` is ignored. `summary` is the whole command, text or address,
  never cut. `summary_cut` is true when it is longer than 300 characters (absent from older hosts:
  read it as false). A view that shows only part of `summary` (a list row, a notification) says the
  rest is in the question, and Allow once is offered only where the whole summary can be read. Show
  C0 control characters other than line break and tab, DEL, and the bidirectional controls U+202A to
  U+202E and U+2066 to U+2069 as visible escapes (`\x1B`, `\u202E`), as the desktop does. `title`
  and `why` are the question card's title and Why line in the desktop's words, built from the
  scrubbed detail (absent from older hosts; vectors in
  `electron/services/remote/__vectors__/remote-words.json` `questions`). `toolCallId` is the id of
  the chat's tool call the question is about, as that call's `tool_call` event names it, or null when
  the question has no row (a secret a call reveals or types, a Codex question no running call matched,
  an external agent); absent from older hosts, read it as null. Questions in the transcript (below)
  says where the phone shows the question. Each
  question also carries `call` and `offer`, which bind an answer to it (Answering a question, below):

```json
{"requestId":"…","kind":"always_ask","choices":["once","deny"],"vault":{"id":"…","name":"Work"},"…":"…",
 "detail":{"type":"reveal","secret_kind":"credential","target_id":"…","target_name":"NAS admin","owner_name":null,"purpose":"log in"}}
```

```json
{"requestId":"…","kind":"always_ask","choices":["once","deny"],"…":"…",
 "call":"<43 characters>","offer":{"id":"<22 characters>","expiresInMs":120000,"expiresAt":<ms>,"nonce":"<43 characters>"}}
```

### `chat.read`

Arguments: `chatId`, optional `before` (an index, default the end) and `limit` (1 to 200, default 50).
Result: the events from `from` up to `before`:

```json
{"chatId":"…","provider":"codex","total":42,"from":32,"events":[...],"live":true,"running":false}
```

Page back with `before` set to the last `from`. `live`: the chat is open on the host now; `running`: a
reply is in flight.

No answer or push from the host is larger than 16 MiB joined (`PHONE_MESSAGE_MAX_BYTES` in
`electron/services/remote/remote-wire.ts`), the least a phone takes. A page also ends by size: it holds
the newest events up to `before` that fit in 8 MiB of JSON, so it can hold fewer than `limit`, and `from`
says where it starts; page back as usual for the rest. It always holds at least one event. An event
larger than 8 MiB alone, here and in `chat.event` pushes, has its longest texts cut, each ending with
`"\n\n[Cut here: the rest is too long to send to a phone. It is all in the chat on the computer.]"`;
an event that cannot be cut that way comes as a `notice` with that text. Any other answer that would be
larger than 16 MiB is answered `failed` with "This is too large to send to a phone. Open it on the
computer." and the session goes on.

### `chat.watch` and `chat.unwatch`

Arguments: `chatId`, and for `chat.watch` `from` (an index) and optional `queue` (Waiting messages,
below). The answer is `{"total":<n>}`; then every
event from `from` to `total` comes as a `chat.event` push, then each new one as it is saved, in order
and once. `from` may be at most `total`, and at most 200 behind it (read first, then watch from the
end). Up to 4 chats are watched at once per session; watching a chat again replaces its watch.
`chat.unwatch` answers `{}`. The host serves requests side by side, but the watches and unwatches of
one chat in the order they came: an unwatch sent right after a watch, before its answer, ends that
watch once it is set up. Every watch ends with the link's session.

### `chat.send`

Arguments: `chatId`, `text`, and optional `queue` (Waiting messages, below). Without `queue`: a chat
open on the host gets the message by itself, and refuses it (`failed`) while a reply runs. A saved chat
that is not open (after a restart, or paused) continues with it, as Continue does at the desktop. What
was held in the chat stays held. Answers `{}` once the chat took it; the reply comes as events.

### Waiting messages

A message the user sends while a reply runs waits on the host and goes to the agent after its current
step, or once the reply ended. The desktop and every phone that shows the list see and change the same
one. Vectors, shared with the phone: `electron/services/remote/__vectors__/remote-queue.json` (pushes,
requests and answers).

A phone that shows the list says so with `"queue":true`, in two places. An older host ignores it.

**`chat.watch` with `queue`.** Right after the answer and the events up to `total`, and then on every
change until the watch ends, the host pushes the whole list, also when it is empty:

```json
{"v":1,"t":"chat.queue","chatId":"…","held":false,"midReply":true,"messages":[
  {"id":"…","text":"Skip web-02","state":"waiting","needsEdit":false,"editable":true}]}
```

- `held`: nothing goes out until the user sends something or picks Send now (after a Stop, an error, a
  lock or a restart). Also true when no message on the list could go by itself: each is `unsure` or
  `needsEdit`, and none is `sending`.
- `midReply`: true, the agent reads them after its current step; false, only after this reply.
- `messages`: oldest first, at most 20. `state` is `waiting`, `sending` (on its way to the agent: no
  Edit, Remove or Send now) or `unsure` (it may already have been read; it goes again only by its own
  Send now or an edit).
- `needsEdit`: a password was taken out of it when it was kept, so it goes nowhere until it is edited.
- `text` is scrubbed as every text is (What events carry, below). One that cannot be checked is
  `"[not shown: could not be checked for secrets]"`, and texts too long for one push are cut as a long
  event is.
- `editable`: false while `sending`, and when `text` is not the message's own, because it was scrubbed,
  withheld or cut. Such a message can be edited only on the computer.

The first push of a watch is how a phone learns that its host can hold messages. It forgets that with
the link's session. Until then, and with an older host, it shows Stop as before. Watching a chat again
in the same session pushes the list again.

A message that was sent or read leaves the list only after its `user_message` event, which names it in
`waitingIds`: in one session the `chat.event` push comes before the `chat.queue` without it. So when the
answer to an Edit's `chat.queue_remove` is lost, a phone keeps the text; if the next list lacks the
message and no loaded `user_message` names it, the text goes in the box. A list says nothing of who took
a message off it: one the user removed or edited on another screen is gone from it the same way.

Later hosts may add states. A row with a `state` the phone does not know shows with its actions off. A
list the phone cannot read at all, with a field missing or changed, counts as no list: the phone shows
Stop alone, and the session goes on.

**`chat.send` with `queue`.** The host does what its own window does: it sends the message, or adds it
to those waiting while the chat works. Held messages go along, ahead of it, also in a chat that is not
open. The answer says which: `{"outcome":"sent"}` or `{"outcome":"waiting"}`. A phone whose chat screen shows
the list sends `queue` always: an older host ignores it, refuses the message while a reply runs and
otherwise answers `{}`, which means sent. A 21st message, or one
that makes them too long together, is `failed` with the desktop's words, and its text stays in the
phone's box.

**`chat.queue_remove`** (`chatId`, `id`) takes a message off the list. Answers `{}`.

**`chat.queue_send_now`** (`chatId`, `id`) stops the reply, if one runs, and sends that message by itself
next; the others stay as they were. A chat that is not open opens for it. Answers an `outcome` as
above: `waiting` when a reply still has to stop.

A message that is gone, already on its way or needs an edit is `failed`: "That message is not waiting
any more.", "That message is already being sent." or "A password was removed from this message. Edit it
before sending.".

**Edit** has no request of its own: for an `editable` message the phone sends `chat.queue_remove` and,
once that is answered, puts the text in its box, ahead of what is typed there.

### `chat.stop`

Argument: `chatId`. Stops the reply running in the chat, as the desktop's Stop does. The chat ends
the reply as done: the host saves a `turn_ended` event with outcome `done`, then a `notice` event
with the text `Stopped`, and the chat takes the next message as usual. Answers `{}` once the stop
was asked, also when no reply was running or the chat is not open on the host (nothing happens
then). A host that does not know `chat.stop` answers `unknown_request`; the phone hides its Stop
button on that answer. A stop acts once per id, and the phone sends it, or sends it again, only
within 2 minutes of the tap (Sent again after a drop, above): one held longer, say while the app was
in the background, fails on the phone and never goes.

### `chat.start`

Arguments: `provider` (`claude` or `codex`), optional `approvalMode` (`ask`, `ask_for_changes`,
`full_auto`, which starts as `ask_for_changes` while the host has Full auto locked; default `host.info`'s), optional `reach` (`"all"`, or a list of open vault ids from
`host.info`; default every open vault, including vaults opened later), optional `model` (a row's
`value` from `host.info` `models`; `null` is the provider's Default), optional `effort` (a level the
model takes, or `null` for the default), optional `memoryOff` (true: the chat neither reads nor saves memories, as the desktop's "Don't use
memory"), optional `startId` (the phone's own id for this new chat, in the request id's form, made once
per New chat sheet; see below), and `text`, the first message. These are checked as the desktop's New chat checks them; any other argument
is ignored. Without `model` (and `effort`) the chat runs on the model and effort the host sets for new
chats on that provider (Settings, Chats and agents, New chats; the provider's own defaults when none are set).
A chat keeps its provider for life, so there is no going on from one chat in a new one: a start that
names `continueFrom` (older phones sent it) is refused with `bad_request` "A chat keeps its provider.
Start a new chat instead." rather than started without what it asked for. The chosen mode becomes the one used last. Answers `{"chatId":"…"}` once the
first message was taken (for both providers, never once the reply ended); when it could not be sent the new chat is closed and the answer says why.

A start that names a `startId` the host has seen for the account starts nothing: it gets the answer of
the start that first named it, waiting for it when that one is still starting. So a phone that gave up
waiting and sends the same New chat again, under a new request id, gets the chat it already started. A
start that failed started nothing, and its `startId` may start again. The host remembers the last 200
start ids while it runs. A host that does not know `startId` ignores it and starts a new chat each time.

### `question.get`

Arguments: `requestId`. Result: that one question, as in `needsYou`, with a fresh `offer`. The phone
fetches it when it opens a question from a notification, and right before it asks for Face ID or
Touch ID on an always-ask question. A question no longer waiting, or one the account cannot see, is
answered `already_answered`. On a lookup session (Pushes to the phone, above) the question comes
without its `call` and `offer`, and every other request is answered `refused` ("Open Conduit to do
that.").

### `question.answer`

Arguments:

```json
{"requestId":"…","call":"<as shown>","offer":"<offer.id>","choice":"once","note":"…","sig":"<86 characters>"}
```

- `requestId` at most 100 characters; `call` and `offer` (the offer's `id`, a string) at most 128.
- `choice` is one of the question's `choices`: `once`, `asset_in_chat` (normal questions of a chat) or
  `deny`. `note` goes with `deny` only, as at the desktop (trimmed, at most 500 characters).
- `sig` is the phone's approval key's signature over the offer and the choice (The signature, below),
  at most 128 characters. It is required to allow an always-ask question (`kind` `always_ask`, any
  choice but `deny`) and ignored otherwise. An older `verified` field is ignored.
- Answers `{}` once the answer reached the question. The agent goes on; the phone hears `chats.changed`.

See Answering a question below for what the host checks.

### `chat.rewind_plan` and `chat.rewind`

The phone rewinds a chat to before one of the user's own messages, as the desktop does: the chat
goes back, the agent forgets everything after that point, and the part rewound past stays in the chat
as a hidden part (`rewound` event). Nothing the agent did is undone, and the sessions it opened stay
open unless asked. The message is named by the `id` of its `user_message` event; a provider that
cannot rewind leaves it out. A chat can be rewound while it is open at the host (`live`) and no reply
is in flight (`running` false); otherwise the answer is `failed` with the desktop's words.

`chat.rewind_plan` takes `chatId` and `messageId` and answers what the desktop's confirm step shows,
every text scrubbed of the open vaults' secret values:

```json
{"text":"<the message, which the phone puts back in its box>","messages":2,
 "staysDone":[{"id":"…","tool":"terminal_execute","target":"web-01","summary":"systemctl restart nginx","outcome":"done"}],
 "sessions":[{"id":"…","name":"web-01"}]}
```

`messages` is how many of the user's messages are hidden, this one included. `staysDone` lists every
call after that point that may have changed something (`target` and `summary` may be null; `outcome`
`running` or `cut_off`: it may not have finished). `sessions` are the sessions opened after that
point that are still open.

`chat.rewind` takes `chatId`, `messageId` and optional `closeSessions` (a boolean, default `false`:
the sessions stay open, as at the desktop unless the user ticks "Also close the sessions opened after
this point"). Answers `{}` once the chat went back; the phone hears the `rewound` event. A rewind is
acted on once per id (Sent again after a drop, above).

### `chat.picture`

Pictures a tool returned (screenshots an agent took) come in `tool_result` events without their data
(What events carry, below). The phone asks for one while it shows it: arguments `chatId`, `index` (the
event's place in the chat) and `image` (the picture's place in the event's `images`, default 0).
Result: `{"kind":"image","mediaType":"image/png","data":"<base64>"}`, or
`{"kind":"removed","reason":"expired"}` for one dropped after 30 days or `"gone"` for one deleted or
unreadable. The host reads it from its encrypted file on each request and keeps no copy for the
phone. A picture over 12 MiB of base64, or an index with no picture, is answered `failed`. The phone
shows it only on screen: it never saves or shares it, and drops it when it leaves the screen.

### `chat.sessions`, `session.watch` and `session.unwatch`

A chat's session cards as pictures. `chat.sessions` takes `chatId` and answers the sessions the chat
owns now:

```json
{"sessions":[{"sessionId":"…","name":"web-01","kind":"terminal"},{"sessionId":"…","name":"desk","kind":"screen"}]}
```

`kind` is `terminal` (SSH or a local shell), `screen` (RDP or VNC) or `web`. Only sessions the chat
owns are listed or shown: never another chat's, the user's own, an outside agent's, or one the user
took over at the host (it is the user's from then on).

While a session card is on screen the phone watches it: `session.watch` takes `chatId`, `sessionId`
and optional `maxWidth` (a whole number of pixels, 320 to 2048, default 1024; any other is
`bad_request`) and answers `{}` (`not_found` for a session the chat does not own). The host then
takes a picture from the session at once and every 2 seconds, one at a time, and pushes it as
`session.picture` only when it changed:

```json
{"kind":"image","mediaType":"image/jpeg","data":"<base64>","width":1024,"height":640}
{"kind":"text","lines":["$ systemctl status nginx","…"]}
```

A screen or page comes as a JPEG no wider than `maxWidth`; a terminal comes as the last 24 lines of
its screen as text, scrubbed of the open vaults' secret values with inline secrets masked. A session
with no picture yet sends nothing until it has one. When the session leaves the chat (it closed, or
the user took it over) the host pushes `ended` once and stops. `session.unwatch` takes `sessionId` and
answers `{}`; the phone sends it as soon as the card leaves the screen. As with chats, the watches and
unwatches of one session are served in the order they came, so an unwatch sent before the watch was
answered still ends it. Up to 3 sessions are watched at once per session of the link (`refused`,
"Watch at most 3 session pictures at once.", past that); watching one again replaces its watch (and
its width). Every watch ends with the link's session. The host keeps nothing of a picture but a
digest of the last one sent. The phone never saves or shares a picture.

### `chat.settings`

Arguments: `chatId`. What the chat's model button, approval mode and "Can reach" show now, built by the
desktop's own message box code (Model, effort, mode and reach, below):

```json
{"chatId":"…","provider":"claude","ended":false,"busy":false,
 "button":{"provider":"Claude","model":"Sonnet","effort":"High"},
 "groups":[{"provider":"claude","label":"Claude","rows":[{"value":"sonnet","label":"Sonnet","description":"…","disabled":false,"more":false,"checked":true}],"note":null,"signIn":"Claude Max"}],
 "effort":{"value":"high","disabled":false,"options":[{"value":null,"label":"Default","tag":"Recommended"},{"value":"low","label":"Low"},…]},
 "effortHint":"…","noEffort":"…",
 "approvalMode":"full_auto",
 "reach":{"kind":"chosen","rows":[{"id":"…","name":"Work","open":true,"checked":true},{"id":"…","name":"Old","open":false,"checked":true}]}}
```

The header and banner part, read as the desktop's chat pane reads them (older hosts leave it out):

```json
{"status":"paused","continuable":true,"memory":"on","title":"Check the backups",
 "modes":[{"value":"ask","label":"Ask","hint":"…"},…],
 "paused":{"title":"Paused because Work is locked","lines":["Unlock Work to carry on.","Nothing restarts by itself."],"vault":{"name":"Work","open":false}}}
```

- `status`: `paused` (the banner shows), else `needs_you` (a question waits in the chat), else
  `running` (a reply is in flight), else `ended` (it no longer runs on the host), else `ready`.
- `continuable`: the chat no longer runs on the host and its record names a conversation to carry
  on: `chat.continue` carries it on. A paused chat is continuable too; its banner offers Continue.
- `memory`: `off_chat` (the chat was started with memory off and runs on the host), `off_settings`
  (Settings, Memory turns memory off for every chat) or `on`. The header shows "Memory off" for
  either off value.
- `title`: the chat list's title (the user's name for it, else the name a small model made from its first message, else the first line of its first message without its closing punctuation), or `Chat`. A first line longer than 80 UTF-16 units is cut on a word: at its last whitespace within the first 81 units (so a word that ends at 80 stays whole), or at 80 when one word runs past that (never inside a surrogate pair); closing punctuation and spaces left at the cut are dropped and "…" follows. The rule is `messageTitle` in `electron/services/chats/chat-name.ts`, with vectors shared with the phone in `electron/services/chats/__vectors__/chat-titles.json`.
- `modes`: as `host.info`'s, so without Full auto while the host has it locked. `approvalMode` then
  reads `ask_for_changes` for a chat last in Full auto, which is how it runs.
- `paused`: the paused banner's title and lines, built by the desktop banner's own word module
  (`electron/services/chats/paused-words.ts`), or null. `vault` names the vault a lock paused the chat
  for and whether it is open again; null when Conduit closing paused it. The phone shows "Unlock
  <name> at the computer to carry on." in place of the desktop's Unlock button while `open` is false,
  Continue once it is true (`host.changed` tells), and "Or type a message first to change the plan."

Vectors: `electron/services/remote/__vectors__/remote-chat-state.json` has this part for given chat
events and host facts.

Older hosts answer `unknown_request`: the phone then shows the chat's model, mode and reach from its
events, and changes none of them.

### `chat.set_model`, `chat.set_effort`, `chat.set_approval_mode` and `chat.set_reach`

Arguments: `chatId` and one of `model` (a row `value` of the chat's own group), `effort` (an option's
`value`; `null` is Default), `mode` (`ask`, `ask_for_changes`, `full_auto`) or `reach` (`"all"`, or the
ids of the vaults to reach: open ones, and chosen ones the chat already reaches while they are not
open). Each goes through the same code as the desktop's message box: the chat must run on the host
(`failed`, "This chat is not open.", otherwise), the provider and model must take the change, and a mode
becomes the one used last. `full_auto` while the host has it locked is `failed`, "Full auto is locked.
Allow it in Settings, Chats and agents.": only the host's own Settings window allows it. When the user
locks it, an open chat in Full auto records an `approval_mode` event with `ask_for_changes`. Answers `{}`; the chat then records the change as an event (`model`,
`effort`, `approval_mode`, `vault_reach`), so every screen shows it.

### `chat.continue`

Argument: `chatId`. Carries a saved chat on with no new message, as the desktop's Continue and the
paused banner's Continue do (`chat.send` carries one on with a message). Refused (`failed`) for a chat
running on the host now, and for one that cannot carry on ("This chat cannot continue. Start a new
chat to carry on."). Answers `{}` once the chat is open again; the reply comes as events.

### `chat.mark`

Arguments: `chatId` and at least one of `name` (text, or null or empty for the default title),
`pinned` and `archived` (true or false); optional `closeSessions`. The same change as the desktop's
chat list: a name longer than 80 characters is refused and a name is scrubbed of secrets; archiving a
chat stops it if it runs and closes its sessions, or keeps them as the user's own when `closeSessions`
is false. Answers `{}`; the host's window lists its chats again and `chats.changed` follows. Deleting a
chat is done only at the host.

### `chat.switch_back`

Arguments: `chatId` and `part` (a `rewound` event's `id`). Shows that hidden part again, as the
desktop's Switch back does: the chat must run on the host. Answers `{}`; the chat records a
`switched_back` event.

### `chats.search`

Argument: `query` (up to 200 characters). The account's chats holding every word of it, as the
desktop's chat search finds them, in the list's order:

```json
{"hits":[{"chatId":"…","snippet":"…the nightly backups ran on web-01…"},{"chatId":"…","snippet":null}]}
```

`snippet` is the words around the first match, scrubbed, cut with an ellipsis; null when the title
already shows the match. The phone shows the match in bold.

### `memory.undo`, `memory.keep` and `memory.offer_decline`

Arguments: `chatId`, and `noteId` (a `memory_changed` event's `id`) or, for `memory.offer_decline`,
`offerId` (a `memory_home_offered` event's `id`). Undo and Keep on a memory note and Not now on the
offer card, through the desktop's own answers: Undo and Keep follow the vault role (a team viewer is
refused), a note is undone or kept once from any screen or device ("This change was undone
already."), and the chat records `memory_undone`, `memory_kept` or `memory_home_answered`. Creating the
offered vault is done at the host. Answers `{}`.

### `scheduled.list`

No arguments. The signed-in account's scheduled chats, oldest first:

```json
{"scheduled":[{"id":"…","name":"Backup check","instructions":"Check the backups on nas-01.",
  "provider":"claude","model":"opus","effort":"high","approvalMode":"ask",
  "reach":{"kind":"chosen","vaults":[{"id":"…","name":"Work"}]},
  "timing":{"kind":"daily","hour":9,"minute":0},"paused":false,"createdAt":<ms>,
  "nextRunAt":<ms or null while paused>,"waiting":null,"lastRunChatId":null}]}
```

`name` and `instructions` are scrubbed of the open vaults' secret values. `model` is the model each
run starts on and `effort` its effort (`low` to `max`); null for either is the provider's default,
and older hosts may leave `effort` out: read it as null. The phone shows them as the desktop's
Scheduled card does: the model's name, and the effort only when it is not the provider's default
("Opus · High"). `approvalMode` is the mode the scheduled chat is set to: one that reads `full_auto` while
the host has Full auto locked runs as `ask_for_changes`. `timing` is as the desktop keeps it: `daily` (`hour`, `minute`), `weekly` (`weekday`
0 to 6, `hour`, `minute`), `monthly` (`day` 1 to 31, `hour`, `minute`), or `hours` (`every` and
`from`). `waiting` says what a due run waits for: `{"on":"vaults","vaults":[...]}`,
`{"on":"any_vault"}`, `{"on":"previous_run","chatId":"…"}` or `{"on":"plan"}` (the plan does not run
scheduled chats), or null. A scheduled chat's runs are the chats in `chats.list` whose `scheduleId` is
its `id`.

### `scheduled.set_paused`

Arguments: `id` (the scheduled chat's `id` from `scheduled.list`) and `paused` (`true` to pause,
`false` to resume). Answers `{"scheduled":<the row>}` as listed. Resuming skips the run times it was
paused for, as at the desktop. `bad_request` ("No scheduled chat was named.") without `id`,
`not_found` for a scheduled chat that is not the account's. Acted on once per request id.

### `scheduled.run_now`

Argument: `id`. Starts a run at once, paused or not, as Run now does at the desktop, and answers
`{"chatId":"…"}`, the run's chat. It is refused (`failed`, with the desktop's words) when the plan
does not run scheduled chats (Pro and Team do), or when a vault it reaches is not open. The run then
runs like any run: in the scheduled chat's own approval mode, waiting on the user when it needs them.
Acted on once per request id, so a run now sent again after a drop starts no second run.

### Done only at the host

`scheduled.create`, `scheduled.update` and `scheduled.delete` are answered `refused` ("Set up, change
or delete scheduled chats on the computer itself."): a scheduled chat is set up and changed only at
the host, and an agent's suggestion to make one is always asked there.

### Not on this link

Taking over or handing back a session, typing into one, deleting a chat and creating a memory vault
are not requests of this version; each is answered `unknown_request`. A remote never takes over a
session by hand.

## Model, effort, mode and reach

The phone offers the same choices as the desktop's message box (`src/components/chat/ModelMenu.tsx`),
under the same rules, and keeps no list of its own: the host sends every model, effort and vault, with
their names, built by the shared menu code (`electron/services/chats/chat-model-menu.ts`,
`electron/services/remote/remote-chat-settings.ts`). Vectors:
`electron/services/remote/__vectors__/remote-chat-settings.json` has `host.info` `newChat` for given
New chats settings and `chat.settings` for given chat events.

The model button reads "<provider> · <model>", then " · <effort>" when `button.effort` (new chat: when
an effort is picked and is not `defaultEffort`). Its menu is the chat's own provider's rows (those with
`more` go under More models), then Effort; in a new chat, then each other provider as its own submenu.
A started chat keeps its provider: `chat.settings` `groups` holds only the chat's own group (a list,
so a phone built when it also held the other provider reads it unchanged).

New chat, from `host.info` `newChat`:

- The provider starts as `provider`, else the phone's own pick. Its `models[provider]` gives the
  starting `model` and `effort`; switching provider takes that provider's.
- Rows are the provider's Default (`value` null) and its models; one is ticked.
- Effort lists `effortOptions` whose `value` is null or in the picked row's `efforts`; with no
  `efforts` it shows `noEffort` instead. The ticked option is the picked effort, else `defaultEffort`.
  `tag` is shown beside an option (`Uses limits fastest` as a warning).
- Picking a model sets the effort to the row's `effort` when it has one, else keeps the effort when
  the model takes it, else Default.
- A row of the other provider switches New chat to that provider and model.
- `chat.start` then carries `model` and `effort` as picked.

An open chat, from `chat.settings`:

- A row of the chat's own group that is not `disabled` and not ticked: `chat.set_model`. A row whose
  `value` is null changes nothing.
- An effort option, when `effort.disabled` is false: `chat.set_effort`. With `effort` null the menu
  shows `noEffort`.
- `note` is shown under its group, and `signIn` as "Signed in with <signIn>".
- Approval mode and reach change only while `ended` is false. Approval mode is hidden when null.
- Reach: "All open vaults" (includes vaults opened later) or the ticked `rows`; a row not `open` is
  tagged "Not open". Unticking All ticks every open vault; the last ticked vault stays ticked ("A chat
  needs at least one vault."). `chat.set_reach` sends `"all"` or the ticked ids.
- The phone asks `chat.settings` again when the chat's events change what it shows (`model`,
  `effort`, `approval_mode`, `vault_reach`, `sign_in`, `user_message`, `turn_ended`, `ended`,
  `paused`, and for `status` `question`, `question_answered` and `question_taken_down`), on
  `chats.changed` (a rename) and `host.changed` (a vault opened, for the paused banner), and when a
  session opens.

## Host states

What the phone shows for each paired host, and what tells it.

| State | How the phone knows | What it shows |
|---|---|---|
| Off or asleep | The relay says the host is not there: `{"type":"peer","state":"down","lastSeenAt":<ms or null>}` when the phone joins while the host is away, or when the host leaves (`docs/RELAY.md`) | Only the host's name and when it was last seen. The phone keeps no chat history: it drops what it read once the host is gone |
| Needs an unlock | `needsUnlock` true in `host.info` or `host.summary` | The host's chats, marked paused, with a banner naming `lockedVaults`; New chat is off |
| Plan needed | The relay refuses the link (`403` on connect, `4403` on an open link), or the host answers `plan_needed` | The plan sheet (below) |
| Ready | A session is open and `needsUnlock` is false | The chats |

### Last seen

The relay keeps, in its memory only, when it last saw each link's host leave, and tells a phone that
joins while the host is away (`lastSeenAt`, milliseconds since 1970 by the relay's clock). It is
`null` when the relay has not seen the host leave since it started (a relay restart forgets it). Nothing
about presence is stored on the server. The phone shows the later of `lastSeenAt` and the last time it
itself had a session with that host, which it keeps on the phone; with neither, it shows no time.

### Needs an unlock

The host needs an unlock while a vault trusted on it is locked: after a restart, until someone
unlocks it at the computer (the start unlock prompt, or the vault list), or after someone locked it
there. Chats that reach a locked trusted vault wait for it. `lockedVaults` names each such vault; a
trusted vault whose file is not on the host, or a team vault whose team admin no longer allows trust,
is left out. While it needs an unlock:

- the phone shows the host's chats paused, with a banner ("Unlock <vaults> on <host> to continue its
  chats"), and turns New chat off;
- `chat.start` is answered `needs_unlock`, whatever the phone shows;
- a message to an existing chat is taken as at the desktop: a chat that reaches a locked vault waits.

When a vault opens or locks, the host sends `host.changed`.

### Plan needed

Pairing is part of the Pro and Team plans. When the account's plan ends, its pairings stop working
and are kept: the relay refuses the link (`403`, `4403`) and keeps retrying slowly, and the host
answers `plan_needed` to any request that still reaches it. On renewal the same pairings work again;
nothing is paired again. A Free account never gets as far as pairing: the host refuses to show a
code.

The phone shows its plan sheet for either signal: plain text saying chats on the phone are part of
Pro and Team, with no link, button or price to buy (App Store rules). Its Chats row stays visible on
Free.

### Several hosts

A phone paired to several hosts keeps one relay link and one session per host. For the host list it
asks each host it reaches for `host.summary`, and shows the questions from all of them in one Needs
you section on top, each with its host's name. An answer goes back on the link of the host that
asked, with that host's `call` and `offer`. A host that is away shows its name and last seen time
only.

## Answering a question

Normal questions take one tap on the phone. Always-ask questions (running a risky command, deleting an entry, revealing a
secret, typing a secret outside its own asset, creating or changing a scheduled chat) need Face ID or Touch ID, or
the phone's passcode, each time.

### What binds an answer

Every question the host shows the phone, in `chats.list` or `question.get`, carries:

- `call`: a tag of the exact question as it was asked: its id, kind, choices, vault, chat, mode, agent
  name and the full details of the call (before scrubbing). It is an HMAC-SHA256 with a key made at
  random each time the app starts that never leaves the host, so it tells nothing about what it binds,
  and a tag from before a restart no longer matches.
- `offer`: an offer to answer, made by this link. `id` is random (16 bytes, base64url); `expiresInMs`
  is how long it lasts from when the host made it: 10 minutes for a normal question, 2 minutes for an
  always-ask one. The phone counts it from when the answer arrived, on its own clock. `expiresAt` is
  the same expiry in milliseconds since 1970 by the host's clock, and `nonce` is 32 random bytes
  (base64url); the phone does not read them, it signs them. Each listing makes a new offer; an earlier
  one stays good until it expires. The host keeps the latest 512 offers per link, in memory only.

### What the host checks, in order

1. The phone's account is the one signed in at the host (`refused` otherwise).
2. The offer is one this link made and it has not expired, by the host's clock (`expired`). An offer
   another phone's link made is unknown here.
3. The offer was made for this `requestId` and this `call` (`refused`).
4. For an always-ask question allowed with any choice but `deny`: the link has the phone's approval
   key (`not_verified`, "Pair again to approve this from your phone.") and `sig` is its signature over
   this offer as the host kept it and this choice (`not_verified`, "Confirm it is you on your
   phone to allow this."). A signature over another offer, question, link or choice, or by another
   key, does not check.
5. The question is still waiting under that id, the account can see it, and its tag now is `call`
   (`already_answered` when it is gone, `refused` when the tag differs).
6. Then the desktop's own answer path: the choice must be one the question offers (`bad_request`
   otherwise), and the first answer from any screen or device wins (`already_answered` for the later
   one).

Each answer, taken or refused, is written to the host's action log under the phone's name, with the
choice when it was taken (Settings, Agent activity: "Allowed once", "Denied by you"). The asking
agent's own record says what allowed it, as for an answer at the desktop.

### The signature

The phone's approval key (docs/PAIRING.md, The approval key) signs, with ECDSA P-256 over SHA-256,
these bytes:

```
"conduit-approval-v1" (19 ASCII bytes)
|| link id (its 16 bytes)
|| field(requestId) || field(call) || field(offer.id)
|| offer.expiresAt (unsigned 64-bit big-endian)
|| field(offer.nonce) || field(choice)

field(x) = UTF-8 byte length of x, unsigned 16-bit big-endian || the UTF-8 bytes of x
```

`sig` is r and s (32 bytes each, as CryptoKit's `rawRepresentation`) in base64url without padding: 86
characters. The phone takes every field from the question as `question.get` gave it, and `choice` is
the choice it sends. The host rebuilds the bytes from the offer it kept (never from what the phone
says the offer was) and checks the signature with the key kept for the link.

Vector: `electron/services/remote/__vectors__/remote-approval.json` has a fixed test key, the fields,
the bytes, one good signature, the same signature against seven changed fields (each must fail), and
the confirm that carries the key. Desktop tests replay it in Node and inside Electron's own Node; the
phone replays it in its package tests.

The phone asks for Face ID or Touch ID only through the key: signing is what asks (the key's access control),
so there is no separate yes or no a changed app could skip. It fetches the question with
`question.get` right before signing, so the two minutes cover the prompt.

### What the host enforces and what it trusts the phone for

The host enforces: the link (only the paired phone's keys open a session, and every message is
encrypted and in order), the account, the question id, the exact call, the offer's expiry, that an
offer is used only on the link that got it, that an always-ask allow is signed over that very offer
by the approval key the phone made at pairing, the choices the question offers, and the first answer
wins.

The host cannot see the phone's screen. It trusts the paired phone that:

- its approval key is in the Secure Enclave with the access control in docs/PAIRING.md, so a
  signature means Face ID, Touch ID or the passcode was just given on that phone;
- it showed the user the question it got with that offer, unchanged (`call` is opaque to the phone).

So anyone holding the phone who knows its passcode can allow anything from it (accepted risk AR9 in
the plan). What the host's checks rule out: an answer applied to another question or call than the
one shown, an answer kept and sent later than the offer allows, an always-ask question allowed from
the phone with no biometrics or passcode (even by a changed app, which cannot sign without the chip and
the user), a signature reused for another offer, and the same answer acted on twice.

### Reveals

A reveal allowed from the phone goes to the agent that asked, never to the phone: the question names
what would be revealed and never holds its value, the answer to `question.answer` is `{}`, and the
chat events the phone reads are saved scrubbed of the open vaults' stored passwords and keys, the
revealed one included (best effort, as for every saved chat: a value shorter than six characters, or
one the agent changed on purpose, is not matched).

## What events carry

Events are the host's saved chat events (`electron/services/chats/chat-events.ts`), as saved:

- Every text is scrubbed of the open vaults' secret values and inline secrets are masked, so a
  password never reaches the phone.
- Reply text comes whole: the pieces of a reply arrive as one `text_delta` at each tool call and at
  the end of the turn, never character by character, so a secret is checked as a whole. Thinking
  text the provider shared comes the same way: one `thinking_delta` after its `thinking` event, ended
  by the next reply text, tool call or turn end. A phone that does not know `thinking_delta` skips it.
  A Thinking row with no text shows only while that thinking goes on (the `thinking` event is the
  turn's latest block and the turn is running); once the reply moves past it or the turn ends, the
  row goes, so a finished reply shows a Thinking row only where it has text.
- A `tool_result` event's `images` name each picture without its data: `{"kind":"image","mediaType":"image/png"}`
  or `{"kind":"removed","reason":"expired"}`. The phone asks for the data with `chat.picture` while it
  shows the picture. A picture can show anything that was on the screen it was taken of, secrets
  included: pictures are not scrubbed.
- An event type the phone does not know is skipped, not an error: later hosts add types. The memory
  events are the seven types in `docs/MEMORY_CONTRACT.md` section 8; the phone shows them as the
  desktop does ("Using N memories", saved, changed, forgotten and tidied notes with Undo and Keep, and
  the offer card), answering with `memory.undo`, `memory.keep` and `memory.offer_decline`.
- An error note's event keeps what the provider said apart: `turn_ended` with outcome `error` and
  `ended` carry `message` (plain words) and an optional `detail`, shown behind a Details fold.
- A change to an open chat's settings comes as its event, which both apps already get: `model`,
  `effort`, `approval_mode`, `vault_reach`. A change the user made mid chat (a `model` event from a
  switch carries `switched: true`) shows as a faint change note ("Switched to Opus"; while a reply
  runs, "Switched to Opus. The reply that is running finishes on Sonnet."); the events a chat records
  as it starts or is opened again show none. The rule and words are the desktop's own
  (`electron/services/chats/chat-change-notes.ts`, vectors in
  `electron/services/chats/__vectors__/chat-change-notes.json`).

## Questions in the transcript

A waiting question shows in its chat where the agent is waiting, and its answer stays there. Both apps
follow the same rule:

- **On its tool row.** When the question's `toolCallId` (in `needsYou` and `question.get`) names a
  tool row the phone shows in that chat (a `tool_call` event with that `id`, not inside a hidden part),
  that row opens into the question in place: the title and "Waiting for your OK", then Action, Asset,
  Vault and Why, then the answers. A normal question leads with Allow once, then This asset, then Deny;
  an always-ask one leads with Deny, then Allow once. Deny turns the answers into a note box with Back
  and "Deny with this note" (or "Deny" while the box is empty). A long action shows whole in a box that
  scrolls, with "This is long. Scroll to read all of it before you answer." when `summary_cut` is true.
- **As a card.** With no `toolCallId`, or no such row yet (a row can arrive a moment after its
  question: move the question onto the row once it does), the question shows as a card at the end of
  the chat, with the same parts.
- **Answered.** The row folds back into a normal tool row with a line saying who answered, and a
  second line with the user's note to the agent, or why Conduit stopped waiting. A card shrinks to a
  one-line receipt where it stood.
- **Scrolled away.** Only a small amber dot on the jump-to-latest button; tapping it brings the
  waiting question into view.

The saved events that carry this (each is also in `chat.read` and `chat.watch`). A question about a
call comes after that call's `tool_call` event, and how it ended comes after the question, so a phone
folding the events puts each on its row:

- `question` (`id`: the tool call's id) and `question_answered` (same `id`, `choice`, `note`) as before;
  `question_answered` now also carries `by`, where the answer came from:
  `{"via":"window"|"notice"|"phone"|"conduit","phone":<name or null>,"verified":<bool>,"linkId":"<link id>"}`.
  `window` and `notice` are this computer; `phone` a paired phone (`phone` its name; `verified`:
  signed with its approval key, so Face ID, Touch ID or the passcode was checked; `linkId`: the
  pairing link the answer came on, the link id from pairing, so a phone knows its own answers);
  `conduit` is Conduit itself (a vault locked, the agent stopped waiting). `by` is absent from older
  hosts and in chats saved before it; `linkId` is absent from older hosts (read every phone answer as
  another phone's). The same `by` is on `question_receipt`.
- `question_taken_down` (`id`): the question went away unanswered; the call did not run.
- `question_receipt`, new: a question with no row was answered.
  `{"type":"question_receipt","id":"<request id>","title":"Show a secret to an agent?","choice":"once"|"asset_in_chat"|"deny","note":<text or null>,"by":{...}}`.
  It comes in order, so it sits where the card stood. A phone that does not know it skips it.

The who-answered line and the receipt read the same on both apps:

| Answer | Line | Second line |
|---|---|---|
| Allow once, this computer | You allowed it here | |
| This asset, this computer | You allowed this asset for the chat here | |
| Deny, this computer | You denied it here | Your note: <note>, when there is one |
| Allow once, a phone | Allowed on <phone name> (with " with Face ID, Touch ID or the passcode" when `verified`) | |
| Deny, a phone | Denied on <phone name> | Your note: <note> |
| Conduit (`via` `conduit`), or `question_taken_down` | Conduit stopped waiting | The note, as Conduit wrote it, when there is one |
| No `by` (older chats) | You allowed it, You allowed this asset, You denied it | Your note: <note> |

On the phone the lines differ in two places, the phone's own view: an answer whose `by.linkId` is
the phone's own link reads "You allowed it here", "You allowed this asset for the chat here" or
"You denied it here", with no added words when `verified`; an answer
given at the computer (`window` or `notice`) names the computer: "Allowed on <host name>", "Allowed
this asset for the chat on <host name>", "Denied on <host name>". Every other line is as in the
table. A phone with no name reads as "a paired phone". A receipt reads "<head>: <title without its question
mark>", the head being Allowed once, Allowed for this asset, Denied, or Not answered when Conduit
answered; then the who-answered line. Vectors: `electron/services/remote/__vectors__/remote-approval-rows.json`
(`rows`: events and a `toolCallId`, then the row it opens on or null for the card; `answers` and
`receipts`: the words; `phoneAnswers`: the phone's own view, given `hostName` and `ownLinkId`). A phone that does not know `toolCallId` or `by` keeps showing its card and
plain rows; nothing breaks.

## Chat icons

The phone and the desktop draw each chat concept with the same shape, and no two concepts share one.
The desktop column is the semantic icon name in `design-system/icons/types.ts`, which every one of the six
icon packs draws in its own style. Phosphor is the default pack; the shape named in brackets is Lucide's,
which people can still pick. The phone column is
the SF Symbol, kept in `ConduitiOS/Features/Chats/ChatIcons.swift` (`ChatIcon`). Colours and sizes stay
each platform's own, and the phone may use a symbol's `.fill` form where its lists draw filled marks;
neither side adds a circle or badge the other lacks, except that the phone's Send and Stop draw the
round button the desktop draws around its arrow and square. A new chat concept gets a row here before
either app ships it. A dash means that side has no such control.

| Concept | Desktop (shape) | Phone (`ChatIcon`) | Notes |
|---|---|---|---|
| Claude, Codex | `EngineLogo` | `ProviderLogo` (`ClaudeLogo`, `CodexLogo` assets) | The model button and chip, the chat list rows and the new chat's provider switch; no large logo in the empty chat |
| Thinking | - | - | A plain muted line, no icon, no pulse; with no text it shows only while live |
| Memory note, memories line | `bookmark` (Bookmark) | `memory`: `bookmark` | The phone has no memory screens yet |
| Tool call | `tool` (Wrench) | none | On the desktop it leads the row; the phone's row starts with the command. The outcome trails it |
| Tool running | `loader`, spinning | `ProgressView` | The system spinner |
| Tool done | `circleCheck`, success colour | `toolDone`: `checkmark.circle.fill`, green | |
| Tool failed | `circleX`, danger colour | `toolFailed`: `xmark.circle.fill`, red | |
| Tool did not finish | `circleStop` (CircleStop), muted, with "Did not finish" | `toolCutOff`: `stop.circle`, muted | An empty square reads as an unchecked checkbox, so both apps circle it like the other outcomes |
| Tool did not run | `ban` | `toolRefused`: `nosign` | |
| Note | `infoCircle` | `note`: `info.circle` | |
| Error note | `alertCircle` | `errorNote`: `exclamationmark.circle.fill` | |
| Warning | `alertTriangle` | `warning`: `exclamationmark.triangle.fill` | Full auto, Max effort, what a rewind leaves done |
| Change note | `arrowsExchange` | `changeNote`: `arrow.left.arrow.right` | "Switched to Opus" and the like |
| Rewind, and its marker | `rewind` (History) | `rewind`: `clock.arrow.circlepath` | |
| Undo a memory | `undo` (Undo2) | `undo`: `arrow.uturn.backward` | |
| Copy | `copy` | `copy`: `doc.on.doc` | A message, a reply, a code block |
| More, message menu | `ellipsis` | `more`: `ellipsis` | |
| Picture | `photo` | `picture`: `photo` | |
| Pictures can show secrets | `shield` | `picturesShowSecrets`: `lock.shield` | The desktop's shield is plain, so the note does not read as the vault mark |
| Show, hide | `eye`, `eyeOff` | `show`, `hide`: `eye`, `eye.slash` | |
| Terminal session | `terminal` (SquareTerminal) | `terminal`: `apple.terminal` | |
| Remote desktop session | `desktop` (Monitor) | `remoteDesktop`: `display` | RDP and VNC |
| Web session | `globe` | `web`: `globe` | |
| Agent is using a session | - | - | The words, after the green state dot on the desktop |
| You have control | `keyboard` | - | The phone cannot take over |
| Question | `hand`, warning colour | `question`: `exclamationmark.shield`, attention colour | |
| Question: always asks | `hand`, danger colour | `question`, red | The vault mark is not used here |
| Question: show a secret | `eye` | `reveal`: `eye` | Wins over the two rows above |
| Allow once, always-ask action | - | `faceid` or `touchid` | The phone's biometry (`DeviceBiometry.symbol`) |
| Approval mode | - | `approvalMode`: `checkmark.shield` | The desktop's message box names the mode, as a tag when it is not Ask for changes. The phone's mode list adds `hand.raised` (Ask), `eye` (Ask for changes), `bolt.shield` (Full auto) |
| Can reach | `shieldLock` | `vault`: `lock.shield` | The app's vault mark on both. Phosphor draws it as a safe, Lucide and the phone as a shield with a lock |
| Memory off | `eyeOff` | - | |
| Picker opens | `chevronDown` | `picker`: `chevron.down` | |
| Send | `arrowUp` | `send`: `arrow.up.circle.fill` | |
| Stop | `playerStopFilled` | `stop`: `stop.circle.fill` | |
| Running | spinner | `ProgressView` | Over the message box and in the chat list; the desktop's header says Running in words |
| Needs you | `hand` | `needsYou`: `hand.raised` | |
| Paused | `pauseCircle` | `paused`: `pause.circle` | A paused chat, run or scheduled chat |
| Messages waiting | `clock` | `waiting`: `clock` | The head of the waiting list, over the message box; the shape of a scheduled run, which never stands there |
| Messages on hold | `pauseCircle` | `onHold`: `pause.circle` | The same head while the list is held; the shape of Paused |
| Paused by a locked vault | `lock` | `vaultLocked`: `lock.fill` | |
| Chat, Chats | `message` (MessageSquare) | `chat`, `chatFilled`: `bubble.left`, `bubble.left.fill` | |
| New chat | `compose` (SquarePen) | `newChat`: `square.and.pencil` | |
| Rename | `pencil` | `rename`: `pencil` | |
| Pin, Unpin | `pin`, `pinFilled` | `pin`, `unpin`: `pin`, `pin.fill` | |
| Archive, Unarchive | `archive`, `archiveRestore` | `archive`, `unarchive`: `archivebox`, `arrow.up.bin` | |
| Delete | `trash` | `delete`: `trash` | The phone cannot delete a chat |
| Scheduled chats | `calendar` | `scheduled`: `calendar` | |
| Scheduled run | `clock` | `scheduledRun`: `clock` | The mark on a run's row |
| Run now, continue | `playerPlay` | `runNow`: `play.fill` | |
| Empty chat | - | - | The start view has no icon: its heading names the provider |
| Host offline | `wifiOff` | `hostOffline`: `wifi.slash` | Shown on the phone only so far |
