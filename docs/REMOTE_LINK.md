# The chat link between a phone and its host

Once a phone is paired (`docs/PAIRING.md`), it reaches the host's chats over the same link: it lists
and reads them, sends messages, starts new chats, answers the questions agents ask, rewinds a chat,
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
desktop's Once, This asset in this chat and Deny, and the first answer wins from any screen or device.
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
take at least 16 MiB from the host.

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

| Code | Meaning |
|---|---|
| `bad_request` | The arguments are not well formed |
| `unknown_request` | The host does not take that request |
| `unsupported_version` | Another protocol version |
| `not_found` | No such chat, or not one of this account's |
| `refused` | The host refuses it now (signed out there, too many watches), or it is done only at the host (creating or changing a scheduled chat) |
| `failed` | The chat refused or could not do it; `message` says why, as the desktop would |
| `already_answered` | The question is no longer waiting: answered at the host or on another device, or its agent stopped waiting. Show "Already answered" |
| `expired` | The offer to answer is past its time, or the host does not know it (it restarted). Fetch the question again with `question.get` |
| `not_verified` | An always-ask question was allowed without a good signature by the phone's approval key over that offer, or by a phone paired without one (below) |
| `needs_unlock` | `chat.start` while the host needs an unlock (Host states, below) |
| `plan_needed` | The account's plan does not include pairing now: show the plan sheet (Host states, below) |

Answers can come in a different order from the requests.

### Sent again after a drop

`chat.send`, `chat.start`, `question.answer`, `chat.rewind`, `scheduled.set_paused` and `scheduled.run_now` act once per id. Sent again under the same id, in the same session or a
later one, they are not acted on twice: the host answers with the first answer (the host remembers
the last 200 such ids per link while it runs). A retry after a refusal needs a new id. Reads are read
again.

### Pushes (host to phone)

```json
{"v":1,"t":"chats.changed"}
{"v":1,"t":"chat.event","chatId":"<chat>","index":<n>,"event":{...}}
{"v":1,"t":"session.picture","chatId":"<chat>","sessionId":"<session>","picture":{...}}
{"v":1,"t":"session.picture","chatId":"<chat>","sessionId":"<session>","ended":true}
```

- `chats.changed`: a chat started, stopped, asks something, got an answer or was rewound, or a
  scheduled chat changed, started a run or started or stopped waiting; the phone lists again (and
  asks `scheduled.list` again while it shows Scheduled). Changes that come together are told once.
- `chat.event`: an event of a watched chat, numbered by its place in the chat (0 is the first).
- `session.picture`: a picture of a watched session (`session.watch`, below), or that the session
  left the chat and is no longer watched.
- `host.changed`: a vault opened or locked on the host, so what `host.info` and `host.summary` say
  may have changed; the phone asks again. Changes that come together are told once.

```json
{"v":1,"t":"host.changed"}
```

## Pushes to the phone

When the phone is away the host cannot tell it anything over the link, so the server pushes to it
(APNs). A push only ever shows one of three fixed texts, and names no host, chat or work:

| Push | Text | When the host asks for it (`push_send`) |
|---|---|---|
| `needs` | Your agent needs you | A question starts waiting at the host (any chat or an external agent) |
| `answered` | Your agent needs you, quietly | A question it told is answered, anywhere |
| `replied` | Your agent replied | A turn ends in a chat after a message the phone sent or a chat it started |
| `done` | Your agent is done | A scheduled chat's run finishes its reply (once per run; later turns in that chat push like any chat's) |

The host asks only while it serves paired phones of the signed-in account on a plan with pairing.
The server sends to each phone paired to that host that registered a device token and wants that
kind (`pairing_push_register`, below); an `answered` push goes to the phones that want `needs`.

What a push carries besides the text: `aps.mutable-content` (the phone's service extension runs for
every push), `aps.category` `conduit.agent` on a question (press and hold), and
`{"conduit":{"v":1,"k":"needs"|"answered"|"replied"|"done","h":"<host id>","r":"<request id>"|"c":"<chat id>"}}`.
A question's pushes share one `apns-collapse-id`, and a chat's replies share another, so a later push
takes the earlier one's place. An `answered` push is sent at priority 5, with no sound and the
`passive` interruption level.

On the phone:

- **Whatever the push says**, the service extension shows only the fixed text of its kind. For an
  `answered` push it removes that question's other notifications, and every earlier `answered` one.
  Where the build holds Apple's notification filtering entitlement it shows the `answered` push not
  at all; without it the push replaces the question's notification quietly, in place.
