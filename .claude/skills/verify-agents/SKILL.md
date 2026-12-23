---
name: verify-agents
description: Run only the live approvals and external-agents suites (an outside program connects to Conduit over MCP, uses the vault tools, asks to see a secret, and the question is answered in the app's own dialog) against the real Conduit app and its MCP server. Use after changing agent approvals or the approval queue, the reveal dialog, the secret typing rule, the "Allow external agents" switch, the external agent approval mode, or how the IPC server tells outside programs apart, or when asked to verify approvals or external agents live. Fully isolated; takes about 90 seconds.
---

# /verify-agents: approvals and external-agents suites

Runs `npm run verify:agents` (`node scripts/verify/run.mjs approvals external-agents`). A real
Electron device unlocks a vault, and the harness connects an outside program to it: it starts the
built `mcp/dist` server over stdio itself, with an environment built from nothing, the way an agent
installed on the computer does. Questions the app raises are answered by clicking in the app's own
dialog. The harness reference is `scripts/verify/README.md` (section "External agents and
questions"). Every suite at once is the `verify` skill.

## What it proves

| Suite | Scenario | State | In plain words |
|---|---|---|---|
| `approvals` | `question-answered` | runs | An outside program reads a credential without its value (no question asked), then asks to see the value: the app shows the question naming the program, the credential and the reason; Deny refuses with `APPROVAL_DENIED` and no value; asked again, Allow once returns the value; no question is left waiting. |
| `approvals` | `secret-into-other-asset` | runs | Typing a secret into a different asset asks first; Deny leaves it untyped. Typing it into its own asset's terminal asks too, with the terminal reason; Deny leaves it untyped and Allow once types it. |
| `approvals` | `external-first-answer` | runs | A question from an external agent pops up from Conduit and the first answer wins. |
| `approvals` | `server-trust` | runs | An agent opening an SSH asset on a server not trusted yet asks first with the host key fingerprint; Deny sends no password, Trust and connect trusts the key so the next open asks nothing, and a server whose host key changed is refused without a question. |
| `approvals` | `agent-tab-login` | runs | The user opens a web asset; a tab an outside program opens on another site gets no login filled, and a tab it opens on the site saved in the asset does. A page script on that filled page asks, saying a secret was typed there; Deny runs nothing and Allow once runs it. |
| `approvals` | `single-page-login` | runs | On a single-page app Conduit filled on load, the user's copy button works while no agent has reached the page. Once an outside program reaches it, the page may not write to the clipboard and a screenshot asks (Deny takes none); signed in with no new page but the password shown as text, a read still asks (Allow once reads it, with no value). Once the value is gone, a screenshot and a read ask nothing and the copy button works again. A page script still asks then, saying the page was given a secret a script could still read. |
| `approvals` | `detached-field-login` | runs | A device page keeps its password field in a top-level variable and signs in by drawing the dashboard over the form. After Conduit's fill and the agent's Sign in click, a screenshot and a read ask nothing, but a page script that could read the removed field asks with the page-given-a-secret reason, and Deny hands nothing back. |
| `approvals` | `edited-login` | runs | An outside program fills a web asset's password into its password field with no question, then edits it with keys that ask nothing (Home, Right, a character), so the page holds the secret with one character more; a failed sign-in draws the edited value into a new field. A page script and a read still ask, saying a secret was typed there, and Deny hands back neither the value nor the edited value. |
| `approvals` | `script-residue` | runs | A site's own service worker serves its app script from cache. An outside program's page script is refused a worker of its own but overwrites that cached script. A login page of the site the worker loads in another tab runs the planted code; it is not filled on load, and filling the password asks with the page script reason (Deny fills nothing). Once no page that could run the planted code is left, the site's workers and Cache Storage are removed, and a login page loaded after that runs the site's own code and is filled with no question. |
| `approvals` | `chat-modes` | runs | Inside a chat, Ask, Ask for changes and Full auto each ask for exactly the right actions, and the first answer wins. |
| `approvals` | `full-auto-lock` | runs | On a device that never allowed it, Full auto is locked: the mode menu says where to allow it, and it is refused for external agents, for a scheduled chat and when an agent asks for one. The warning's button works only once its box is ticked; allowed, a chat and an external agent run in Full auto. Turned off, the open chat and external agents are in Ask for changes at once, the next action of the external agent asks, and a scheduled chat keeps its setting. |
| `approvals` | `risky-commands` | runs | A chat in Full auto runs `ls` and `cat` without a question, but `rm` waits: the card names the risk, shows the whole command and offers Deny and Allow once only. Deny leaves the file and tells the agent not to try another way. A line typed in parts asks before the part that sends it, also when a command follows it, and Allow once covers that one command. |
| `approvals` | `answer-from-needs-you` | runs | A question answered from "Needs you" resolves the card in its chat; the first answer wins between the card and the view. |
| `approvals` | `codex-chat-approvals` | runs | The same checks as `chat-modes` in a Codex chat on the Codex stand-in: each mode asks for exactly the right actions, "This asset" covers the next calls of that kind on that asset, an always-ask delete asks in Full auto with Once or Deny only, and Codex got accept or decline for each call, never an "always" choice. |
| `approvals` | `answer-from-notification` | runs | With no window open, a question is answered from a desktop notification (a normal one with Allow once; an always-ask one only offers "Open to answer", which opens its chat on the question). |
| `external-agents` | `outside-program-connects` | runs | An outside program (its MCP server started by the harness, not the app) lists the vault tools and reads the vault with `entry_list`; when it disconnects its MCP server exits. |
| `external-agents` | `switch-off-refuses` | runs | With "Allow external agents" off the program is refused with the message; turned on in Settings it connects; turned off again it is refused. |
| `external-agents` | `activity-names-the-agent` | runs | An outside program's `entry_info` call is in the agent activity log under the name it gave itself, marked self-declared, with the mode that let it run, and the Agent activity view (Tools > Agent Activity) shows it as "Looked at an entry on <entry>" under "<name> (self-declared)". |
| `external-agents` | `one-mode-for-all` | runs | With the switch on, one approval mode covers every external agent and starts at Ask for changes. |
| `external-agents` | `terminal-chat-gated` | runs | A terminal chat is gated like an external agent, and with "Allow external agents" off it behaves as the setting says. |

Chat scenarios run only on the provider stand-ins: their run is wrapped in `onProviderStandIns`
(`scripts/verify/lib/chat-guard.mjs`, see `scripts/verify/README.md`).

A pending scenario is a skeleton: it never runs, shows `PENDING` with its reason, and never counts
as a pass. The change that builds the behaviour replaces its `pending` with a `run`. With `--strict`
a pending scenario fails the run.

## Prerequisites (the harness checks or fixes these itself)

- macOS or Linux, Node 20+, `mcp/` dependencies installed (preflight fails fast with the fix
  otherwise). The build phase compiles `mcp/` into `mcp/dist` each run.
- The runnable scenarios today run in local mode (`needsBackend: false`), so the appwrite phase is
  skipped and Docker is not needed. A scenario that later needs the backend uses the local stack at
  localhost:8085 like the other suites.
- Isolation: its own Vite on a free port (never 1420); each device in `/tmp/cv-<id>/<name>/` with its
  own HOME, app data, Chromium profile and MCP socket, `--use-mock-keychain`. The outside program
  never touches `~/.claude.json` or the user's MCP config. Devices are `ap1` (approvals) and `xa1`
  (external-agents); new scenarios keep the `ap` and `xa` prefixes.

## Run it

```bash
npm run verify:agents
node scripts/verify/run.mjs approvals                          # one suite
node scripts/verify/run.mjs external-agents
node scripts/verify/run.mjs approvals --only question-answered # one scenario
node scripts/verify/run.mjs approvals external-agents --strict # pending scenarios fail
```

Exit code 0 means all runnable scenarios passed including cleanup (pending ones do not fail the
run), 1 means a failure, 2 means bad arguments. Test windows run in quiet mode.

## How long

About 90 seconds: setup about 8 s per run (build and Vite), `question-answered` about 16 s (it waits
6.5 s between two `credential_read` calls for the rate limiter), `outside-program-connects` about 6 s.

## Read the results

The output ends with a table and `RESULT: PASS|FAIL in <time>, <n> pending  (.verify/<runId>/results.json)`.
In `.verify/<runId>/`: `results.json` (`scenarios[]` with `status` `pass`, `fail` or `pending`, and
`pending` holding the reason), `logs/<device>.mcp.log` (the outside program's MCP server stderr and
each call), `logs/<device>.main.log` (the app side: IPC server, approval queue), `shots/`.

## When something fails

1. Read the failing scenario's `steps`, `error`, `<device>.mcp.log` and `<device>.main.log`. Decide:
   app bug, harness bug or environment.
2. Re-run only it: `node scripts/verify/run.mjs <suite> --only <scenario>`.
3. Fix the root cause and add a unit test where the code allows (`electron/ipc-server/__tests__/`,
   `mcp/src/__tests__/`).
4. Never make it pass by weakening an assertion, skipping a scenario, marking a runnable scenario
   pending, or raising a timeout without a measured reason.
5. Finish with the full `npm run verify:agents`. Run every suite (`npm run verify`) only when the user
   asks for it or for a release candidate.

## Cleanup guarantees

The same as every suite: on pass, fail or Ctrl+C the run closes every MCP client, quits every device,
stops its Vite, removes `/tmp/cv-<id>/` and `.verify/<runId>/dist-electron/`, then kills and reports
any process still mentioning the run; any leftover makes the run FAIL. Quick check afterwards:
`find /tmp/ -maxdepth 1 -name 'cv-*'` and `ps ax | grep -F /tmp/cv- | grep -v grep` both print
nothing, unless another run is going.

## Safety rules

- Only the local stack on localhost; never production Appwrite (`appwrite.cloudwise.ca`); never
  `CONDUIT_ENV=production`.
- Never touch the user's dev profile, their running dev app or port 1420, `~/.claude.json`, or the
  Conduit MCP server registered in the user's own agent setup. Only the outside programs the harness
  starts are used.
- Never answer a macOS keychain prompt; only kill processes that belong to the run.

## Report back

One line with the result and time, then passed / total and pending per suite, then each failure with
its root cause and the fix or open question, and the run folder. Quote the `RESULT:` line as printed;
never claim a pass you did not run.
