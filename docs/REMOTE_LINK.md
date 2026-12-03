# The chat link between a phone and its host

Once a phone is paired (`docs/PAIRING.md`), it reaches the host's chats over the same link: it lists
and reads them, sends messages, starts new chats, and hears what changes. This page is the contract
for the phone side. The host side lives in `electron/services/remote/` (the session, the messages,
the requests) and `electron/ipc/remote-chats.ts` and `remote-links.ts` (the chats they reach and the
app's links).

A remote acts with the user's authority, so the host never gives it a way around the rules the user
meets at the desktop. Every request goes through the same code as the desktop's own screens: New chat
checks the provider, approval mode and vault reach the same way, a message reaches the chat as one
typed in the window, and what the agent then does is asked about, refused or allowed by the chat's
approval mode, the always-ask actions, the secret rule and the chat's vault reach exactly as for a
chat started at the desktop. The phone sees only the signed-in account's chats. Each request is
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
  their id (below). Watches end with their session.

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

Answers can come in a different order from the requests.

### Sent again after a drop

`chat.send` and `chat.start` act once per id. Sent again under the same id, in the same session or a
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

## Requests

### `host.info`

No arguments. Result:

```json
{"hostName":"Studio Mac","newChat":{"providers":["claude","codex"],"approvalMode":"ask_for_changes","vaults":[{"id":"<open vault id>","name":"Work"}]}}
```

`approvalMode` is the mode a new chat starts in unless the phone picks one: the mode used last on the
host. `vaults` are the vaults open now (trusted, or unlocked by the user) that a new chat can be
limited to.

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
  names what would be revealed, never its value. Questions are answered at the host; answering from
  the phone is a later version of this link.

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

### Not on this link

Taking over or handing back a session, typing into one, answering a question, rewinding, pictures,
deleting or archiving a chat, and creating or changing a scheduled chat are not requests of this
version; each is answered `unknown_request`. A remote never takes over a session by hand.

## What events carry

Events are the host's saved chat events (`electron/services/chats/chat-events.ts`), as saved:

- Every text is scrubbed of the open vaults' secret values and inline secrets are masked, so a
  password never reaches the phone.
- Reply text comes whole: the pieces of a reply arrive as one `text_delta` at each tool call and at
  the end of the turn, never character by character, so a secret is checked as a whole.
- Pictures are left out of `tool_result` events in this version.
- An event type the phone does not know is skipped, not an error: later hosts add types.
