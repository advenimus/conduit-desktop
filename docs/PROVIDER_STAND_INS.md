# Provider stand-ins

Conduit's chats run on the user's own Claude Code (through the Claude Agent SDK) and Codex (through
`codex app-server`). Tests and live suites never run the real programs, except the opt-in
`real-providers` live suite, which runs a few chats on the owner's real programs when named (see
`scripts/verify/README.md`). They run stand-ins: small
fake programs that replay streams recorded from the real ones. A stand-in never contacts a provider
and never needs anyone's sign-in or plan.

Everything lives in `scripts/provider-stand-ins/`, outside the app. Nothing there is packaged.

| Path | What it is |
|---|---|
| `stand-in.mjs` (types in `stand-in.d.mts`) | `createClaudeStandIn` and `createCodexStandIn`: write the fake executable and its folder |
| `claude/fake-claude.mjs` | The fake `claude`. Speaks the Agent SDK's stdio protocol |
| `codex/fake-codex.mjs` | The fake `codex`. `--version`, and `app-server` over stdio JSON-RPC (a recording, or naming a chat) |
| `naming.mjs` | How both stand-ins answer the run that names a chat (below) |
| `claude/tapes/`, `codex/tapes/` | The recordings |
| `versions.json` | The provider versions every recording must carry |
| `shapes.mjs`, `shapes.json` | The field names of every recorded message kind, as last reviewed |

## Using them in a Vitest test

Claude: give the Agent SDK the stand-in as its program. Everything else is the real SDK code path.

```ts
import { createClaudeStandIn } from '../../../../scripts/provider-stand-ins/stand-in.mjs';

const standIn = createClaudeStandIn({ tapes: ['ask-allow-deny'] });
const q = query({ prompt, options: { pathToClaudeCodeExecutable: standIn.executable, cwd, canUseTool, /* ... */ } });
// ...
standIn.close();
```

- Each provider process the host starts takes the next recorded process. `resume-after-restart` has
  two: the first chat process, then one started with `resume`.
- Session files go to `standIn.configDir`. Before calling the SDK's `getSessionMessages` or
  `forkSession` in the test, set `CLAUDE_CONFIG_DIR` to it (`vi.stubEnv`).
- The recorded MCP server (`conduit_probe` with `echo`, `list_hosts`, `delete_entry`) is renamed to
  the one server the host configures, so tool names read `mcp__<your server>__echo`. The stand-in
  never starts that server; tool results come from the recording.
- `standIn.state()` shows what happened: `log` (each launch with its arguments, the MCP servers the
  host configured with their environment values hidden, each prompt, each question and answer) and `diverged` (the first loud failure, or null).

Codex: start `<executable> app-server` and talk JSON-RPC over its stdio, as Conduit will. Use the
thread and turn ids the stand-in hands out. A message the client sends with an id of its own
(`clientUserMessageId`) comes back under that id, also in a later process. A list of recordings plays
one per app-server process, for example `['resume-part1', 'resume-part2', 'fork-rewind']`. `config/read` may be sent at any point
and is answered outside the recordings (see below); `userMcpServers: ['conduit', 'tmux']` makes it
report those names as the user's own MCP servers (default none). `holdReply: true` holds the first
reply before its first part until `standIn.release()`, so a scenario can act while a chat is running
(the stand-ins otherwise replay with no delay); the log notes `{ kind: 'held' }`. `standIn.state().log`
holds each client request with its `params` (every value under an `env` key shows as `<set>`) and each
answer with its `result`. In a live suite, pass `codexHoldReply: true` to `ctx.providerStandIns`.

The tests in `scripts/__tests__/provider-stand-in-*.test.ts` show every recording in use.

## Using them in a live suite

```js
const standIns = ctx.providerStandIns({ claude: ['resume-after-restart'], codex: ['stream-reply'], codexUserMcpServers: ['conduit'] });
const device = await ctx.launchDevice('c1', { env: standIns.env });
// ... drive the chat ...
const starts = await ctx.providerSpawns(device);   // [{ program, command, args }]
ctx.checkEqual(standIns.claude.state().diverged, null, 'the chat matched the recording');
```

