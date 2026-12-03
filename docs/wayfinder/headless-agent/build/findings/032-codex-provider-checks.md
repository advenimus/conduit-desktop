# 032 findings: Codex provider checks

Spike for ticket [032](../issues/032-spike-codex-provider-checks.md). Gates ticket [033](../issues/033-provider-stand-ins.md), and shapes [043](../issues/043-restart-recovery.md), [044](../issues/044-codex-chats-stream-a-reply.md), [045](../issues/045-codex-approvals.md), [046](../issues/046-codex-chats-saved-and-resumed.md) and [048](../issues/048-rewind-for-codex-chats.md). Recorded exchanges for the stand-ins are in [032-streams/](032-streams/).

**Short answers.**

1. **Parallel turns on one app-server:** yes. Two chats streamed at the same moment, a chat waiting on an approval did not hold up another chat, and five chats ran tool calls side by side.
2. **Removing the built-in shell tools:** yes for the shell and almost everything else, through per-chat settings. One built-in tool, `apply_patch`, cannot be switched off, but every patch asks first under a read-only sandbox, so Conduit declines it every time.
3. **Ignoring the user's own config:** not with one switch. `codex app-server` has no "ignore user config" option. Conduit can cancel each thing that matters with per-chat settings (verified for the approval reviewer, sandbox, effort, skills, sub-agents, notify program and other MCP servers). The only full isolation is a separate Codex home, and that loses the user's sign-in.
4. **Real tool timeout:** 300 seconds when nothing is set. The source is right and the docs (60 s) are wrong for 0.173. `tool_timeout_sec` per chat works, and the time a user takes to answer an approval does not count against it.
5. **Five chats in parallel:** about 480 MB of memory in total (app-server about 150 MB, the rest is one MCP server process per busy chat and one shared code host). CPU averaged 6 to 11 percent of one core while five chats worked, with short peaks up to 141 percent. This is measured with a stand-in model; see the caveat in Q5.

**Two things the ticket did not ask but every later ticket needs.**

- **The model now calls every tool through "code mode".** For the gpt-6 models in 0.173, the model sees one `exec` tool that runs JavaScript, and calls nested tools from it, Conduit's included (`tools.mcp__<server>__<tool>(...)`). Conduit's tools are "deferred": the model is told the namespace exists and loads the tool on demand. Approvals, `mcpToolCall` items and results look the same to Conduit as before. Verified (run).
- **Without the settings below, a Codex chat runs shell commands with no question asked.** Under the default read-only sandbox, a command that only reads runs at once: the spike ran `echo` with no approval request. Read-only still means the agent can read any file the user can. The settings in Q2 are not optional. Verified (run).

## How this was checked

