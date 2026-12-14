# Memory

This is the data contract for agent memory. Desktop and iOS must follow it exactly. It sits beside
the knowledge base contract (`docs/KNOWLEDGE_BASE.md`) and reuses its rules for revisions,
conflicts and secrets. Every rule marked **[vectors]** has test cases in
`electron/services/memory/__vectors__/`. Both apps run those files in their unit tests, so a change
here means a change to the vectors and to both implementations.

Nothing here changes the vault schema. `schema_version` stays 10 and `sync_format` stays 1. A memory
is an ordinary `entries` row, and all of its data lives in existing columns and in top-level
`config` keys. Each top-level `config` key is its own synced register, so sync, backup, team sync,
conflicts and key rotation work without changes.

The iOS app does not list or edit memories. It must hide them (section 4), carry them through sync
untouched (section 9), and show the memory chat events of a paired computer's chats as the desktop
does (section 8). This document is what a later phone memory screen builds on.

## 1. The record

A memory is an `entries` row:

| Column | Value |
|---|---|
| `entry_type` | `document` |
| `name` | `Memory`, always |
| `notes` | empty |
| `folder_id`, `parent_entry_id` | `null` |
| `tags` | `[]` |

`name` and `notes` are fixed and neutral so that nothing about a memory sits outside the sealed
value. `config` holds these top-level keys:

| Key | Meaning |
|---|---|
| `memory` | Metadata object (below) |
| `memory_text` | The memory's text, sealed (section 3) |
| `memory_history` | Revisions, oldest first: `{ at, author, reason?, text }`, `text` sealed |
| `embedded` | Always `{}`. Hides the entry in apps that predate memory (section 4) |

`config.memory`:

| Field | Type | Notes |
|---|---|---|
| `v` | number | Always `1` |
| `about` | `'you' \| 'vault'` | `you`: about the person, only in a personal vault (their memory home). `vault`: about the vault it sits in |
| `author` | Editor | Who saved it first |
| `last_editor` | Editor with `at` | Who changed it last, and when |
| `reviewed_at` | string? | The newest revision time a person has kept (section 7) |

Editor: `{ kind: 'agent' | 'user', name?, person?, device?: 'desktop' | 'ios' }`. `name` is the
agent's display name (`Claude`, `Codex`). `person` is the account's name, set only in team vaults
(inside the sealed team row config). Timestamps are UTC ISO 8601 with milliseconds and a `Z` suffix,
as in the knowledge base contract, and compare as strings.

An app reads a memory only when `config.memory` has this shape: `about` is `you` or `vault`, `author`
and `last_editor` are editors, `last_editor.at` is a string, and `reviewed_at` is a string when
present. A memory in any other shape stays hidden (section 4) and untouched: it is not loaded, listed
or changed.

A memory that holds a secret keeps a ref, never the value: `!!value!!` becomes an embedded secret
nested under the memory (`parent_entry_id` = the memory's id), and the text keeps the ref, by the
knowledge base rules (sections 1.2, 2 and 3 there). Deleting a memory deletes its secrets (KB 1.4).
A ref in a memory points only to entries of the memory's own vault.

## 2. The text [vectors: `text.json`]

A memory's text is one line of at most 300 characters, counted in Unicode code points (an emoji is
one). A line break is CR, LF, U+2028 or U+2029. A text with nothing but white space is empty. A text
that breaks a rule is refused, never cut. The rule applies after `!!value!!` is converted.

## 3. Sealing [vectors: `seal.json`]

`config.memory_text` and every revision's `text` are sealed with a key derived from the vault's key,
bound to the memory's entry id, in personal and team vaults alike. Nothing else of the memory is
sealed. The vault file and the team row never hold the text in plain form.

- **Which vault key.** The same key that opens `password_encrypted` in that vault. Personal vault:
  the vault's current key (the key of its current sync epoch). Team vault: the team vault's
  encryption key (the VEK). The phone already holds both to open passwords. No new stored key,
  wrapping or server call.
- **Memory text key.** HKDF-SHA256 with the vault key as input key material, an empty salt, info
  `conduit-memory-text-v1` (UTF-8) and 32 bytes of output. The vault key itself never seals memory
  text, so no other value of the vault (a password, a team row's config) opens as a memory.
- **Format.** AES-256-GCM under the memory text key, a random 12-byte nonce, over the UTF-8 text,
  with the associated data `conduit-memory-text-v1:` followed by the memory's entry id (UTF-8, the id
  exactly as stored in `entries.id`). The sealed value is `m1:` followed by the base64 of
  `nonce (12) + ciphertext + tag (16)`. A value without the `m1:` prefix, one shorter than 28 bytes
  after it, or one the key does not open for this entry id, is unreadable. A text copied into another
  memory does not open there.