`standIns.env` sets `CV_PROVIDER_STAND_INS` for the launcher. In that device, every start of a
program named `claude` or `codex`, by any path (the user's install, a PATH lookup, the Agent SDK),
runs the stand-in instead, through `spawn`, `spawnSync`, `execFile` and `execFileSync`. The env also
points `CLAUDE_CONFIG_DIR` and `CODEX_HOME` into the stand-in folder. This switch lives in the
harness's launcher (`scripts/verify/lib/provider-redirect.mjs`), never in the app. A device launched
without it starts whatever is installed, as before, so a chat scenario must always pass
`standIns.env`; wrap its run in `onProviderStandIns` (`scripts/verify/lib/chat-guard.mjs`), which fails
the scenario before a device without that env starts. The `smoke` suite's `provider-stand-ins` scenario
checks the switch end to end, and the `chats` suite (`npm run verify:chats`) holds the chat scenarios.

Each recording in the list keeps its own ids: recordings reuse the same placeholder session ids, so
two recordings, or one listed twice, are two separate conversations, while the processes of one
recording share theirs (a resume finds the session its own recording made). A scenario that starts
several new chats lists one single-process recording per chat (the `memory` suite lists
`api-key-sign-in` once per chat).

A stand-in never calls Conduit's own MCP server. A scenario that needs real tool calls as the chat's
own agent passes `claudeExposeMcpConfig: true`: the Claude stand-in then also logs the chat's real
MCP server config, session token included, as `mcpServersWithEnv` in its init entry (in the run's own
folder only), and `connectChatServer` (`scripts/verify/lib/mcp.mjs`) starts that server. The token
works only while the chat's provider process is alive, so make the calls between turns of a
multi-turn recording (`chat-own-sessions-scenario.mjs` does this after the first `fork-rewind` reply).
The Codex stand-in does the same with `codexExposeMcpConfig` (`exposeMcpConfig` on `createCodexStandIn`):
each `thread/*` entry of its log also holds `mcpServersWithEnv`, the servers the host asked Codex to run,
environment values included.

## Naming a chat

A new chat is named by a one-shot run of the same program (`claude -p ...` streaming `stream-json`, or a
`codex app-server` of its own started under the `conduit_naming` permission profile, with one ephemeral
thread and turn; built in `electron/services/chats/chat-naming-commands.ts`). The stand-ins answer it
outside the recordings (the Codex one knows a naming app-server by that profile in its arguments): it
uses no recorded process, so a scenario lists the same recordings whether or not chats are named. The
reply is built from the message: `standInTitle(message)` (exported by `stand-in.mjs`) is the title the
app then shows, "Named" and the message's first four words, for example "Named Why did the nightly",
so it reads differently from the first-message title even in a narrow row. The reply comes quoted and with a closing period, as a small model may write it, so the app's
cleaning is exercised too. The log gets a `name` entry with the run's arguments, the message and the
process id, a Codex `name-thread` entry with its thread/start params, and `name-replied` once it answered.
With `nameToolCall: true` the run's model first makes a call (Claude: a `Read` tool use; Codex: a raw
`custom_tool_call` to `exec`), logs `name-tool-call`, and answers only a second later: the app must kill
the process at the call, so the log ends at `name-tool-call`.

A naming run fails loudly (exit code 3, `diverged` set) when it could reach more than it should: Claude
without `--tools ""`, `--setting-sources ""`, `--strict-mcp-config` (with no `--mcp-config`),
`--no-session-persistence` or `stream-json` output with `--verbose`; Codex without the profile that denies
every path, an ephemeral thread, raw model items, approvals off, its own instructions in place of Codex's,
the shell, plugins, apps and hooks turned off, sub-agents off, or with an MCP server it could start. `holdName: true` (live suites: `holdName` on `ctx.providerStandIns`) holds each
naming reply until a `standIn.releaseName()` lets it go, oldest first, so a scenario can act while the
name is being made; the log notes `{ kind: 'name-held' }`.

The live suites seed "Name chats automatically" off (`scripts/verify/lib/app.mjs`), so a scenario's
titles stay its first messages and its provider log holds only the chat; the `chats` suite's naming
scenarios turn it on.

## In a terminal pane

