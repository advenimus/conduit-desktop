# The chat link between a phone and its host

Once a phone is paired (`docs/PAIRING.md`), it reaches the host's chats over the same link: it lists
and reads them, sends messages, starts new chats, answers the questions agents ask, and hears what
changes. This page is the contract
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
  the watches of open sessions end. Pairings are kept, and are served again as soon as the plan is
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
| `refused` | The host refuses it now (signed out there, too many watches) |
| `failed` | The chat refused or could not do it; `message` says why, as the desktop would |
| `already_answered` | The question is no longer waiting: answered at the host or on another device, or its agent stopped waiting. Show "Already answered" |
| `expired` | The offer to answer is past its time, or the host does not know it (it restarted). Fetch the question again with `question.get` |
| `not_verified` | An always-ask question was allowed without saying how the user confirmed it (below) |
| `needs_unlock` | `chat.start` while the host needs an unlock (Host states, below) |
| `plan_needed` | The account's plan does not include pairing now: show the plan sheet (Host states, below) |

Answers can come in a different order from the requests.

### Sent again after a drop

`chat.send`, `chat.start` and `question.answer` act once per id. Sent again under the same id, in the same session or a
later one, they are not acted on twice: the host answers with the first answer (the host remembers
the last 200 such ids per link while it runs). A retry after a refusal needs a new id. Reads are read
again.

### Pushes (host to phone)

```json
{"v":1,"t":"chats.changed"}
{"v":1,"t":"chat.event","chatId":"<chat>","index":<n>,"event":{...}}
```

- `chats.changed`: a chat started, stopped, asks something or got an answer; the phone lists again.
  Changes that come together are told once.
- `chat.event`: an event of a watched chat, numbered by its place in the chat (0 is the first).
- `host.changed`: a vault opened or locked on the host, so what `host.info` and `host.summary` say
  may have changed; the phone asks again. Changes that come together are told once.

```json
{"v":1,"t":"host.changed"}
```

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
     "detail":{"type":"tool_call","tool":"terminal_execute","tool_class":"act","target":"web-01","summary":"systemctl restart nginx"}}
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
  names what would be revealed, never its value. Each question also carries `call` and `offer`, which
  bind an answer to it (Answering a question, below):

```json
{"requestId":"…","kind":"always_ask","choices":["once","deny"],"…":"…",
 "call":"<43 characters>","offer":{"id":"<22 characters>","expiresInMs":120000}}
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

### `chat.start`

Arguments: `provider` (`claude` or `codex`), optional `approvalMode` (`ask`, `ask_for_changes`,
`full_auto`; default `host.info`'s), optional `reach` (`"all"`, or a list of open vault ids from
`host.info`; default every open vault, including vaults opened later), and `text`, the first message.
These are checked as the desktop's New chat checks them; any other argument is ignored. The chosen
mode becomes the one used last. Answers `{"chatId":"…"}` once the first message was taken; when it
could not be sent the new chat is closed and the answer says why.

### `question.get`

Arguments: `requestId`. Result: that one question, as in `needsYou`, with a fresh `offer`. The phone
fetches it when it opens a question from a notification, and right before it asks for Face ID on an
always-ask question. A question no longer waiting, or one the account cannot see, is answered
`already_answered`.

### `question.answer`

Arguments:

```json
{"requestId":"…","call":"<as shown>","offer":"<offer.id>","choice":"once","note":"…","verified":"biometry"}
```

- `choice` is one of the question's `choices`: `once`, `asset_in_chat` (normal questions of a chat) or
  `deny`. `note` goes with `deny` only, as at the desktop (trimmed, at most 500 characters).
- `verified` is `biometry` (Face ID or Touch ID) or `passcode`, or left out. It is required to allow an
  always-ask question (`kind` `always_ask`, any choice but `deny`).
- Answers `{}` once the answer reached the question. The agent goes on; the phone hears `chats.changed`.

See Answering a question below for what the host checks.

### Not on this link

Taking over or handing back a session, typing into one, rewinding, pictures,
deleting or archiving a chat, and creating or changing a scheduled chat are not requests of this
version; each is answered `unknown_request`. A remote never takes over a session by hand.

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
secret, typing a secret outside its own asset, creating or changing a scheduled chat) need Face ID, or
the phone's passcode, each time.

### What binds an answer

Every question the host shows the phone, in `chats.list` or `question.get`, carries:

- `call`: a tag of the exact question as it was asked: its id, kind, choices, vault, chat, mode, agent
  name and the full details of the call (before scrubbing). It is an HMAC-SHA256 with a key made at
  random each time the app starts that never leaves the host, so it tells nothing about what it binds,
  and a tag from before a restart no longer matches.
- `offer`: an offer to answer, made by this link. `id` is random; `expiresInMs` is how long it lasts
  from when the host made it: 10 minutes for a normal question, 2 minutes for an always-ask one. The
  phone counts it from when the answer arrived, on its own clock. Each listing makes a new offer; an
  earlier one stays good until it expires. The host keeps the latest 512 offers per link, in memory
  only.

### What the host checks, in order

1. The phone's account is the one signed in at the host (`refused` otherwise).
2. The offer is one this link made and it has not expired, by the host's clock (`expired`). An offer
   another phone's link made is unknown here.
3. The offer was made for this `requestId` and this `call` (`refused`).
4. For an always-ask question allowed with any choice but `deny`: `verified` is given (`not_verified`).
5. The question is still waiting under that id, the account can see it, and its tag now is `call`
   (`already_answered` when it is gone, `refused` when the tag differs).
6. Then the desktop's own answer path: the choice must be one the question offers (`bad_request`
   otherwise), and the first answer from any screen or device wins (`already_answered` for the later
   one).

Each answer, taken or refused, is written to the host's action log under the phone's name, with the
choice when it was taken (Settings, Agent activity: "Allowed once", "Denied by you"). The asking
agent's own record says what allowed it, as for an answer at the desktop.

### What the host enforces and what it trusts the phone for

The host enforces: the link (only the paired phone's keys open a session, and every message is
encrypted and in order), the account, the question id, the exact call, the offer's expiry, that an
offer is used only on the link that got it, that always-ask answers come with `verified`, the choices
the question offers, and the first answer wins.

The host cannot see the phone's screen or its Face ID. It trusts the paired phone's app that:

- it asked Face ID, or the passcode when Face ID failed or is not set up, after the user chose to
  allow an always-ask question and before it sent the answer, and only then sent `verified`;
- it showed the user the question it got with that offer, unchanged;
- it fetched the question with `question.get` right before asking for Face ID, so the 2 minute window
  covers the Face ID prompt and not time the question sat on screen.

So anyone holding the phone unlocked who knows its passcode can allow anything from it (accepted risk
AR9 in the plan), and a phone app changed to skip Face ID would not be caught by the host. What the
host's checks rule out: an answer applied to another question or call than the one shown, an answer
kept and sent later than the offer allows, an always-ask question allowed with no confirmation claimed,
and the same answer acted on twice.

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
  the end of the turn, never character by character, so a secret is checked as a whole.
- Pictures are left out of `tool_result` events in this version.
- An event type the phone does not know is skipped, not an error: later hosts add types.