- **Versions.** `codex-cli 0.173.0` (Homebrew, `/opt/homebrew/bin/codex`). Source read at tag `rust-v0.173.0` (commit `fcff6f6317b59220fa4a928b10c8f75cc706960d`). Protocol types generated from the installed binary with `codex app-server generate-ts --experimental` and `codex app-server generate-json-schema --experimental` (869 v2 type files). macOS 27.2 on arm64, Node 22.23.2. The command is the subcommand `codex app-server`; the `--app-server` flag does not exist (help text read).
- **The owner's Codex login has expired.** `codex login status` prints "Logged in using ChatGPT", but `account/read` answers `account: null`, and a real turn failed with "Your access token could not be refreshed because your refresh token was already used. Please log out and sign in again." (`codexErrorInfo: "unauthorized"`). The spike was not allowed to sign in again, so it did not. That one real exchange is kept as the `signed-out` recording.
- **A stand-in model for everything else.** Every check that needs a model reply ran against a small local stand-in for the OpenAI Responses API: a Node HTTP server on `127.0.0.1` that answers `POST /v1/responses` with canned server-sent events (`response.created`, `response.output_item.added`, `response.output_text.delta`, `response.output_item.done` for messages, `function_call` and `custom_tool_call`, `response.completed`). It was attached per run with `-c model_provider="spike_mock" -c 'model_providers.spike_mock={ name = "spike mock", base_url = "http://127.0.0.1:<port>/v1", wire_api = "responses", request_max_retries = 0, stream_max_retries = 0 }'`. It also logged every request body, which is how the exact tool list the model sees was read (Q2, Q3). Every message between the client and the app-server is real Codex 0.173 behaviour; only the model's words are canned. This is the same method the Codex repo's own tests use (`core/tests/common/responses.rs`).
- **What the stand-in cannot show:** the real provider's rate limits with several chats at once, whether a real model picks Conduit's tools well through code mode, and network cost. These need the owner to sign in again (see "Still open").
- **A throwaway JSON-RPC client** (Node, outside the repo) spawned `codex app-server` over stdio and logged every line. A tiny fake MCP server stood in for Conduit's (`read_note` with `readOnlyHint`, `write_note`, `slow_wait`).
- **The owner's setup was left as it was.** Per-run flags only (`-c notify=[]`, `--disable hooks`, `--disable plugins`, `--disable apps`, and each of the owner's 19 MCP servers set `enabled=false`), so none of the owner's own MCP servers, hooks or notify program ran. `~/.codex/config.toml`, `hooks.json` and `auth.json` have the same hash, size and time before and after. Most threads were ephemeral; the persistent ones were deleted with `thread/delete` (rollout count 113 before and after). Each app-server start did try once to refresh the expired ChatGPT token in the background and logged the failure; nothing else was sent anywhere.
- **Tags.** Verified (run) means a live app-server showed it. Verified (source) means the 0.173.0 source was read. Assumed means neither.

## Q1. Do parallel turns work on one app-server?

**Answer.** Yes. One app-server serves many chats, and their turns run at the same time.

**Evidence.**
- Two threads, both turns started at the same millisecond: both streams delivered their 5 parts at 0.3, 0.7, 1.1, 1.5 and 1.9 s and both finished at 2.3 s. The two streams overlapped for 2.1 s. Verified (run). Recording: `two-chats-at-once`.
- Thread C asked for an approval and was left waiting (`thread/status/changed` with `activeFlags: ["waitingOnApproval"]`). Thread D then ran and finished a whole turn while C's question was still open. C finished after its approval was answered. Verified (run).
- Five threads each ran an 8-second tool call at once: all five finished in 8.2 to 8.3 s, not 40 s. Verified (run).
- `thread/loaded/list` reported 9 loaded threads on the one process. Verified (run).
- Events carry `threadId` on every notification and on `mcpServer/elicitation/request`, so one connection can route each event to its chat. Verified (run and generated types).
- I found no cap on loaded threads in a partial search of the app-server source; I did not prove there is none. The real provider's per-account limits for parallel turns were not tested (the login has expired). Assumed: the plan's normal rate limits apply across all of a user's chats.

## Q2. Can the built-in shell tools be removed?

**Answer.** Yes for the shell, through per-chat settings on `thread/start`, `thread/resume` and `thread/fork`. One built-in tool, `apply_patch`, stays; it asks before every change under a read-only sandbox, and Conduit answers decline.

**What the model is offered.** Read from the request bodies the app-server sent to the stand-in model. With gpt-6 models the model gets code mode: an `exec` tool (JavaScript in a V8 isolate with "no Node, no file system, no network access") plus `wait`, and the real tools are nested inside `exec`.

