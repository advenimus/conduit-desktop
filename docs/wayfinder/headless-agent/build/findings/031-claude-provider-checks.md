# 031 findings: Claude provider checks

Spike for ticket [031](../issues/031-spike-claude-provider-checks.md). Gates ticket [033](../issues/033-provider-stand-ins.md). Also changes what [034](../issues/034-live-suite-skeleton-chats.md), [035](../issues/035-claude-install-check-and-sign-in-method.md), [036](../issues/036-tracer-a-claude-chat-streams-a-reply.md), [037](../issues/037-every-claude-tool-call-asks-the-user.md), [040](../issues/040-chats-saved-encrypted-on-the-host.md), [043](../issues/043-restart-recovery.md) and [047](../issues/047-rewind-for-claude-chats.md) must do.

**Short answer.**

1. Long approval wait: yes. An approval held in `canUseTool` for 40 minutes and for 150 minutes was answered and the tool ran. The SDK has no timer on it. Never hold the wait in a hook: a hook that runs past its timeout blocks the call.
2. Resume at a point on disk: yes, three ways, and they differ. `forkSession({upToMessageId})` and `resumeSessionAt` with `forkSession: true` make a new session and leave the original alone. `resumeSessionAt` alone keeps the same session id and makes the new branch the one every later resume follows. Use the fork.
3. Defer hook: works through the SDK, with two traps. Resume must keep the message stream open, or the CLI turns the pending call into a refusal. With two tool calls in one message, the turn still ends deferred, but only the last call is named and the first one is dropped.
4. Plan credits: yes. SDK-launched Claude Code with no API key runs on the user's claude.ai login and is counted in the plan's own usage windows, with paid overage refused. Anthropic's support page (dated 2026-10-30) says the Agent SDK draws from subscription limits.
5. Five chats at once: about 1.6 GB resident memory in total (about 280 MB per Claude process plus about 40 MB per MCP server process), about 0.75 GB by the macOS footprint measure. CPU is small: about 0.65 CPU seconds per chat to start and run a short turn, about 0.2 CPU seconds per chat per 30 seconds idle, and less while an approval waits.

**Weakness found first (not one of the five questions).** `settingSources: []` and `tools: []` are not enough to keep a chat on Conduit's tools. The user's claude.ai connectors (29 on the test account: mail, calendar, drive, payments and more) still connect in the background and arrive at the second turn: 1387 tools, about 290,000 tokens of tool definitions, then a forced compaction and a "Prompt is too long" error. A chat agent could have called the user's own mail or payment connectors. `strictMcpConfig: true` alone fixes it, and so does `settings: { disableClaudeAiConnectors: true }` alone. Set both. Verified by run (see Q0).

## How this was checked