- **Press and hold** on a question's notification fetches it from the host the push came from, afresh
  each time, as a lookup (`docs/RELAY.md`, Lookups) with that pairing's lookup credential:
  `question.get`, which on a lookup session answers the question without its `call` or `offer`, so a
  lookup can never answer it. A question no longer waiting shows "Already answered". A lookup session
  takes no other request (`refused`). Whether a locked phone shows this follows the phone's own
  Show Previews setting.
- **Under the question it read**, press and hold offers buttons: a normal question its own Once and
  Deny, and Open chat (Open Conduit for a question outside a chat); an always-ask question only Open
  chat, since allowing it needs the signed proof Face ID or Touch ID gives in the app (The approval key,
  `docs/PAIRING.md`); a question no longer waiting, nothing. Once and Deny ask a locked phone to
  unlock first. The app answers them, never the extension: its own link to that host (joined for it
  even while Chats is closed) fetches the question afresh with `question.get` and answers with its
  `call` and that fresh `offer`, as a tap in Chats would. Deny from a notification has no note.
- **A tap** opens Chats on the question's chat (asked of the host with `question.get` on the app's own
  link), on the host for a question outside a chat or one no longer waiting, and on the chat for a
  reply or a finished run.
- Before the phone's first unlock after a restart the extensions cannot read the pairing keys, so a
  push shows its text and fetches nothing.

`pairing_push_register(p_id, p_device_token, p_kinds)`: the phone's own session, for each of its
active pairings, at sign-in, after pairing and when its notification settings change. `p_device_token`
is the APNs device token in hex (null stops pushes for that pairing); `p_kinds` lists the wanted
kinds of `needs`, `replied` and `done`. A device token belongs to one account: registering it ends the
pushes other accounts had on it. Answers `{"lookup":{"credential":"…","expires_at":"<iso>"}}`
(`lookup` null where the server signs none). `P0002` means the server no longer has that pairing.

## Requests

### `host.info`

No arguments. Result:

```json
{"hostName":"Studio Mac","needsUnlock":false,"lockedVaults":[],
 "newChat":{"providers":["claude","codex"],"approvalMode":"ask_for_changes","vaults":[{"id":"<open vault id>","name":"Work"}]}}
```

`needsUnlock` and `lockedVaults` are the host's state (Host states, below).