- **Team rows.** A team vault's row stores `config_encrypted`: base64 of `nonce + ciphertext + tag`
  under the VEK itself, no prefix and no associated data, over the JSON of the entry's whole config.
  Inside it `memory_text` and each revision's `text` are sealed as above with the VEK and the row's
  entry id. A reader opens the row config first, then the texts. Name, notes and the other columns
  stay as for any team entry.
- **Seal once.** A text is sealed when it is written and the sealed value is copied from then on. An
  unchanged text, a read, a sync or a conflict resolution never makes a new sealed value, so two
  devices never write different bytes for the same text. A revision whose text equals the current
  text shares its sealed value.
- **Older keys.** A master password change moves a synced vault to a new key epoch. Only the device
  that changes the password seals its memories again (as ordinary edits that sync). Every other
  device keeps the old values and opens them with the vault's key ring: the current key first, then
  each older epoch key it holds (each one through its own memory text key). A value no key of the
  ring opens is unreadable. An app skips an unreadable memory, counts it, and never deletes it. An
  unsynced vault, and a team key rotation, seal again inside their own re-encryption; a memory the
  old key does not open is left as it is and never stops the re-encryption.
- **Moves.** A memory moved to another vault is a new entry: its text is opened and sealed again with
  the target vault's key and the new entry id.
- **Opening is never silent.** A value that cannot be opened is an error, never an empty text.

Test keys in the vectors are public and protect nothing.

## 4. Hiding [vectors: `hidden.json`]

KB contract 1.3 hides an entry whose `config.kb` or `config.embedded` holds a JSON object. A memory
always carries `embedded: {}`, so every app since desktop 0.18.1 and iOS 1.1.1 hides it with no
change: it is left out of the tree, folder lists, counts, favorites, recents, search, credential
pickers and credential lists, Home, and agent entry tools.

Apps with memory also hide an entry whose `config.memory` holds a JSON object, so the hide does not
depend on the `embedded` marker. An embedded secret is a credential whose `config.embedded` holds an
object: a document with `embedded` is not one, and a credential with a `memory` key is not a memory.
A document with `config.memory` is never read as a knowledge article or an embedded secret. Lookups
by id still find a memory; only the memory module reads or writes one.

The new rule never shows a memory that an older rule hid: it only hides more.

## 5. Conflicts [vectors: `autoresolve.json`]

One entry per memory, so two devices that change different memories never conflict. A memory changed
on two devices at once conflicts on `config.memory`, `config.memory_text` and `config.memory_history`.
Apps settle all three themselves right after a merge, by writing one value over every conflicting
version, chosen only from the versions, so two devices that resolve at the same time write the same
value:

- **`config.memory`:** the KB 5.1 rule: the version whose `last_editor.at` is greatest; on a tie, the
  one whose `JSON.stringify` text is greater. Its `reviewed_at` becomes the greatest `reviewed_at` of
  all versions.
- **`config.memory_text`:** the sealed value, copied as is, whose newest revision in any version's
  history is newest. A tie, or a value with no revision: the greater string. Nothing is sealed again.
- **`config.memory_history`:** every revision of every version without duplicates (same `at` and same
  sealed `text`), sorted by `at` and then sealed `text` (string order), then built up with the append
  rule of section 7, using the merged `reviewed_at`.

The losing text is not lost: every save appends its own revision, so it stays in the history.

An app that holds the key ring also treats two revisions with the same `at` and the same opened text
as one (a re-seal after a password change), keeping the greater sealed value. That rule needs the
keys, so it is tested in each app and not in the vectors.

Versions that are not valid JSON of the right shape are left for the user.

## 6. What a chat loads [vectors: `load.json`]

Only desktop loads memories into a chat. The rule is here so a later phone screen orders memories
the same way.

- **Which.** The kept memories, opened, of the vaults the chat reaches, plus the `about: 'you'`
  memories of the memory home. A saved secret value of the memory's vault found in an opened text
  is shown as that entry's ref or name, never the value. Left out: team memories waiting for review (section 7), vaults that
  are locked or cannot be read (counted), and memories no key opens (counted).
- **Order.** Most used first, then newest change (`last_editor.at`, newest first), then id.
- **Cap.** Memories are added in that order while their texts total at most 4000 characters (code
  points). The cut stops at the first memory that does not fit. The rest are left out and counted.
- **Uses** are counted on one computer only, as memory ids and counts beside its saved chats, never in
  a vault and never with text. A phone has no uses and orders by newest change.
- **Stale.** A memory is stale when 180 days or more have passed since the later of its last change
  and its last use.

