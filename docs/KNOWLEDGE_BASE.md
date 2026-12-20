# Knowledge Base and Secret Chips

This is the data contract for the asset knowledge base (KB) and secret chips. Desktop and iOS must
follow it exactly. Every rule marked **[vectors]** has test cases in
`electron/services/knowledge/__vectors__/`. Both apps run those files in their unit tests, so a
change here means a change to the vectors and to both implementations.

Nothing here changes the vault schema. `schema_version` stays 10 and `sync_format` stays 1. Every
record is an ordinary `entries` row, and all new data lives in existing columns or in top-level
`config` keys. Each top-level `config` key is its own synced register, so sync, backup, team sync,
conflicts and key rotation work without changes.

## 1. Records

### 1.1 KB article

An article is an `entries` row with `entry_type = 'document'` and a `config.kb` object.

| Column / key | Meaning |
|---|---|
| `name` | Article title |
| `tags` | Article tags (used for vault-scope matching, section 4) |
| `config.content` | Markdown body |
| `config.kb` | Metadata object (below) |
| `config.kb_history` | Revision array (section 5) |

Placement depends on scope:

| `kb.scope` | `parent_entry_id` | `folder_id` |
|---|---|---|
| `asset` | the asset's id | `null` |
| `folder` | `null` | the folder's id |
| `vault` | `null` | `null` |

`config.kb` fields:

| Field | Type | Notes |
|---|---|---|
| `v` | number | Always `1` |
| `scope` | `'asset' \| 'folder' \| 'vault'` | |
| `kind` | `'overview' \| 'facts' \| 'procedure' \| 'troubleshooting' \| 'contact' \| 'playbook' \| 'changelog'` | |
| `summary` | string | One line, at most 200 characters, shown in lists and sent to agents |
| `pinned` | boolean | Pinned articles sort first. Pinned vault articles apply to every asset |
| `status` | `'active' \| 'needs_review' \| 'archived'` | Archived articles are left out of every list except the archive filter |
| `author` | `{ kind: 'agent' \| 'user', name?: string }` | Who created the article |
| `last_editor` | `{ kind: 'agent' \| 'user', name?: string, device?: 'desktop' \| 'ios', at: string }` | Who saved last |
| `verified_at` | string? | Last time someone confirmed the article is still true |
| `verified_by` | `{ kind, name? }`? | |
| `verify_note` | string? | |
| `reviewed_at` | string? | The newest revision time the user has reviewed (section 5) |

Timestamps are UTC ISO 8601 with milliseconds and a `Z` suffix, as JavaScript's `toISOString()`
writes them (`2026-10-06T14:03:00.000Z`). They compare correctly as strings.

`name` for an agent is its display name, for example `Claude Code` or `Codex`. A user has no name.

The article title (`name`) and `kb.summary` are stored as plain text. Before saving either, replace
every `!!value!!` span in it with `••••` (four U+2022 bullets). A summary derived from the body is
derived from the text before conversion, so it needs the same treatment.

Rendering `config.content`: GitHub-flavored Markdown, with one rule by kind. A `facts` or `contact`
article is written one item per line, so every single line break (`\n` or `\r\n`) inside a
paragraph renders as a line break, as `remark-breaks` does. Every other kind follows plain
Markdown, where a single line break inside a paragraph is a space. Code blocks and tables are the
same for every kind.

### 1.2 Embedded secret

An embedded secret is an `entries` row with `entry_type = 'credential'` and a `config.embedded`
object. Its value is stored, encrypted, in `password_encrypted`, like every other password.

| Column / key | Meaning |
|---|---|
| `name` | The label shown on the chip |
| `parent_entry_id` | The owner: the entry whose notes or article body holds the chip |
| `folder_id` | `null` |
| `config.embedded.owner_id` | Same as `parent_entry_id`. Kept so a moved row can still be traced |
| `config.embedded.label` | Same as `name` |
| `config.embedded.orphaned_at` | Set when no text in the vault references the secret any more (section 3.3) |
| `config.embedded.pending_for` | Set on a staged rotation value: the id of the secret it will replace |