Started with no arguments, as a terminal chat starts them, `claude` and `codex` run a small terminal
mode (`terminal.mjs`) instead of a recording. It reads the MCP config Conduit wrote in its working
folder (`.mcp.json` for Claude, `.codex/config.toml` for Codex), starts Conduit's server the way the
real program does (Claude Code passes its own environment plus the config's; Codex only a few basic
variables, the config's and those named in `env_vars`), and calls a tool when the line
`call <tool> <json arguments>` is typed. The state log gets a `terminal` entry (working folder and
variable names, never values) and a `tool-call` entry per call. The live suite's switch also covers
`node-pty`, so a terminal chat in a test device always runs the stand-in.

## What fails loudly

A stand-in stops with a clear message (Claude: an error result, then the SDK throws; Codex: a
JSON-RPC error, then exit code 3) and records it in `state().diverged` when:

- a recording carries a version other than `versions.json`, or the installed Agent SDK is not the
  version `versions.json` names (checked by `provider-stand-in-tapes.test.ts`);
- the recordings' message shapes differ from `shapes.json`;
- Claude is started without the options the recordings used: `settingSources: []`, `tools: []`,
  `strictMcpConfig: true`, `settings.disableClaudeAiConnectors: true`, `permissionMode: 'default'`,
  and `canUseTool` when the recording asks about tool calls;
- Claude is started with no MCP server, or more than one;
- the host answers a tool call differently from the recording (allow where it recorded deny);
- a recording has the host send a message, stop the turn or take a message back while a turn runs, and
  the host does it differently: no `PostToolBatch` hook, no message before that hook answers, a message
  without an id, priority `next` and a human origin, or another message taken back;
- the host starts a new session where the recording resumes, resumes the original where the
  recording resumes a fork, or sends more messages than the recording holds;
- a Codex client sends a different method, leaves out a field the recorded client sent (for
  example `approvalsReviewer` or `tool_timeout_sec`), names a thread or turn the stand-in did not
  hand out, or answers a question differently.

Extra fields are allowed. Values are only compared for thread and turn ids and for answers.

## Provider rules the stand-ins act out

- Claude: an error result is followed by exit code 1, so the SDK yields the result and then throws
  "Claude Code returned an error result: ...".
- Claude: a tool call reached after the host closed the input is refused with "The user doesn't
  want to take this action right now. ..." and the turn ends. The SDK keeps the input open while
  `canUseTool` is set, so the protocol test reaches this rule directly.
- Claude: a process killed while an approval waits (the recording kills itself at that point) makes
  the SDK throw "Claude Code process terminated by signal SIGKILL". The waiting call never reaches
  the session file; a resume adds "No response requested." in its place, and nothing is asked again
  until the host sends a new message.
- Claude: a constructed recording can mark where the host quits while an approval waits
  (`hostQuits`, in `restart-mid-approval`). The stand-in asks, then stops with the host when its
  input closes, leaving the call out of the session as a kill does; that is no divergence. A message
  sent there instead is one.
- Claude: `canUseTool` and hooks get no timer from the stand-in. A `PreToolUse` hook that answers
  after its own `timeout` blocks the call, as Claude Code does.
- Claude: an `allow` answer that returns the offered `localSettings` rule writes
  `.claude/settings.local.json` in the chat folder. The file's content is the stand-in's own guess;
  that a file is written there is recorded behaviour.
- Claude: a message sent while the `PostToolBatch` hook runs is read in the same turn: Claude Code says
  so (`command_lifecycle`, `started`), saves it as a `queued_command` attachment, which the SDK's reader
  lists as a user message under the host's id, and one result names both messages. A message that starts
  with a slash is not read that way: it runs as a turn of its own once the result came.
- Claude: `interrupt` and `cancel_async_message` are answered only where the recording has them. A
  stopped turn ends in an error result, and the process lives on.
- Claude: where a recording stops the turn with such a message queued, the stand-in keeps the turn open until the
  host's `interrupt` comes, and the Codex one leaves `turn/steer` unanswered until `turn/interrupt` does. A live
  scenario can so act for as long as it needs on a message that is being sent.
- Claude: a process killed with such a message queued leaves no trace of it that a resume picks up.
- Codex: a process killed with a question open, then a new process: `thread/turns/list` reads the
  turn as `interrupted`, the question is not asked again, and a new turn asks afresh.

## The recordings

Claude recordings were made with Claude Code 2.1.335 and Agent SDK 0.3.335 on a small model, except
those `RECORDED_LATER` in `claude/tape.mjs` names, made with Claude Code 2.1.358. The
oldest Claude Code a chat starts on (`OLDEST_VERSIONS` in `electron/services/ai/providers/provider-versions.ts`)
follows Claude Code's own stable channel, which can be older than the recordings: it is 2.1.332, checked
with the `real-providers` live suite (`CONDUIT_VERIFY_CLAUDE` pointed at a scratch install of that
version). When the stable channel moves, run the Claude real-provider scenarios on its version before
moving the floor; versions from the floor up to the recorded one count as tested. Codex
recordings were made with `codex-cli 0.173.0` and a local stand-in model; every app-server message
in them is real, only the model's words are canned. `signed-out` is the one Codex recording from the
real provider.

| Claude | Shows |
|---|---|
| `ask-allow-deny` | Allow once, then Deny with a note |
| `mode-ask`, `mode-ask-for-changes`, `mode-full-auto` | Every MCP call reaches `canUseTool`; the host answers per mode |
| `resume-after-restart` | A second process resumes the session |
| `fork-rewind` | Three turns, `forkSession` at turn 1, the fork resumed |
| `fork-rewind-switch-back` | Constructed from `fork-rewind`: the same, then a third process resumes the original session as it was (plain resume, no fork) and replays its turn 3; switching back to a part a rewind hid |
| `process-dies-mid-approval` | Killed while an approval waits, then resumed with a message |
| `restart-mid-approval` | Constructed from `process-dies-mid-approval`: the host quits while the approval waits (`hostQuits` in place of the kill), then a second process resumes with a message and the call asks again under a new id; a chat paused by a restart |
| `hook-timeout-blocks-call` | A hook past its timeout blocks the call |
| `long-wait-40m`, `long-wait-150m` | One approval held for a long time, then allowed |
| `error-result` | Constructed from `resume-session-at-in-place`: a turn that ends in an error result |
| `signed-out` | Constructed, with no sign-in: `claude auth status` answers loggedIn false, and a turn ends with Claude Code's refusal (an assistant message flagged `authentication_failed`, then an error result saying "Not logged in") |
| `chat-modes` | Constructed from `mode-full-auto`: eight turns of one process, each calling one real Conduit tool (`entry_info`, `entry_update_notes`, `credential_delete`) on made-up asset ids, built from its allowed `echo` turn and its denied `delete_entry` turn; the host answers each by the chat's mode, a "This asset in this chat" answer or the user |
| `api-key-sign-in` | Constructed from `mode-full-auto`: a chat on the user's own Anthropic API key (`apiKeySource` "/login managed key"), so `claude auth status` answers with an API key sign-in |
| `thinking-text` | Constructed from `resume-after-restart`: its first process alone, with a thinking block ahead of the reply whose text is shared (`thinking_display` `summarized`), as Claude Code streams it when thinking is shown in full. The recordings' own thinking blocks carry empty text |
| `wide-reply` | Constructed from `thinking-text`: the same process, with a reply whose text holds a wide table, nested lists, long inline code, a long link and a long command in a code block, to measure that a chat wraps its text |
| `vault-reach` | Constructed from `ask-allow-deny` for a chat limited to one of two open vaults: `entry_list` names the vault in reach and the user allows it once; `entry_list` names a vault outside the reach and the host refuses it without asking, so the reason reaches the agent as an error tool result |
| `waiting-read-mid-reply` | A message handed over in the `PostToolBatch` hook is read in the same reply; a second turn, `forkSession` at the message before it, the fork resumed |
| `waiting-runs-after-reply` | A handed over message that starts with a slash: not read mid-reply, not given back, run as its own turn |
| `stop-with-waiting` | `interrupt` with `cancel_queued` while a handed over message is queued: it is cancelled, the turn ends, and the same process takes the next message. A turn between the two was cut |
| `killed-with-waiting` | Killed with a handed over message queued, then resumed with a message |
| `stop-then-replies` | Constructed from `stop-with-waiting`: the same, with the reply after the Stop repeated twice more under ids of its own, so what waited can go out one message after another |
| `restart-with-waiting` | Constructed from `killed-with-waiting`: the host quits (`hostQuits` in place of the kill) while a handed over message is queued, then a second process resumes with a message |
| `defer-and-resume`, `defer-resume-with-message`, `defer-resume-input-closed` | Reference only (the defer hook, which Conduit does not use) |
| `resume-session-at-in-place` | Reference only (starts in a session recorded elsewhere) |

| Codex | Shows |
|---|---|
| `stream-reply`, `two-chats-at-once`, `interrupt` | A reply in parts; two chats at once; `turn/interrupt` |
| `approval-ask-every-time`, `approval-reads-run-writes-ask`, `approval-full-auto` | Tool approvals per mode |
| `file-change-declined` | The built-in `apply_patch` asks, and is declined |
| `resume-part1`, `resume-part2`, `fork-rewind` | Resume in a new process, then a fork at turn 1 |
| `process-dies-mid-approval-part1`, `-part2` | Killed with a question open, then the restart |
| `steer-part1` | `turn/steer` sent as a tool call completes: the same turn reads it and names it back as a `userMessage` item with the client's id; then a second turn |
| `steer-part2`, `steer-fork-rewind` | That thread resumed (its turn list names only the message that opened each turn), and forked at its first turn, which keeps the steered message |
| `steer-stop` | `turn/interrupt` right after an accepted `turn/steer`: the message is dropped, never named back |
| `steer-stop-then-replies` | Constructed from `steer-stop` and the second turn of `steer-part1`, played twice under ids of its own on the stopped thread, so what waited can go out one message after another |
| `steer-process-dies-part1`, `-part2` | Killed just after `turn/steer`, then a new process reads the thread's last turn with every item, the steered message in it. Part 1 is constructed: what the app-server still wrote after the steer is left out, as lines lost with the process |
| `signed-out` | The real provider with an expired sign-in |
| `account-read-signed-out`, `account-read-chatgpt`, `account-read-api-key` | Constructed from `signed-out`: the install check's `initialize` and `account/read` alone, answered with no login, with a ChatGPT login and with an API key login |
| `signed-out-at-start`, `settings-refused-signed-in` | Constructed from `signed-out`: `thread/start` answered with settings other than Conduit's, then an `account/read` with no login or with a ChatGPT login. No turn is started |
| `codex-chat-modes` | Constructed from `approval-ask-every-time`: eight turns on one thread, each calling one real Conduit tool (`entry_info`, `entry_update_notes`, `credential_delete`) on made-up asset ids through Conduit's server `conduit_app`, each tool set to ask; seven calls accepted, the always-ask delete declined; the same calls as the Claude `chat-modes` recording |
| `codex-memory` | Constructed from `codex-chat-modes`: five turns on one thread, each calling one Conduit memory tool (`memory_save`, `memory_forget`, `memory_list`, `memory_save`, `memory_forget`) through Conduit's server `conduit_app`, each tool set to ask; every call accepted. The tools, arguments and results are swapped into its first five turns; the app-server messages around them are the recording's |
| `codex-thinking` | Constructed from `stream-reply`: ahead of the reply, a reasoning item whose summary streams in two parts (`item/reasoning/summaryPartAdded`, `item/reasoning/summaryTextDelta`). The added notification fields follow the app-server protocol types |
| `process-dies-mid-approval-conduit` | Constructed from `process-dies-mid-approval-part1`: the same run on Conduit's server name and the tool `entry_update_notes` |
| `other-requests-declined` | Constructed from `file-change-declined`: before the file change asks, Codex asks to run a command, for more file access and for user input; the first two are declined granting nothing, the third gets an error. The added request fields follow the 0.173 app-server protocol source |

A constructed recording has `"constructed": true` in its header and says what it was built from.

The Claude stand-in also answers `claude auth status --json`, which the install check runs. That
answer is not recorded: it is built from the first recording's sign-in (its `accountInfo` note, the
init message's `apiKeySource`, the results' login end date) in the field layout Claude Code 2.1.335
writes for that command, with placeholders for the email and organisation. It does not use up a
recorded process.