## 7. Review and Undo [vectors: `revisions.json`]

Revisions follow KB contract section 5 on `config.memory` and `config.memory_history`, comparing and
sorting sealed revisions without opening them: every save appends the new sealed text; the list keeps
the newest 20 revisions plus the baseline; an **unseen agent edit** is `last_editor.kind = 'agent'`
and `reviewed_at` missing or earlier than `last_editor.at`; the **baseline** is the newest revision at
or before `reviewed_at` (or the newest user revision when there is none); **Keep** sets `reviewed_at`
to the newest revision's `at`; **Undo** restores the baseline's text as a new user revision with
reason `Undo agent edits` and sets `reviewed_at` to its time.

- A memory in a personal vault, and a memory a person saves in a team vault, is written with
  `reviewed_at` set to the save time: nothing waits for review.
- An agent's new or changed memory in a team vault waits for a person. A new one is loaded into no
  chat. For a changed one, chats load its last kept text (the baseline) until a person keeps the
  change.
- Undo of a note needs no approval and works after a restart, because the note holds what it needs. If
  the memory changed since the note (`last_editor.at` differs), Undo refuses.

## 8. Chat events [vectors: `events.json`]

The desktop adds these event types to a chat's saved events. They reach a phone over the remote link
as every saved event does (`docs/REMOTE_LINK.md`, What events carry), scrubbed of secret values:

```
{ type: 'memories_loaded', count, locked, unreadable, leftOut?, unreadVaults?, failed? }
{ type: 'memory_changed', id, change }     change.action: 'saved' | 'edited' | 'forgotten' | 'tidied'
{ type: 'memory_undone', id }
{ type: 'memory_kept', id }
{ type: 'memory_off' }
{ type: 'memory_home_offered', id }
{ type: 'memory_home_answered', id, answer }   answer: 'declined' | 'created'
```

`memories_loaded` is the line above the first message ("12 memories loaded"). `memory_changed` is a
note with Undo; `memory_undone` marks the note with that `id` as undone, and `memory_kept` marks a
team memory's note as kept (section 7). `memory_off` says the chat was started with memory off.
`memory_home_offered` is the card that offers a small personal vault for memories about the user, and
`memory_home_answered` answers the card with that `id`. A change holds the vault's
id and name, the memory id, the text as the agent wrote it (opened, scrubbed of secret values, with
plaintext `!!value!!` spans shown as `[SECRET_n]`) and what Undo needs: a forget also holds the
memory's `last_editor` and `reviewed_at`, and `masked: true` when its text held a plaintext span (Undo
then refuses). `unreadVaults` counts vaults in reach that could not be read at all, apart from locked ones.

**The phone shows them as the desktop does.** The host sends all seven types over the remote link
and the phone folds each into the same message, mark or flag: the loaded line, the notes with Undo
and Keep, and the offer card. It answers with `memory.undo`, `memory.keep` and
`memory.offer_decline` (`docs/REMOTE_LINK.md`, What events carry), which go through the desktop's
own Undo, Keep and Not now. An event type an app does not know adds nothing to its transcript and
raises no error.

## 9. Older apps

- **Desktop 0.18.1 or later and iOS 1.1.1 or later** hide a memory (section 4), keep it through
  sync, backup and conflict handling like any entry, and never read its sealed fields. A memory
  changed on a new desktop reaches an older app untouched, and the older app's edits to other entries
  do not change it.
- **Desktop 0.18.0 and iOS 1.1.0** predate the knowledge base: they show a memory as an empty
  document named "Memory", as they show articles (KB contract section 10). They never open its text.
- A master password change in an app that knows nothing of memory (any app before this one) starts a
  new key epoch and leaves memory text sealed under the old key. Apps with memory open it through
  the key ring (section 3) and seal it again only when a person next changes that memory.
- No app before memory writes `memory`, `memory_text` or `memory_history`, so an older app cannot
  corrupt one. An app that edits an entry rewrites its whole `config`: it must keep every key it does
  not know.

## 10. Running the vectors

Each vector file is `{ format, module, notes, cases }`. A case has a `name`, an `input`, and an
`expect` (some also an `fn` that picks the rule). The desktop runs them in
`electron/services/memory/__tests__/contract-vectors.test.ts`. The iOS app copies them with
`scripts/memory-vectors.sh` (files arrive as `memory-<name>.json`) and runs the ones its features
need; the hide vectors are the first.

| File | Rule |
|---|---|
| `hidden.json` | Section 4 |
| `seal.json` | Section 3 |
| `text.json` | Section 2 |
| `autoresolve.json` | Section 5 |
| `revisions.json` | Section 7 |
| `load.json` | Section 6 |
| `events.json` | Section 8 |
