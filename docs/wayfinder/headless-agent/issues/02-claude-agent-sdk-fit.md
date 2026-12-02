# Claude Agent SDK fit

Type: research
Status: resolved
Blocked by: none

## Question

How well does the Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`, already used by the dormant `ClaudeCodeEngine` in `electron/services/ai/engines/`) fit a native, multi-chat Conduit chat UI? Answer each with sources (SDK docs, package source, changelog):

- Using the user's installed Claude Code versus the SDK's bundled binary: download size per platform, packaging inside Electron (asar, unpacked native files), code signing and notarization on macOS, Windows signing, and how to point the SDK at an existing install.
- `canUseTool`: can it implement three per-chat approval modes (ask for everything / auto-allow reads, ask for changes / full auto) with a few always-ask tools? Can an approval wait minutes for a phone reply without the SDK timing out?
- `sessionStore`: can Conduit own the transcript (store it itself, on disk, encrypted) instead of the CLI's own history files? What exactly gets stored?
- Resume: how a chat is resumed after app restart, and what breaks if the CLI version changes in between.
- In-process tools (SDK MCP server) versus the existing stdio MCP server in `mcp/`: which gives a reliable per-chat agent identity, and what it costs to switch.
- API-key mode: how to run the same engine on a user's own API key, and how the two login modes coexist.
- Several chats in parallel: one process per chat or shared, memory and CPU cost.

Note what the dormant `ClaudeCodeEngine` already covers and what is missing.

## Answer

**Recommendation.** The SDK fits. Build approval modes on `canUseTool` plus `PreToolUse` hooks. Keep the SDK's own transcript files and write Conduit's own display record from the stream (no `sessionStore`). Rewind by forking at a message. Keep the stdio MCP server. Ship API keys first; get Anthropic's answer in writing before the subscription route.

Key findings:

- `sessionStore` cannot be combined with file checkpointing; the SDK throws.
- `canUseTool` can wait with no limit while the app runs. Hooks time out at 600 s. A pending approval dies if the app quits.
- `forkSession` at a message keeps the original. File rewind covers only Write, Edit and NotebookEdit. Nothing undoes remote actions.
- The bundled binary is about 400 MB unpacked per platform. The user's install adds nothing but drifts in version.
- The dormant engine needs a rebuild: no approvals, dead streaming code, in-memory sessions, a spawn built for the old `cli.js`, an old SDK pin.
- Build `env` by hand: a stray `ANTHROPIC_API_KEY` silently beats the subscription.
- One subprocess per chat; measure five in parallel.

The research files disagree. Subscription login rules reads the same Anthropic pages as medium risk and workable now, while asking in writing.

Not verified: subscription route allowed; re-signing counts as "modified"; SDK against older or newer CLIs; hook `ask` in bypass mode; hours-long waits; the `defer` hook through the SDK; `resumeSessionAt` on disk; packaged run of the old engine; installer size.

Findings: branch `research/claude-agent-sdk-fit`, file `docs/research/claude-agent-sdk-fit.md` (local branch, not pushed).