`approvalMode` is the mode a new chat starts in unless the phone picks one: the mode used last on the
host. `vaults` are the vaults open now (trusted, or unlocked by the user) that a new chat can be
limited to.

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
     "pinned":false,"archived":false,"activity":"needs_you","questions":1,"scheduleId":null,"ranLate":false}
  ],
  "needsYou": [
    {"requestId":"…","kind":"normal","choices":["once","asset_in_chat","deny"],"vault":{"id":"…","name":"Work"},
     "agentName":"Claude","selfDeclared":false,"chat":{"id":"…","name":"Check the backups"},"mode":"ask_for_changes",
     "detail":{"type":"tool_call","tool":"terminal_execute","tool_class":"act","target":"web-01","summary":"systemctl restart nginx","summary_cut":false}}
  ]
}
```

- Chats are newest activity first. `activity` is `needs_you` (a question waits in it), `running` (a
  reply is in flight), `paused` (a restart or a vault lock stopped it; it waits for a message to carry
  on) or `idle`. The phone groups them as the desktop does: Working now is everything not `idle` and
  not archived (needs you first), then Pinned, Today, Yesterday, Earlier by `updatedAt` in the phone's
  own time, then Archived. Scheduled is the chats with a `scheduleId` (runs of that scheduled chat).
- `needsYou` is every question waiting on the user, from this account's chats and from external
  agents (`chat` null, `selfDeclared` true: the program named itself). Every text in it is scrubbed of
  the open vaults' secret values. `detail.type` is `tool_call`, `reveal` or `type_secret`; a reveal
  names what would be revealed, never its value. The detail is the host's question detail as is: a
  `tool_call` has `target`, `summary` and `summary_cut` (shown above); a `reveal` has `secret_kind` (`credential` or
  `secret`), `target_name`, `owner_name` (the asset a secret is kept with, or null) and `purpose`; a
  `type_secret` has `secrets` (each with `target_name`, `owner_name` and `part`) and `destination`
  (`name`, `kind`, `connection_type`, `address`). `summary` is the whole command, text or address,
  never cut. `summary_cut` is true when it is longer than 300 characters (absent from older hosts:
  read it as false). A view that shows only part of `summary` (a list row, a notification) says the
  rest is in the question, and Allow once is offered only where the whole summary can be read. Show
  C0 control characters other than line break and tab, DEL, and the bidirectional controls U+202A to
  U+202E and U+2066 to U+2069 as visible escapes (`\x1B`, `\u202E`), as the desktop does. Each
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

### `chat.watch` and `chat.unwatch`

Arguments: `chatId`, and for `chat.watch` `from` (an index). The answer is `{"total":<n>}`; then every
event from `from` to `total` comes as a `chat.event` push, then each new one as it is saved, in order
and once. `from` may be at most `total`, and at most 200 behind it (read first, then watch from the
end). Up to 4 chats are watched at once per session; watching a chat again replaces its watch.
`chat.unwatch` answers `{}`.

### `chat.send`

Arguments: `chatId`, `text`. A chat open on the host gets the message as one typed in its window. A
saved chat that is not open (after a restart, or paused) continues with it, as Continue does at the
desktop. Answers `{}` once the chat took it; the reply comes as events.

### `chat.stop`

Argument: `chatId`. Stops the reply running in the chat, as the desktop's Stop does. The chat ends
the reply as done: the host saves a `turn_ended` event with outcome `done`, then a `notice` event
with the text `Stopped.`, and the chat takes the next message as usual. Answers `{}` once the stop
was asked, also when no reply was running or the chat is not open on the host (nothing happens
then). A host that does not know `chat.stop` answers `unknown_request`; the phone hides its Stop
button on that answer. Stopping is safe to send again, so it is not remembered per id.

### `chat.start`

Arguments: `provider` (`claude` or `codex`), optional `approvalMode` (`ask`, `ask_for_changes`,
`full_auto`; default `host.info`'s), optional `reach` (`"all"`, or a list of open vault ids from
`host.info`; default every open vault, including vaults opened later), and `text`, the first message.
These are checked as the desktop's New chat checks them; any other argument is ignored. The chat
runs on the model and effort the host sets for new chats on that provider (Settings, AI, New chats;
the provider's own defaults when none are set). The chosen mode becomes the one used last. Answers `{"chatId":"…"}` once the first message was taken; when it
could not be sent the new chat is closed and the answer says why.

### `question.get`

Arguments: `requestId`. Result: that one question, as in `needsYou`, with a fresh `offer`. The phone
fetches it when it opens a question from a notification, and right before it asks for Face ID or Touch ID on an
always-ask question. A question no longer waiting, or one the account cannot see, is answered
`already_answered`.

### `question.answer`

Arguments:

```json
{"requestId":"…","call":"<as shown>","offer":"<offer.id>","choice":"once","note":"…","sig":"<86 characters>"}
```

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
open. The message is named by the `id` of its `user_message` event; a provider that cannot rewind
leaves it out. A chat can be rewound while it is open at the host (`live`) and no reply is in flight
(`running` false); otherwise the answer is `failed` with the desktop's words.

`chat.rewind_plan` takes `chatId` and `messageId` and answers what the desktop's confirm step shows,
every text scrubbed of the open vaults' secret values:

```json
{"text":"<the message, which the phone puts back in its box>","messages":2,
 "staysDone":[{"id":"…","tool":"terminal_execute","target":"web-01","summary":"systemctl restart nginx","outcome":"done"}],
 "sessions":[{"id":"…","name":"web-01"}]}