| Setting | Nested tools left |
|---|---|
| Nothing set (only Conduit's MCP server attached) | `apply_patch`, `create_goal`, `exec_command`, `get_goal`, `list_mcp_resource_templates`, `list_mcp_resources`, `read_mcp_resource`, `update_goal`, `view_image`, `write_stdin`, `clock__curr_time`, plus six sub-agent tools (`spawn_agent`, `send_message`, `wait_agent` and others) |
| The settings below | `apply_patch`, `list_mcp_resource_templates`, `list_mcp_resources`, `read_mcp_resource`, `clock__curr_time` |

Verified (run). Conduit's own tools appear as a deferred namespace (`mcp__<server name>`) in both cases.

**The settings** (per chat, in the `config` map):

```json
{
  "features.shell_tool": false,
  "features.unified_exec": false,
  "features.view_image": false,
  "features.image_generation": false,
  "features.goals": false,
  "features.sleep_tool": false,
  "features.tool_suggest": false,
  "features.memories": false,
  "agents.enabled": false,
  "web_search": "disabled"
}
```

plus `sandbox: "read-only"`, `approvalPolicy: "on-request"` and `approvalsReviewer: "user"` on the request itself.

**Evidence.**
- With the settings, a call to `tools.exec_command(...)` failed inside the script with a `TypeError`: the tool is gone. Without them, the same call ran `echo` and completed with no approval request. Verified (run).
- `apply_patch` comes from the model catalog (`apply_patch_tool_type: "freeform"` for gpt-6-luna and gpt-6.1-sol in the owner's cached catalog), not from a feature switch (`core/src/tools/spec_plan.rs`, `add_core_utility_tools`). Verified (source). Under `sandbox: "read-only"` every patch sent `item/fileChange/requestApproval`; a `decline` reply left the item `declined` and no file was written. Verified (run). Recording: `file-change-declined`.
- `agents.enabled = false` removes the sub-agent tools (`Config::multi_agent_version_override`). Verified (source and run).
- `environments: []` on `thread/start` removed nothing. Verified (run).
- Config gotchas, verified (run): a wrong type fails `thread/start` with `-32600` (for example `tools.update_plan` must be a table); a quoted dotted key such as `mcp_servers."tmux".enabled` makes a new, broken server entry ("invalid transport"); an override cannot empty a table, only change keys in it.

## Q3. Can the user's own config be ignored for Conduit's threads?

**Answer.** Not with one switch. Two ways, and the first is the one to use:

- **(a) Keep the user's Codex home and override everything that matters on every chat.** This keeps the user's own sign-in. It worked for every item checked. What it cannot cover is a setting a later Codex version starts reading, which is one more reason to check the version.
- **(b) Run app-server with a Conduit-owned `CODEX_HOME`.** This ignores the user's config completely, but the user's login is not there, so the user would have to sign in a second time for Conduit. Copying the login across would break the rule that Conduit never touches provider credentials.

**Evidence.**
- `codex app-server` has no ignore option. The CLI passes `LoaderOverrides::default()` for app-server (`cli/src/main.rs`); `--ignore-user-config` exists only on `codex exec` (`exec/src/cli.rs`). The only other path override is a debug-build test variable. Verified (source and `codex app-server --help`).
- `config/read` with `includeLayers` showed the layers app-server uses: the owner's `~/.codex/config.toml` and the system file `/etc/codex/config.toml` (plus a session-flags layer when `-c` flags are passed). Verified (run).
- The owner's config would change a Conduit chat that sets nothing. One thread with no overrides, next to one with Conduit's settings, both on the same app-server, with two decoys set at process level (an extra MCP server and a notify program):

| What the user's config does | Plain thread | With Conduit's settings |
|---|---|---|
| `approvals_reviewer = "auto_review"`: an AI reviewer answers approvals instead of the user | `auto_review` | `user` |
| `default_permissions`: sandbox | `workspaceWrite` | `readOnly` |
| `model_reasoning_effort = "xhigh"` | `xhigh` | `low` (Conduit's choice) |
| Skills catalogue sent to the model every request | 36 KB block | none |
| Sub-agents (`multi_agent_role` block and tools) | present | none |
| Extra MCP server from config | started | not started |
| `notify` program at turn end | ran | did not run |

All verified (run). The owner has 14 enabled MCP servers of their own (19 configured); every one would start and offer its tools in a Conduit chat unless disabled by name.
- **Conduit's settings for this** (per chat, on top of Q2's): `features.hooks = false`, `features.plugins = false`, `features.apps = false`, `notify = []`, `skills.include_instructions = false`, `model_reasoning_effort = "<Conduit's value>"`, and `mcp_servers.<name>.enabled = false` for every server name in the user's effective config. The names come from `config/read` at app-server start; Conduit reads only the names. Verified (run), except `features.hooks = false`, which was not checked with a decoy hook. Assumed.
- **The thread/start reply says what took effect:** `approvalsReviewer`, `sandbox`, `reasoningEffort`, `model` and `instructionSources` (the instruction files loaded). Conduit can check these and refuse to run the chat if any is not what it asked for. Verified (run).
- **Name clash is real:** the owner's config already has an MCP entry called `conduit` (the name today's terminal setup tells users to create). Conduit's chat server must use another name, for example `conduit_app`. Verified (config key names read).
- **Own `CODEX_HOME`:** with an empty home, `config/read` showed no MCP servers and no reviewer, and `account/read` said `account: null`. Auth lives per Codex home: `auth.json` in the home, or a keyring entry whose key is computed from the home path (`login/src/auth/storage.rs`, `compute_store_key`). Verified (run and source).
- **Not checked:** a user-level `AGENTS.md` in the Codex home (the owner's is empty, so there was nothing to see); project config in the chat's working folder (Conduit should start chats in a Conduit-owned empty folder, so there is none); the system file `/etc/codex/config.toml` (an administrator's file; Conduit should leave it alone).
- **History:** chats run through the user's Codex home appear in the user's own Codex history, with `originator` set to `clientInfo.name` and `source: "vscode"`. Verified (run).

## Q4. What is the real tool timeout?

**Answer.** 300 seconds when `tool_timeout_sec` is not set, for 0.173.0. The docs' 60 seconds is wrong for this version. Set `tool_timeout_sec` on Conduit's server entry explicitly anyway.

**Evidence.**
- Source: `DEFAULT_TOOL_TIMEOUT = 300 s` in `codex-mcp/src/rmcp_client.rs`; the server's `tool_timeout_sec` replaces it (`connection_manager.rs`); core passes no per-call timeout (`mcp_tool_call.rs`). Verified (source).
- Run with nothing set, tool sleeping 330 s: the `mcpToolCall` item failed after 300.4 s with "timed out awaiting tools/call after 300s" (`durationMs: 300001`), and the MCP server received `notifications/cancelled` at 300 s. Verified (run).
- Run with `tool_timeout_sec = 5`, tool sleeping 10 s: the `mcpToolCall` item failed after 5.0 s with "timed out awaiting tools/call after 5s", and the MCP server received `notifications/cancelled` ("MCP request cancelled by caller"). Verified (run).
- **The approval wait is not part of the tool timeout.** With `tool_timeout_sec = 5` and the approval answered after 15 s, the tool ran and completed. With no timeout set and the approval answered after 75 s, the tool completed too. Verified (run). This matches the source: approval runs before the call is sent.
- **Code mode adds its own clock.** A tool call that runs longer than about 30 s makes `exec` hand control back to the model with "Script running with cell ID ...", and the model has to call `wait` to keep waiting. That is one more model request. In the 330 s run the stand-in model then called `wait` once with `yield_time_ms: 600000`, and that single wait held for the remaining 269 s until the timeout. Verified (run). A tool waiting on an approval does not hand back at all: during the 75 s approval wait no request went to the model until the approval was answered. Verified (run). How often a real model calls `wait`, and with what wait time, for a Conduit tool that runs long (waiting for a session to connect, a long command) is not known; each hand-back costs a model round trip, and a real model might give up rather than wait. Assumed.

## Q5. What memory and CPU do five chats in parallel use?

**Answer.** About 480 MB in total and a few percent of one core on average, on an Apple Silicon Mac. Most of the memory is one MCP server process per busy chat.

Measured on the app-server process and all its children (RSS, and CPU from cumulative CPU time), sampled every 250 ms:

| State | Processes | Memory (all) | app-server itself | CPU average | CPU peak |
|---|---|---|---|---|---|
| Started, no chats | 1 | 79 MB | 79 MB | 0 % | 0 % |
| Five chats open, idle | 4 | 247 MB | 139 MB | 0 % | 0 % |
| Five chats each running an 8 s tool call | 9 | 475 MB | 150 MB | 5.8 % | 141 % |
| Five chats streaming replies at once | 9 | 476 MB | 153 MB | 10.5 % | 58 % |
| Afterwards, 9 chats loaded, idle | 9 | 477 MB | 154 MB | 0 % | 0 % |

(100 % is one full core.) From the second row on, the figures also hold the four idle chats left from the Q1 checks. Verified (run, stand-in model).

- The 9 processes were the app-server, one shared `codex-code-mode-host`, and seven MCP server processes. MCP server processes start lazily: the five new chats added no process while idle, then each got its own process when its turn called a tool. Two earlier chats that started together shared one process. Plan for one Conduit MCP server process per busy chat. Verified (run). The exact sharing rule was not traced in the source.
- Each fake MCP server is a bare Node process of about 42 MB. Conduit's real MCP server loads more code, so the real total will be higher by the difference times the number of busy chats. Assumed.
- With a real model the app-server also holds network connections and parses longer streams. Assumed: small next to the numbers above. Re-measure once the owner signs in again.

## Other findings

- **Signed-in check:** use `account/read`, not `codex login status`. The CLI said "Logged in" for a login that no longer works; `account/read` said `account: null` and `requiresOpenaiAuth: true`. A turn on a dead login fails with an `error` notification and `turn/completed` status `failed`, `codexErrorInfo: "unauthorized"`. Verified (run). Recording: `signed-out`.
- **`initialize` returns** `userAgent`, `codexHome`, `platformFamily` and `platformOs`. The user agent picks up the terminal Codex was started from; under Electron it will carry Conduit's environment. Verified (run).
- **Approval request shape** (`mcpServer/elicitation/request`): `mode: "form"`, `message` ("Allow the conduit_spike MCP server to run tool \"write_note\"?"), and `_meta` with `codex_approval_kind: "mcp_tool_call"`, `tool_name`, `tool_description`, `tool_params` and `tool_params_display`. No "remember" (`persist`) choice was offered in this setup. A `decline` makes the `mcpToolCall` item `failed` with "user rejected MCP tool call". Every answer is followed by `serverRequest/resolved`. Verified (run).
- **Approval modes per tool work as the research said:** `prompt` asks every time, `writes` runs a tool marked `readOnlyHint` without asking and asks for the rest, `approve` never asks. Verified (run). Recordings: `approval-*`.
- **Process dies with a question open:** after a restart and `thread/resume`, the open turn reads `interrupted` and the question is not asked again. A new turn that calls the tool asks afresh. Verified (run). Recording: `process-dies-mid-approval-part1` and `-part2`.
- **Resume:** `thread/resume` without `excludeTurns: true` sends a `deprecationNotice` ("Full-history hydration is deprecated for paginated threads"). Use `excludeTurns: true` and page with `thread/turns/list`. Verified (run).
- **Fork:** `thread/fork` with `lastTurnId` made a new thread with `forkedFromId` set and 1 turn, and the original kept all its turns. Verified (run). `thread/delete` on a thread a fork still points to fails with "forked history still references it"; delete forks first. Verified (run).
- **Interrupt:** `turn/interrupt` with `threadId` and `turnId` ends a streaming turn as `interrupted`. Verified (run).
- **Not checked:** whether `approvalPolicy: "untrusted"` is still accepted; compaction against fork turn ids; where an "always allow" choice would be saved.

## What tickets 033 to 048 must do

- **033 Provider stand-ins.** Replay the recordings in [032-streams/](032-streams/) through a fake `codex app-server` that speaks the same newline-delimited JSON over stdio. Each file starts with a header line stating the Codex version (`codex-cli 0.173.0`). Fail loudly when the header version differs from the version the test expects, or when a message's method or field names differ from the recording. To re-record after a Codex update: run the same scenarios against the new binary with the same stand-in model method (local Responses stand-in, per-run `-c model_provider` flags), regenerate the protocol types with `codex app-server generate-ts --experimental`, diff them, and scrub the output the same way (no config reads, no paths, host, ids or accounts). The `signed-out` recording is the only one from the real provider; re-record it, and add a real-provider run of `stream-reply`, once the owner signs in again.
- **043 Restart recovery.** Codex does not re-ask a question after its process dies: the turn reads `interrupted`. "Asked again" for a Codex chat means Conduit shows the chat as paused and, on Continue, starts a new turn; the tool call then asks afresh through the same queue.
- **044 Codex chats stream a reply.** Spawn `codex app-server` (subcommand). One process for all chats. Send `initialize` with `experimentalApi: true` and a stable `clientInfo.name`. Check the sign-in with `account/read`, never `codex login status`. On every `thread/start`, `thread/resume` and `thread/fork` send: `approvalPolicy: "on-request"`, `approvalsReviewer: "user"`, `sandbox: "read-only"`, a Conduit-owned working folder, the Q2 settings, the Q3 settings (each user MCP server disabled by name from `config/read`), and Conduit's server under a name that is not `conduit`, with `tool_timeout_sec` set. Then check the reply (`approvalsReviewer`, `sandbox`, `instructionSources`) and refuse the chat if it differs. Route every event by `threadId`. The version check must pin the versions these settings were checked on, because Codex can add new user settings or tools in any release.
- **045 Codex approvals.** Handle `mcpServer/elicitation/request`, `item/fileChange/requestApproval` (always decline), `item/commandExecution/requestApproval` and `item/permissions/requestApproval` (decline; they should not occur with the shell removed), and answer any other server request with an error so no chat hangs. Generate each tool's `approval_mode` from the class map in `mcp/src/tool-classes.ts`; only tools marked read-only can use `writes`. Use `thread/status/changed` `waitingOnApproval` for the "Needs you" state. Long approval waits are safe: no timeout, no extra model requests while waiting.
- **046 Codex chats saved and resumed.** Resume with `thread/resume` and `excludeTurns: true`, re-send the full per-chat settings, then page with `thread/turns/list`. A turn that was running when the process died comes back `interrupted`. Chats live in the user's Codex history too.
- **048 Rewind for Codex chats.** `thread/fork` with `lastTurnId` works and keeps the original. Re-send the full per-chat settings on the fork. To delete a chat, delete its forks first.

## Recordings

In [032-streams/](032-streams/). One JSON object per line: a header line first (recording name, Codex version, model used, what the run shows), then `{ "t": <ms since start>, "dir": "out" | "in" | "exit", "msg": <the JSON-RPC message> }`. `out` is client to app-server. Scrubbed: the `config/read` exchanges (they hold the user's whole config), the user's own MCP server names (folded into one placeholder key), paths, host name, installation id and user agent.

| File | Shows |
|---|---|
| `signed-out` | Real provider: `account/read` null, the turn fails `unauthorized` |
| `stream-reply` | `initialize`, `thread/start` with Conduit's settings, a reply streamed in parts |
| `two-chats-at-once` | Two threads streaming at the same time on one app-server |
| `approval-ask-every-time` | `prompt` mode: one approval accepted, one declined |
| `approval-reads-run-writes-ask` | `writes` mode: the read-only tool runs, the write tool asks |
| `approval-full-auto` | `approve` mode: no question |
| `file-change-declined` | Built-in `apply_patch` asks `item/fileChange/requestApproval`, declined |
| `interrupt` | `turn/interrupt` while a reply streams |
| `resume-part1`, `resume-part2` | Two turns, process exit, a new process resumes and continues |
| `fork-rewind` | `thread/fork` at the first turn; the original keeps every turn |
| `process-dies-mid-approval-part1`, `-part2` | Process killed with a question open; after restart the turn is `interrupted`; a new turn asks afresh; spike threads deleted |

## Still open

- Real-provider checks, once the owner runs `codex login` again: a real model calling Conduit's tools through code mode, parallel turns against the plan's rate limits, the memory figures with real network streams, and a real `stream-reply` recording.
- Whether a real model keeps calling `wait` for a Conduit tool that runs longer than 30 s.
- Whether `features.hooks = false` stops a user's hook (not checked; the owner's own hooks were kept off at process level during the spike).