- **Versions.** Claude Code 2.1.335 (the owner's install at `~/.local/bin/claude`, native installer, signed in with a claude.ai plan). Agent SDK `@anthropic-ai/claude-agent-sdk` 0.3.335 (latest on 2026-12-02; its `package.json` pins `claudeCodeVersion` 2.1.335, so SDK and CLI matched). Node 22.23.2, macOS arm64. Model alias `haiku`, which the CLI reported as `claude-haiku-5-5`.
- **Setup.** The SDK was installed with `--omit=optional` in a scratch folder outside the repo, so its bundled binary was absent and every run used the owner's install through `pathToClaudeCodeExecutable`. That also shows the user-install route works. The repo's dependencies were not touched.
- **Options every run used** (after Q0 found the leak):

  ```js
  {
    pathToClaudeCodeExecutable: '<user install>',
    cwd: '<empty scratch folder per chat>',
    settingSources: [],
    tools: [],
    strictMcpConfig: true,
    settings: { disableClaudeAiConnectors: true, syncClaudeAiSkills: false, syncClaudeAiPlugins: false },
    model: 'haiku',
    env: { HOME, USER, LOGNAME, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR, LANG },
    includePartialMessages: true,
    permissionMode: 'default',
    canUseTool,
    mcpServers: { conduit_probe: { type: 'stdio', command: '<node>', args: ['<probe server>'], alwaysLoad: true } },
  }
  ```

  The probe server is a small stdio MCP server with three tools: `echo`, `list_hosts` (marked read only) and `delete_entry`. It stands in for Conduit's `mcp/` server.
- **Prompts.** Streaming input (an async queue that stays open), as the dormant engine already does.
- **Usage.** 33 short queries. The SDK's estimate of the whole spike is 0.60 US dollars at list price, 0.59 of it from the first run that hit the connector leak. Under a plan sign-in that is plan usage, not a bill.
- **Owner's setup.** No global config, settings or login were changed. The connector switches were passed per run. The CLI wrote session files under `~/.claude/projects/` for the scratch folders, as every Claude run does; those folders were deleted at the end (see Clean-up). No credential was printed or copied; account details were read only as yes or no, or redacted.
- **Tags.** Verified (run) means a real run showed it. Verified (SDK) means read in the installed SDK's `sdk.d.ts` or `sdk.mjs`, or in Anthropic's docs fetched on 2026-12-02. Assumed means neither.

## Q0. Do `settingSources: []` and `tools: []` keep a chat on Conduit's tools?

**Answer.** No. The claude.ai connectors of the signed-in account still load. Add `strictMcpConfig: true` and `settings: { disableClaudeAiConnectors: true }`.

**Evidence.**

- First run with only `settingSources: []` and `tools: []`: the first `system/init` listed 2 tools and 1 MCP server. The second turn's `system/init` listed 1387 tools and 30 MCP servers (29 with source `claudeai`). That turn sent about 290,000 tokens of tool definitions, compacted, and ended with "Prompt is too long". Built-in tools stayed off throughout. Verified (run).
- A no-turn check (`q.mcpServerStatus()` 20 seconds after start, no model call): baseline 30 servers (29 `claudeai`); `strictMcpConfig: true` 1; `disableClaudeAiConnectors: true` 1; both 1. Verified (run).
- `disableClaudeAiConnectors` is a settings key: "When true in any settings source, claude.ai MCP cloud connectors are not auto-fetched or connected" (`sdk.d.ts` line 8022). `strictMcpConfig` maps to `--strict-mcp-config` (`sdk.d.ts` line 2533). Verified (SDK).
- The connectors connect in the background, so the first `system/init` looks clean. A test that only checks the first init would pass while the leak is there. Verified (run).

## Q1. Can the tool approval callback wait for hours without failing?

**Answer.** Yes. A pending `canUseTool` has no timer in the SDK or the CLI. Holds of 1.5, 40 and 150 minutes were answered and the tool ran. A pending approval costs almost nothing while it waits. Hooks are different: a hook past its timeout blocks the call, so the wait must never sit in a hook.

**Evidence.**

- Types: "permission prompts have no park deadline" (`sdk.d.ts` line 244). Docs: "The callback can stay pending indefinitely" (agent-sdk user-input page). Verified (SDK).
- `sdk.mjs` handles the `can_use_tool` control request by awaiting the host callback with an abort signal and no timer. Verified (SDK).
- Runs: `canUseTool` held the approval, then answered allow; the MCP server had a per-call `timeout` of 60 seconds.
  - 1.5 minutes: the tool ran and the reply came. Verified (run).
  - 40 minutes: answered at 2,402 seconds; the tool ran 0.8 seconds later and the reply was "echo: after the wait". The same MCP server process (one pid) started at the beginning and served the call at the end, so the 30-minute stdio idle window did not close it. The Claude process sat at about 0 percent CPU and 180 to 230 MB resident memory throughout. Verified (run).
  - 150 minutes: answered at 9,003 seconds; the tool ran and the reply "echo: after the wait" came 2.2 seconds later, with no retry or error on the way. Again one MCP server process served the whole run, and the Claude process stayed near 0 percent CPU and about 185 to 330 MB resident memory. Verified (run).
  - The abort signal never fired in any of them. Verified (run).
- Because the 1.5 minute hold passed a 60 second tool timeout, the approval wait is not counted against the MCP tool timeout. Verified (run).
- Hook timeout: a `PreToolUse` hook with `timeout: 3` that answered after 8 seconds. The call did not run. The agent got the tool result "PreToolUse hook did not respond before its timeout (host client may be unreachable). The tool call was not executed", tried again, hit the same, and gave up. Verified (run). This is newer behaviour than the research note: since Claude Code 2.1.210 a timed-out `PreToolUse` hook blocks the call (agent-sdk hooks page, "Hook timeout"). The default hook timeout is 600 seconds. Verified (SDK).
- Not tested: an approval pending across a sleep of the Mac, or across the end of the plan login (the test login ends on a date two weeks out).

## Q2. Does resuming at a point on disk work?

**Answer.** Yes. A new process can resume a saved session at an earlier message. The three ways behave differently:

| Way | Session id | Original session | Message ids |
|---|---|---|---|
| `forkSession(id, { upToMessageId })`, then `resume` the new id | New | Unchanged, byte for byte | All new (remapped) |
| `resume` + `resumeSessionAt` + `forkSession: true` | New | Unchanged, byte for byte | New |
| `resume` + `resumeSessionAt`, no fork | Same | File grows. The new branch becomes the chain that `getSessionMessages` and every later plain resume follow. The old turns stay in the file and can only be reached by forking at an old message id. | Kept |

Use `forkSession({ upToMessageId })` for rewind, as the spec already says.

**Evidence** (one session: three turns, APPLE, BANANA, CHERRY; then each way at the last assistant message of turn 1; then "List every word I asked you to remember"). All verified (run).

- Stream ids match the disk: every `assistant` uuid from the stream and every prompt uuid Conduit supplied on its `SDKUserMessage` appeared in `getSessionMessages`. So Conduit can keep its own message ids mapped to SDK uuids from the stream.
- `forkSession`: new id; 2 messages on the fork; 0 of its uuids reused from the original; original file hash unchanged. Resumed in a new process, the agent answered "APPLE". `sdk.d.ts` line 904: "Fork a session into a new branch with fresh UUIDs", and "Forked sessions start without undo history (file-history snapshots are not copied)". Verified (SDK).
- `resumeSessionAt` + `forkSession: true`: new id, answer "APPLE", original file hash unchanged.
- `resumeSessionAt` alone: same id, answer "APPLE". The file went from 34 to 48 lines (appended, not truncated). `getSessionMessages` then returned 4 messages: turn 1 and the new turn. A later plain `resume` of the same id also answered "APPLE". A `forkSession` at the old turn 3 message id still returned all six old messages.
- `resumeDropsTurn` naming turn 2 while the cut also dropped turn 3: refused with an `error_during_execution` result starting "Resume rejected by --resume-drops-turn", then the iterator threw. The guard covers one turn only. The types say to treat a refusal as final, not retry (`sdk.d.ts` line 2319). Verified (run and SDK).
- Plain resume in a new process after the first process ended: the agent recalled the code word. Verified (run).

## Q3. Does the defer hook work through the SDK?

**Answer.** Yes, with limits. A `PreToolUse` hook that returns `defer` ends the turn with `stop_reason` and `terminal_reason` `tool_deferred` and a `deferred_tool_use` of `{ id, name, input }`. A later process resumes the session, the hook fires again for the same call id, and `allow` runs the call. But:

- **Keep the message stream open on resume.** If the resume sends no message and closes its input at once, the CLI answers the pending call with "The user doesn't want to take this action right now. STOP what you are doing and wait for the user to tell you how to proceed.", even when the hook said `allow`, and refuses every retry the same way without asking the hook. With the input left open and no message, `defer` again ends the turn deferred again, and `allow` runs the call.
- **Two tool calls in one message.** The docs say `defer` is then ignored. In this run the hook fired for both calls, both answered `defer`, and the turn still ended `tool_deferred`, naming only the second call. On resume with `allow`, the second call ran; the first was gone and the agent issued it again as a new call.
- **The MCP server must be there on resume.** Resumed without the server: `stop_reason` `tool_deferred_unavailable`, and the process exited with code 1, which the SDK throws as an error.
- **A message sent with the resume.** Hook `allow`: the deferred call ran first, then the agent answered the message (two runs, same result). Hook `defer` again: the turn ended deferred again, then the agent answered the message without running the call, as the docs say.

**Evidence.** All verified (run): runs `defer-1`, `A1` to `H2` in `05-defer`. The `defer-and-resume` stream in `031-streams/` holds the clean case. Docs: Claude Code hooks page, "Defer a tool call for later". Verified (SDK).

**Recommendation.** Do not build on `defer`. Conduit's normal path is `canUseTool` with no time limit (Q1). After a crash or quit, Conduit re-asks from its own saved record (see Q3b and ticket 043). `defer` only helps a host that wants to exit on purpose while waiting, which Conduit does not need.

### Q3b. A process that dies while an approval is pending

Not one of the five questions; ticket 043 and the stand-ins need it. Verified (run).

- `SIGKILL` of the Claude process while `canUseTool` was pending: the SDK iterator threw "Claude Code process terminated by signal SIGKILL".
- Resume with the input open and no message: nothing happened for 20 seconds. The call is not re-asked by itself.
- Resume with the message "The app restarted. Continue where you left off.": the agent issued the same call again with a new tool call id, `canUseTool` asked again, the call ran.
- On the saved chain after that resume, the killed call is gone. In its place is a synthetic assistant message "No response requested." So the provider's transcript does not keep the pending question. Conduit's own saved record must.
- Whether the agent retries depends on the model reading the message. Haiku did here; that is one run.

## Q4. Do the user's plan credits cover SDK-launched Claude Code?

**Answer.** Yes. With no API key in the child's environment, SDK-launched Claude Code runs on the user's claude.ai login and is metered in the plan's own usage windows. Paid overage was refused on the test account, so nothing could be billed beyond the plan.

**Evidence.**

- No `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN` or cloud-provider switch in the parent environment (checked as set or unset only), and the child's `env` was built by hand. Verified (run).
- `claude auth status --json`: `authMethod` `claude.ai`, `storedClaudeAiLogin` true, a Max plan. Personal fields redacted when read. Verified (run).
- `system/init` `apiKeySource` was `none` on every run. That value also covers a bearer token or a cloud provider, so alone it does not prove a plan login (`sdk.d.ts` line 6861). Verified (run and SDK).
- `query.accountInfo()` returned `apiProvider: 'firstParty'` and a plan name. Verified (run).
- Every `result` carried `credential_expires_at`, which the types say is set only for a claude.ai login (`sdk.d.ts` line 6718, `SDKResultSuccess`). Verified (run and SDK).
- Every turn emitted a `rate_limit_event` with `rateLimitType: 'seven_day'`, the plan's window utilisation, `overageStatus: 'rejected'` and `isUsingOverage: false`. That event is "Rate limit information for claude.ai subscription users" (`sdk.d.ts` line 6467). Verified (run and SDK).
- Anthropic support, "Use the Claude Agent SDK with your Claude plan", dated October 30, 2026: "when you're signed in with your Claude plan, the Claude Agent SDK and claude -p still draw from your subscription limits", and the June 15, 2026 update: "Claude Agent SDK, claude -p, and third-party app usage still draw from your subscription limits". Verified (SDK, fetched 2026-12-02).
- `total_cost_usd` and `modelUsage[].costUSD` are list-price estimates (`costBasis: 'list'`) even under a plan login. Not a bill. Verified (run).
- This answers billing only. Whether Anthropic allows a third-party app to drive the user's plan this way is still the open policy question (AR7, decision ticket 01).

## Q5. What memory and CPU do five chats in parallel use?

**Answer.** About 1.6 GB resident memory, or about 0.75 GB macOS footprint, for five short chats with one MCP server each. CPU is small and mostly at start and while a turn streams.

**Evidence.** All verified (run). Measured with `ps` (resident memory, CPU time) and `footprint` per process, on this Mac while other agents were also running.

| Measure | 1 chat | 5 chats |
|---|---|---|
| Claude processes | 1 | 5 |
| MCP server processes | 1 | 5 |
| Time to `system/init` | 0.48 s | 0.46 to 0.49 s each |
| Wall time for one turn with a tool call (all at once) | 2.0 s | 2.8 s |
| Claude resident memory after one turn | 281 MB | 1399 MB |
| Claude footprint after one turn | 141 MB | 700 MB |
| MCP server resident memory (probe) | 42 MB | 209 MB |
| MCP server footprint (probe) | 13 MB | 65 MB |
| Claude CPU for start plus one turn | 0.6 s | 3.2 s |
| Claude CPU over 30 s idle | 0.2 s | 1.0 s |
| Claude CPU over 30 s with an approval pending in every chat | 0.1 s | 0.5 s |
| Host Node process (the SDK) | about 75 MB | about 80 MB |

- Resident memory per Claude process dropped to about 180 to 230 MB after some minutes of waiting (long-wait ticks), while the footprint stayed near 140 to 150 MB.
- The MCP numbers are for the small probe server. Conduit's real `mcp/` server is larger; not measured. Assumed: add its own footprint per chat.
- Short sessions only. Anthropic's hosting page says memory grows with session length and suggests recycling processes. Not measured here.

## Other things learned

- **Approval modes fit `canUseTool` alone.** With `permissionMode: 'default'`, no allow rules and no settings loaded, every MCP tool call reached `canUseTool`, including `list_hosts`, which the server marked read only. So Conduit can decide Ask, Ask for changes and Full auto inside its own callback: answer by mode when the class map allows, otherwise ask the user, and always ask for the always-ask tools. No `bypassPermissions` and no hooks are needed. Verified (run, `mode-*` streams).
- **Do not echo `suggestions`.** Every `canUseTool` call offered an "always allow" rule with destination `localSettings`. Returning it as `updatedPermissions` would write `.claude/settings.local.json` in the chat's folder. Verified (run).
- **`canUseTool` gets useful labels.** `displayName` (for example "Echo"), `mcpServer: { name, source }` and `requestId`. Key trust on `source`, not the name (`sdk.d.ts` line 264). Verified (run and SDK).
- **A denial with a note reaches the agent** as an error tool result carrying the note text, and the `result` lists it in `permission_denials`. Verified (run).
- **Thinking streams as blocks.** Haiku sent `thinking` blocks with empty text and a `signature_delta`, plus `system/thinking_tokens` counts. A chat UI shows "thinking" without text. Verified (run).
- **The init message has more than one copy per chat.** A new `system/init` arrives at the start of every turn. Verified (run).
- **An error result also throws.** When a turn ends in an error result, the SDK yields the `result` and then the iterator throws. The engine must handle both. Verified (run).
- **Closing the input stream refuses tool calls.** The dormant engine's push queue already keeps it open; keep that. Verified (run, Q3).

## What tickets 033 to 047 must do

- **033 Provider stand-ins.** Replay the streams in `031-streams/` (format below). Fail loudly on a changed shape or a header version that differs from the installed Claude Code. Cover: Ask allow and deny with a note; the three modes; resume after restart; fork rewind (new session id and new message ids); in-place `resumeSessionAt` (to show why it is not used); a process killed mid-approval (no re-ask by itself; the old call gone from the chain); a hook timeout; a long wait. The stand-in must also act out two CLI rules found here: an error result is followed by a throw, and closing the input refuses pending calls. Re-record with the option block above whenever Claude Code or the SDK version changes (see "How to re-record").
- **034 Live suite skeleton: chats.** Nothing extra beyond 033.
- **035 Install check and sign-in method.** Build `env` by hand (the list above worked). Show the sign-in method from `query.accountInfo()` (`apiProvider`, `tokenSource`, `apiKeySource`) and `credential_expires_at` on results, not from `apiKeySource` alone, which says `none` for a plan login and for some other methods too. Never show the email or organisation that `accountInfo()` also returns, or redact them. `claude auth status --json` gives the same without starting a session. The installed SDK and the user's Claude Code matched here (0.3.335 and 2.1.335); behaviour across a version gap was not tested.
- **036 Tracer.** Pass `strictMcpConfig: true` and `settings: { disableClaudeAiConnectors: true }` as well as `settingSources: []` and `tools: []`. The integration test must assert those options, because the first `system/init` looks clean even when the leak is there. The real-provider check should read `mcpServerStatus()` some seconds after start and expect only Conduit's server. Set `alwaysLoad: true` on Conduit's server (or check tool search) so its tools are in the prompt. One Claude process plus one MCP process per chat.
- **037 Every tool call asks.** Use `permissionMode: 'default'` and answer in `canUseTool`. Hold the wait there, never in a hook. Do not return the offered `suggestions`. Keep the input stream open for the life of the chat.
- **038 Approval modes** (not in the list but affected). Implement the modes inside `canUseTool`; no `bypassPermissions`. In Full auto, the always-ask check is Conduit's own code.
- **040 Chats saved.** Map Conduit message ids to the SDK uuids from the stream; they match what is on disk. Save pending questions in Conduit's own record: the provider's transcript drops a call whose process died.
- **043 Restart recovery.** After a crash, a pending approval is not re-asked by the CLI. Conduit re-asks from its own record, and on Continue resumes the session with a message that tells the agent the app restarted; the agent then issues the call again, which reaches `canUseTool` like any other call. Do not rely on `defer`. Expect the iterator to throw on a killed process.
- **047 Rewind.** Use `forkSession(id, { upToMessageId })`, then resume the new id. The fork has new message ids: read them with `getSessionMessages(newId)` and remap Conduit's ids. Do not use `resumeSessionAt` without `forkSession: true`: it moves the same session onto the new branch. The fork drops file-history snapshots (Conduit does not use file rewind anyway).

## Recorded streams

Saved in [031-streams/](031-streams/). One JSON object per line: `{ ms, kind, data }`, `ms` counted from the start of the run.

- `header`: scenario, a short note, `claudeCodeVersion`, `agentSdkVersion`, model, date, options used.
- `process`: start of a new provider process inside one file (resume after restart).
- `sdk`: one `SDKMessage` exactly as the SDK yielded it, including `stream_event` deltas. Some scripts add a `label` field naming the sub-run.
- `canUseTool`: what the SDK passed to the callback (tool name, input, `toolUseID`, `requestId`, and more). `canUseToolAnswer`: what the host returned.
- `hook`: a `PreToolUse` callback and the decision returned.
- `kill`, `closeInputAfterWait`, `tick`, `state`, `run`, `summary`, `accountInfo`, `done`: notes from the recording script (process killed, input closed, long-wait progress, session file state, totals).

| File | Scenario |
|---|---|
| `ask-allow-deny.jsonl` | Ask mode: allow once, then deny with a note |
| `mode-ask.jsonl` | Ask: a Look tool and an Act tool both ask |
| `mode-ask-for-changes.jsonl` | Look answered by mode, Act asks |
| `mode-full-auto.jsonl` | Look and Act answered by mode, always-ask asks and is denied |
| `resume-after-restart.jsonl` | One turn, process ends, a second process resumes from disk |
| `fork-rewind.jsonl` | Three turns, `forkSession` at turn 1, resume of the fork |
| `resume-session-at-in-place.jsonl` | `resumeDropsTurn` refusal, in-place `resumeSessionAt`, later plain resume |
| `process-dies-mid-approval.jsonl` | Process killed while an approval waits, then resumes |
| `defer-and-resume.jsonl` | `defer`, resume with open input: defer again, then allow |
| `defer-resume-with-message.jsonl` | `defer`, resume with a message: allow runs the call first; defer again skips it |
| `defer-resume-input-closed.jsonl` | Resume with the input closed: calls refused; resume without the MCP server; two calls in one message |
| `hook-timeout-blocks-call.jsonl` | A hook past its timeout blocks the call |
| `long-wait-40m.jsonl` | One approval held 40 minutes, then allowed (stream events left out) |
| `long-wait-150m.jsonl` | One approval held 150 minutes, then allowed (stream events left out) |

**What was removed.** Home and scratch paths became `/home/user` and `/work`; every UUID was replaced by a fixed placeholder, consistently within one file; the user's name, email, organisation and plan name; thinking signatures; plan usage numbers and reset times (fixed values); login end date; the init lists of skills, slash commands, agents and plugins; `memory_paths`. Tool call ids (`toolu_...`) and API message ids (`msg_...`) are kept; they are random per call. The run that hit the connector leak is not saved, as it listed the user's connectors.

**How to re-record.** Install the SDK version to test in a scratch folder outside the repo with `--omit=optional`, point `pathToClaudeCodeExecutable` at the installed Claude Code, use the option block above with a small stdio MCP server, run each scenario, then scrub as listed and check the result for paths, names, emails and tokens before committing. Update the header versions. Keep runs short and on a small model.

## Not verified

- The SDK against a Claude Code older or newer than its own pinned version.
- An approval pending across the Mac sleeping, or across the end of the plan login.
- Memory growth over a long chat, and the real `mcp/` server's memory.
- Windows and Linux. Everything here ran on macOS arm64.
- Whether the model always re-issues a call after a crash and a "continue" message (one run, Haiku).
- Anthropic's policy view of a third-party app driving the user's plan (AR7).

## Clean-up

- The SDK install, scripts and raw recordings stayed in the session scratch folder, outside the repo.
- The CLI's session folders for the scratch working folders under `~/.claude/projects/` were deleted. Nothing else in `~/.claude` or `~/.claude.json` was edited by hand. The CLI itself may have noted the scratch folders as projects in `~/.claude.json`, as it does for any folder it runs in; that was left alone.
- No process is left running.