```

`messages` is how many of the user's messages are hidden, this one included. `staysDone` lists every
call after that point that may have changed something (`outcome` `running` or `cut_off`: it may not
have finished). `sessions` are the sessions opened after that point that are still open.

`chat.rewind` takes `chatId`, `messageId` and optional `closeSessions` (default `false`: the sessions
stay open, as at the desktop unless the user ticks "Also close the sessions opened after this
point"). Answers `{}` once the chat went back; the phone hears the `rewound` event.

### `chat.picture`

Pictures a tool returned (screenshots an agent took) come in `tool_result` events without their data
(What events carry, below). The phone asks for one while it shows it: arguments `chatId`, `index` (the
event's place in the chat) and `image` (the picture's place in the event's `images`, default 0).
Result: `{"kind":"image","mediaType":"image/png","data":"<base64>"}`, or
`{"kind":"removed","reason":"expired"}` for one dropped after 30 days or `"gone"` for one deleted or
unreadable. The host reads it from its encrypted file on each request and keeps no copy for the
phone. A picture over 12 MiB of base64 is answered `failed`. The phone shows it only on screen: it
never saves or shares it, and drops it when it leaves the screen.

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
and optional `maxWidth` (320 to 2048 pixels, default 1024) and answers `{}` (`not_found` for a session
the chat does not own). The host then takes a picture from the session at once and every 2 seconds,
one at a time, and pushes it only when it changed:

```json
{"kind":"image","mediaType":"image/jpeg","data":"<base64>","width":1024,"height":640}
{"kind":"text","lines":["$ systemctl status nginx","…"]}
```

A screen or page comes as a JPEG no wider than `maxWidth`; a terminal comes as the last 24 lines of
its screen as text, scrubbed of the open vaults' secret values with inline secrets masked. A session
with no picture yet sends nothing until it has one. When the session leaves the chat (it closed, or
the user took it over) the host pushes `ended` once and stops. `session.unwatch` takes `sessionId` and
answers `{}`; the phone sends it as soon as the card leaves the screen. Up to 3 sessions are watched at
once per session of the link; watching one again replaces its watch (and its width). Every watch ends
with the link's session. The host keeps nothing of a picture but a digest of the last one sent. The
phone never saves or shares a picture.

### `scheduled.list`

No arguments. The signed-in account's scheduled chats, oldest first:

```json
{"scheduled":[{"id":"…","name":"Nightly backup check","instructions":"Check the backups on nas-01.",
  "provider":"claude","model":null,"approvalMode":"ask_for_changes",
  "reach":{"kind":"chosen","vaults":[{"id":"…","name":"Work"}]},
  "timing":{"kind":"daily","hour":9,"minute":0},"paused":false,"createdAt":<ms>,
  "nextRunAt":<ms or null while paused>,"waiting":null,"lastRunChatId":"…"}]}
```

`name` and `instructions` are scrubbed of the open vaults' secret values. `timing` is as the desktop
keeps it (`daily`, `weekly`, `monthly` with `hour` and `minute`, `weekday` or `day`; `hours` with
`every` and `from`). `waiting` says what a due run waits on: `{"on":"vaults","vaults":[…]}`,
`{"on":"any_vault"}`, `{"on":"previous_run","chatId":"…"}` or `{"on":"plan"}` (the plan does not run
scheduled chats). A scheduled chat's runs are the chats in `chats.list` whose `scheduleId` is its `id`.

### `scheduled.set_paused`

Arguments `id`, `paused` (`true` to pause, `false` to resume). Answers `{"scheduled":{…}}` as listed.
Resuming skips the run times it was paused for, as at the desktop. `not_found` for a scheduled chat
that is not the account's.

### `scheduled.run_now`

Argument `id`. Starts a run at once, paused or not, as Run now does at the desktop, and answers
`{"chatId":"…"}`, the run's chat. It is refused (`failed`, with the desktop's words) when the plan
does not run scheduled chats (Pro and Team do), or when a vault it reaches is not open. The run then
runs like any run: in the scheduled chat's own approval mode, waiting on the user when it needs them.

### Done only at the host

`scheduled.create`, `scheduled.update` and `scheduled.delete` are answered `refused` ("Set up, change
or delete scheduled chats on the computer itself."): a scheduled chat is set up and changed only at
the host, and an agent's suggestion to make one is always asked there.

### Not on this link

Taking over or handing back a session, typing into one, switching back to a hidden part, deleting or
archiving a chat are not requests of this version; each is answered `unknown_request`. A remote never
takes over a session by hand.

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

- the phone shows the host's chats paused, with a banner ("<host> needs an unlock at the computer"),
  and turns New chat off;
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

Normal questions take one tap on the phone. Always-ask questions (deleting an entry, revealing a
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
  by the next reply text, tool call or turn end. A phone that does not know `thinking_delta` skips it
  and still shows the Thinking row from the `thinking` event.
- A `tool_result` event's `images` name each picture without its data: `{"kind":"image","mediaType":"image/png"}`
  or `{"kind":"removed","reason":"expired"}`. The phone asks for the data with `chat.picture` while it
  shows the picture. A picture can show anything that was on the screen it was taken of, secrets
  included: pictures are not scrubbed.
- An event type the phone does not know is skipped, not an error: later hosts add types. The memory
  events (the seven types in `docs/MEMORY_CONTRACT.md` section 8, which lists them) are skipped this
  way until the phone has memory screens.