### 1.3 Hidden entries [vectors: `hidden.json`]

An entry is **hidden** when its `config` is a JSON object whose `kb` key or `embedded` key holds a
JSON object. Apps with memory (spec Part 3) also hide an entry whose `memory` key holds a JSON object;
a memory always carries `embedded: {}` too, so older apps hide it, and an embedded secret is a
credential only (vectors: `electron/services/memory/__vectors__/hidden.json`; the full memory contract is `docs/MEMORY_CONTRACT.md`). Hidden entries are left out of the sidebar tree, folder lists, counts, favorites,
recents, quick search, credential pickers and credential lists, and the MCP `entry_list` and
`entry_search` tools. They never act as an inherited credential for a connection nested under the
same parent. Lookups by id still find them, because chips and article links resolve by id.

### 1.4 Delete cascade

Deleting an entry also deletes every hidden entry nested under it (by `parent_entry_id`), and
does so recursively (an article's own secrets go too). Normal, non-hidden children are promoted
to the deleted entry's container as before. Deleting a folder already deletes everything inside it.

## 2. References

### 2.1 Grammar [vectors: `refs.json`]

```
secret ref:  {{secret:<uuid>[.pending][|<label>]}}
cred ref:    {{cred:<uuid>[.username|.password|.totp]}}
```

- `<uuid>` is `8-4-4-4-12` hex digits, case-insensitive. Anything else is not a ref.
- `<label>` is up to 80 UTF-16 code units (an emoji counts as 2) and contains no `}`, `|` or line
  break. It is display-only: the id decides what the ref points to. An empty label counts as no label.
  When writing a label, cut it to 80 code units without splitting a surrogate pair.
- `.pending` points to the staged value of a rotation (section 3.4).
- A `cred` ref with no field means `.password`. `.totp` means the current one-time code.

Regular expressions (JavaScript flavour):

```
/\{\{secret:([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})(\.pending)?(?:\|([^}|\n]{0,80}))?\}\}/g
/\{\{cred:([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})(?:\.(username|password|totp))?\}\}/g
```

Ids are compared in lower case.

All regular expressions in this document are JavaScript (no `u` flag): `.` and character classes
work on UTF-16 code units, `\s` is the JavaScript whitespace set, `^` with the `m` flag matches after
`\n`, and strings compare by code unit. Ports to other regex engines must spell these out.

### 2.2 Where refs are resolved

- **Apps:** a secret ref renders as a chip showing the label (or the secret's current name, which
  wins when they differ). The chip can reveal, copy and, on desktop, auto-type the value. On desktop
  the chip copies and types through the main process and does not reveal: the window never receives
  the value. A plain-text span (section 10) reaches the desktop window as a `[SECRET_n]` token, as it
  does for agents, and a save from the window gets the stored value back before the conversion.
- **Agents (desktop only):** typing tools swap refs for values inside the main process. The promise:
  agents use your secrets without seeing them, a secret is typed with no question only into the
  asset it belongs to and only where the agent can't read it back, and anything else needs your OK.
  This typing rule is what keeps secrets from agents; scrubbing what agents read only stops accidents.
  - A secret belongs to an asset when it is the asset's own login, a secret in the asset's notes, or
    the credential the asset signs in with (linked, or inherited from its folder or parent).
  - It is typed with no question only into a session opened from that asset, in the vault the
    secret comes from. For a web asset, the document the text goes into must also be on the site
    saved on the entry: the same host name and port; a site saved with `https` matches only `https`
    pages. Typing goes into the focused frame, so a frame from another origin (an embedded widget)
    asks, as does a page where nothing has focus; filling a field runs in the top page.
  - On its own asset it must also go where it does not show back to the agent. The one such place
    is a password field (`<input type="password">`) filled with `website_fill_input`, checked by the
    script that fills it, on a page no agent script has run in since it loaded (a WebView2 page
    always asks: Conduit can't check it), and on no page of a site that may hold what an agent's
    script left there: a service worker or Cache Storage outlives the page, and code it serves runs
    in the site's later pages. A site an agent ran a script on is held while any page that may run
    such code is open (the scripted page, the site's pages open then, and those a service worker
    loaded meanwhile); while held its service worker scripts are refused, and once no such page is
    left the desktop app removes the site's service workers and Cache Storage. Every page that holds
    the site counts as a page an agent ran a script in. Everywhere else on its own asset asks, and the question
    says how the agent could read it: a ref in a `terminal_execute` command line (the command's
    output can show it, encoded or not), `terminal_send_keys` (Conduit can't tell whether a remote
    terminal hides what is typed), `rdp_type` or `vnc_type` (a screenshot can show it),
    `website_type` or a field that is not a password field, or a page the agent ran a script in.
  - A username (`{{cred:<id>.username}}`) is not a secret: agents read it with the credential. It
    needs only the asset. Every other part, a short secret, a PIN or a one-time code included,
    follows the whole rule; scrubbing does not cover values under 6 characters, so the rule does.
  - After a secret is typed into a page, by an agent or by the desktop app's own autofill, a page
    script, a screenshot or a read of the page's text always asks, saying a secret was typed there,
    until the tab loads another page. A page script keeps asking until then whatever a check finds:
    it reaches what the page keeps in memory (a login field it removed but still holds, a copy of the
    value), which no check can see. For what only sees what the page shows, only one kind of page may stop asking sooner, so a single-page
    app that signs in without a new page stops asking once its login form is gone: one whose every
    secret went in by a fill into a password field (the unasked fill, or the app's autofill into a
    password field of a page no agent ran a script in), done and noted with its field in a world of
    the app's own, with no agent input since that could change text in the page (typing, another
    fill, a drag, a page script, any click but one plain left click, any key but Enter), and where a
    check in that world, right before an agent request decides whether to ask and when the app
    changes its route, finds every filled field gone from the page with no real edit and the value
    in no form field, attribute, page text, open shadow root, same-origin frame, address or title.
    Any other secret (typed as keys, filled into another field, or edited afterwards) can end up
    where no check sees it or in a form no exact match finds (a terminal drawn on a canvas, a frame
    from another origin, the value with one character added), so the page holds it until the tab
    loads another page. A page that does not answer a check in time keeps holding it. The browser
    puts text field values back into a page the tab returns to as a new document, so a value a tab
    typed anywhere but a password field marks every page that may be such a return until the app's
    world says it loaded as a new page. So does agent input that could copy the page's text out of it:
    any key with Ctrl, Cmd or Alt (copy, cut, select all on every platform), Shift with a named key
    (Shift+Delete cuts, Shift+arrows select), Tab and any other named key but Enter, Backspace,
    Delete, Escape, Space, the arrows, Home, End, Page Up and Page Down, a click that is not a single
    left click (a double click selects, a right click opens the context menu), and every drag. A
    selection is the clipboard on Linux, so input that selects counts as copying. A single left
    click, typed characters, caret keys, scrolling and moving the pointer do not ask. Once an agent
    request reaches such a page (before that request runs), the page itself can't put the secret on
    the clipboard either: a copy or cut whose text holds a value typed there is cancelled, looked at
    before any of the page's handlers and again after each, and the page may not use the clipboard
    write API; and before every agent request, anywhere in the app, a typed value of such a page is
    taken off the clipboard. A page only the user uses is never limited, so its copy buttons work.
    While any page of any web session holds a secret, or the page after it (which carries the typed
    values for one page), agent input on every web page that could paste the clipboard asks too,
    with the same reason: Ctrl+V and Cmd+V (with any other modifiers),
    Shift+Insert, the context-menu key and Shift+F10, a right click, a middle click (the primary
    selection on Linux), and every drag (a drop). On the next page those reads, and reads of its address, title,
    tabs and elements, also ask when its address or title holds a value typed into the page before
    it, as typed or percent- or form-encoded. Autofill on page load skips a page an agent ran a
    script in; the user's Autofill button asks the user first and fills it only on Fill.
  - The asset must also match its destination pin on this device. A pin is an HMAC-SHA256, under a
    key derived (HKDF) from the vault key, over the entry's type, address, port, the credential it
    resolves to and that credential's address, and for an embedded secret the entry that owns it.
    Pins are kept only on the device (`destination-pins.json` in the data folder), never in the vault
    file or on the server, because entry rows that come from there carry no proof of who wrote
    them. The desktop app writes a pin when the user creates an entry, saves a change to one of
    those fields (or to notes, for the secrets the notes name), or answers Allow once to a typing question
    for that asset. No pin, or one that no longer matches (the address changed on another device,
    the vault key rotated), asks. Other apps keep no pins and ask.
  - Anywhere else counts as revealing it and asks the user, Allow once or Deny, in every approval mode:
    a local shell, a server the agent named in `connection_open` (also with a stored
    `credential_id`), another asset, a page off the saved site. A session Conduit has no record of
    is refused.
  - After Allow once, nothing is typed or read if the destination, the page, the open vault or the
    asking agent's connection changed while the question was open.
  - The rule decides where a secret may be typed. A secret typed into an asset is given to that
    asset. Scrubbing covers text an agent reads, not screenshots.
  - See `docs/FEATURES.md` for the tool list.
- Refs are never resolved inside notes or article bodies. Text keeps the ref.
- **Agents and other programs, plaintext spans:** a `!!value!!` that is still stored as plaintext
  (section 10) never leaves the desktop app's main process. Notes, document and article bodies
  sent to an agent show each span as `[SECRET_n]`, numbered in order of appearance; a write that
  keeps a token gets the stored value back before the save converts it (section 3). Knowledge
  search matches and quotes the body with the spans already replaced. The stored text is unchanged.

## 3. Converting `!!value!!`

### 3.1 Conversion [vectors: `convert.json`]

`!!value!!` is still how people type a secret. Every save of notes or an article body (and
documents) converts each `!!value!!` span into a new embedded secret and replaces the span with a
secret ref. Plaintext `!!…!!` is never stored by a current app.

- Spans match `/!!(.+?)!!/g`, the same pattern as before. The value is the text between the
  markers, unchanged.
- Spans are converted everywhere in the text, including code blocks, to match how they were
  masked before.
- Identical values in one text map to one secret. The label comes from the first occurrence.
- New secrets get fresh UUIDs. The vectors pass the ids in, in order of first appearance.
- The replacement is `{{secret:<id>|<label>}}`. On a table row (a line whose first non-space character
  is `|`) it is `{{secret:<id>}}` with no label, because a `|` would split the table cell. The secret
  still gets the derived label as its name.

### 3.2 Labels [vectors: `convert.json`]

The label comes from the text before the span, on the same line:

1. Take the line text before the span. If an earlier ref or span sits on the same line, start
   after the last one.
2. If the text contains `|`, split it at `|` and keep the last piece that is not blank after
   trimming (table cells: `| DB | !!x!! |` gives `DB`).
3. Remove a leading list marker (`- `, `* `, `+ `, `1. `, `1) `) and a leading heading marker
   (`#` to `######` plus a space). Leading spaces before them are removed too.
4. Remove the characters `*`, `` ` ``, `{` and `}`.
5. Trim, then strip trailing `:`, `=`, `-`, `–`, `—` and whitespace.
6. Keep the first 40 Unicode code points, then trim again.
7. If the result is empty, use `Secret <n>`, where `n` counts the new secrets created by this
   conversion, starting at 1.

### 3.3 Orphans

A secret is **referenced** when any entry's `notes`, `config.content` or the `content` of any
revision in its `config.kb_history` contains a secret ref with its id. (A revision can be restored,
so a secret it links to is still in use.) A secret an editor creates for text that is not saved yet
may start with `orphaned_at` set; the save clears it. After each save, the app checks the owner's embedded secrets:

- referenced and `orphaned_at` set → clear `orphaned_at`;
- not referenced and `orphaned_at` not set → set `orphaned_at` to now.

A staged rotation row (`pending_for` set) is never flagged: its original's ref covers it.

Apps never delete orphans on their own. The asset page offers "Clean up N unused secrets", and
orphans go when their owner is deleted. Restoring an old revision brings a ref back, which clears
the flag on the next save.

### 3.4 Rotation

Rotating a secret creates a second embedded secret with `config.embedded.pending_for` set to the
original's id, nested under the same owner. `{{secret:<original>.pending}}` resolves to it.
Committing writes the pending value into the original (the old value goes to password history)
and deletes the pending row. Discarding deletes the pending row.

## 4. Inheritance [vectors: `inherit.json`]

The knowledge for an asset is three groups, in this order:

1. **Asset:** active and needs-review articles with `parent_entry_id` = the asset.
2. **Folder:** folder-scope articles in the asset's folder, then its parent folder, and so on up
   to the root. Nearest folder first. A nested asset (no `folder_id`) uses the folder of the
   nearest ancestor entry that has one.
3. **Vault:** vault-scope articles that are pinned, or that share at least one tag with the asset
   (tags compare case-insensitively).

The knowledge for a folder is the folder group starting at that folder, then pinned vault articles.

Inside each group (and inside each folder level), articles sort by:

1. pinned first (a missing `pinned` counts as `false`);
2. kind, in this order: `overview`, `facts`, `procedure`, `troubleshooting`, `contact`,
   `playbook`, `changelog`;
3. name, lower-cased, by code unit.

Archived articles are never included.

## 5. Revisions [vectors: `revisions.json`]

`config.kb_history` is an array, oldest first, of:

```
{ at, author: { kind, name?, device? }, reason?, content }
```

Every save appends the saved content. The array keeps the newest 20 revisions, plus the
**baseline** revision when it would otherwise fall off (so it can hold 21).

- **Unseen agent edit:** `last_editor.kind = 'agent'` and (`reviewed_at` is missing or
  `reviewed_at < last_editor.at`). A `last_editor` without `at` counts as unseen only while
  `reviewed_at` is missing.
- **Baseline:** if `reviewed_at` is set, the newest revision with `at <= reviewed_at`. Otherwise
  the newest revision by a user. There may be none.
- **Keep** sets `reviewed_at` to the newest revision's `at` (with no history, `last_editor.at`, or now).
- **Undo** restores the baseline's content as a new user revision with reason
  `Undo agent edits`, then sets `reviewed_at` to that new revision's `at`. With no baseline, the
  article was created by an agent and never reviewed, so the app offers **Archive** instead.
- **Restore** (from History) saves the chosen revision's content as a new user revision.

### 5.1 Sync conflicts on metadata and history [vectors: `autoresolve.json`]

When an article is edited on two devices at once, `config.content` conflicts like any document and
the user picks a version. `config.kb` and `config.kb_history` conflict too, but apps resolve those
themselves, right after a merge, by writing one value over every conflicting version (an ordinary
conflict resolution). The value depends only on the versions, so two devices that resolve at the
same time write the same value:

- **`config.kb`:** the version whose `last_editor.at` is greatest (string order); on a tie, the one
  whose `JSON.stringify` text is greater. Its `reviewed_at` becomes the greatest `reviewed_at` of all
  versions (missing ones ignored).
- **`config.kb_history`:** every revision of every version, without duplicates (same `at` and same
  `content`), sorted by `at` and then `content` (string order), then built up with the append rule of
  section 5 one revision at a time, using the merged `reviewed_at`.

Versions that are not valid JSON of the right shape are left for the user.

## 6. Stale articles [vectors: `stale.json`]

An article is **stale** when `verified_at` (or the entry's `updated_at` if it was never verified)
is more than 90 days before now. Changelog articles are never stale.

## 7. Notes migration

### 7.1 When to suggest it [vectors: `migration.json`]

Suggest moving an asset's notes into the KB when all of these hold:

- the asset has no asset-scope articles that are not archived;
- `config.kb_migration_dismissed` is not `true`;
- the trimmed notes are at least 400 characters long (reason `long`), or contain a Markdown
  heading line (`^#{1,6}\s`, reason `headings`), or contain at least 3 numbered list lines
  (`^\s*\d+[.)]\s`, reason `steps`). Reasons are checked in that order and the first match wins.

### 7.2 Split by headings [vectors: `split.json`]

The app can split notes into articles with no AI:

0. Line endings `\r\n` become `\n`.
1. Split at level-2 headings (`## `). If there are none, split at level-1 headings (`# `). Heading
   lines inside fenced code blocks (between lines starting with ` ``` ` or `~~~`) do not count.
2. Text before the first heading becomes an article titled `Overview`, if it is not blank.
3. Each section becomes an article titled with the heading text (trimmed). The body is the lines
   after the heading, with leading and trailing blank lines removed. If the heading holds secrets
   (`!!value!!` spans or `{{secret:…}}` / `{{cred:…}}` refs), each becomes `••••` in the title, and
   the secrets, joined by single spaces, become the first line of the body so nothing is lost.
   Sections whose body is then blank are dropped.
4. If there are no headings at all, the whole text becomes one `Overview` article.
5. Kind comes from the title. Lower-case it and split it into words at every run of characters
   other than `a-z` and `0-9`. Check these lists in order; the first list with a matching word wins:
   - `overview`, `summary`, `about` → `overview`
   - `contact`, `contacts`, `vendor`, `support`, `phone`, `email` → `contact`
   - `issue`, `issues`, `error`, `errors`, `troubleshoot`, `troubleshooting`, `problem`,
     `problems`, `fix`, `known` → `troubleshooting`
   - `steps`, `procedure`, `procedures`, `how`, `reboot`, `restart`, `install`, `update`,
     `upgrade`, `backup`, `restore` → `procedure`
   - anything else → `facts`
6. The first article with kind `overview` (if any) is pinned.

Notes are left unchanged unless the user chooses to replace them with
`Moved to Knowledge. See the Knowledge tab.`

## 8. Change log [vectors: `changelog.json`]

`kb_log` and the apps write to the asset's change-log article (kind `changelog`, title
`Change log`), creating it if needed. Each entry is one line, newest first:

```
- 2026-10-06 14:03 UTC · Claude Code: Rotated the local admin password.
```

The time is the minute, in UTC. The name is the agent name, or `You`. The text is trimmed and
each line break (`\n` or `\r\n`) becomes a space.

Inserting a line into the article body:

- An empty body becomes just the line.
- If the first line is a heading (`^#{1,6}\s`), the new line goes after it, and after the blank
  line that follows it if there is one. A body that is only the heading (with or without a
  trailing blank line) becomes `<heading>\n\n<line>`.
- Otherwise the new line goes at the top.

## 9. Export and import

Exports carry `parent_entry_id`. Imported entries get new ids, so import restores nesting and rewrites
every `{{secret:<id>` and `{{cred:<id>` in notes and `config.content`, and `config.embedded.owner_id` /
`pending_for`, to the new ids. Ids not in the export are left as they are.

## 10. Older apps

Desktop 0.18 and iOS 1.1.0 do not know these keys. They keep working: articles look like plain
documents, embedded secrets look like credentials, and refs show as raw text. They may write
`!!value!!` as plaintext. A current app converts it the next time it saves that entry, and the
"Encrypt secrets now" banner and the vault-wide action catch the rest.