The Codex stand-in answers `config/read` outside the recordings, which left it out because it carries
the recorder's whole config. The answer, `codex/config-read-decoy.json`, is Codex 0.173's real answer
from a decoy Codex home with an empty config (paths scrubbed), with one made-up entry per name in
`userMcpServers` added under `mcp_servers`. It does not use up a recorded message.

It also answers `model/list` outside the recordings, at any point, from `codex/model-list-decoy.json`.
That answer is constructed, not recorded (a real one may come from OpenAI's catalog): the shape of
Codex's generated app-server types (`codex app-server generate-ts`, `v2/ModelListResponse`), naming the
tested catalog's models. Make it again when the pinned version moves, from that version's generated types.

Not recorded yet: a real `item/commandExecution/requestApproval` or `item/permissions/requestApproval` (they do not occur
with the shell removed; `other-requests-declined` builds them from the protocol source), and a real-provider Codex reply. The Claude
recordings made without a `PostToolBatch` hook never call the host's.

## Re-recording when a provider updates

Re-record when Claude Code, the Agent SDK or Codex changes version, and before raising the
supported versions. Recording uses the recorder's own sign-in and a little of their plan, so it is
done by hand, never by a test.

Claude:

1. Install the new Agent SDK in a scratch folder outside the repo with `--omit=optional`, so its
   bundled program is absent and the run uses the installed Claude Code.
2. Write a small script that runs each scenario in the tables above through `query()`, with
   `pathToClaudeCodeExecutable` pointing at the installed Claude Code and these options:
   `settingSources: []`, `tools: []`, `strictMcpConfig: true`,
   `settings: { disableClaudeAiConnectors: true }`, `includePartialMessages: true`,
   `permissionMode: 'default'`, a hand-built `env`, a small model, an empty scratch folder per chat,
   and one small stdio MCP server named `conduit_probe` with `echo`, `list_hosts` (read only) and
   `delete_entry`. Keep the prompt stream open, as a chat does.
3. Write one JSON object per line: a `header` line (`scenario`, `note`, `claudeCodeVersion`,
   `agentSdkVersion`, `model`, `recordedOn`, `platform`, `permissionMode`, `options`), then
   `{ ms, kind, data }` with kind `sdk` for every SDK message as yielded, `canUseTool` and
   `canUseToolAnswer` for each approval, `hook` for each hook call (a `PostToolBatch` one with its `event`
   and `tool_use_ids`, and a `hookAnswer` once it answered), `push` for a message sent while a turn ran,
   `interrupt` and `cancel` with `interruptAnswer` and `cancelAnswer`, `kill` where the script killed
   the process, and `process` where a new process starts. Put a `label` on SDK messages to name each
   sub-run (each sub-run is one process).
4. Scrub: home and scratch paths to `/home/user` and `/work`; every UUID to a placeholder
   (`00000000-0000-4000-8000-` plus twelve digits, the same UUID always the same placeholder within a
   file); names, emails, organisation and plan name; thinking signatures; plan usage numbers and
   reset times and scopes; login end dates; the init lists of skills, slash commands, agents and plugins;
   `memory_paths`. Read the result for paths, names, emails and tokens before committing.

Codex:

1. Run the same scenarios against the new `codex app-server` with a throwaway JSON-RPC client,
   and attach a local stand-in for the OpenAI Responses API per run with `-c` flags, so no real model
   is used (only `signed-out` needs the real provider). Pass `-c notify=[]`, `--disable hooks`,
   `--disable plugins`, `--disable apps` and turn off every MCP server of the recorder's own.
2. Regenerate the protocol types with `codex app-server generate-ts --experimental` and diff them
   against the previous version.
3. Write a header line (`recording`, `codex` with the `codex --version` output, `transport`,
   `recorded`, `model`, `note`), then `{ t, dir, msg }` with `dir` `out` (client to app-server),
   `in` or `exit`.
4. Scrub: leave out `config/read` exchanges, fold the recorder's own MCP server names into one
   placeholder key, and replace paths, host name, installation id and user agent. Re-record
   `codex/config-read-decoy.json` against a decoy `CODEX_HOME` with an empty `config.toml`, and set its
   header's `codex` to the new version.

Then, for both:

1. Copy the new files into `scripts/provider-stand-ins/claude/tapes/` or `codex/tapes/`.
2. Update `versions.json`. For Claude, also pin the new Agent SDK exactly in `package.json`.
3. Run `node scripts/provider-stand-ins/shapes.mjs`. It lists every message kind and field that
   changed. Check each change against the code that reads it (the chat engines), then accept the
   new shapes with `node scripts/provider-stand-ins/shapes.mjs --write`.
4. Run `npx vitest run scripts/__tests__` and the chat live suites. A test that now fails shows a
   provider change Conduit has to handle.
