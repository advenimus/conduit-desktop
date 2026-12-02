# Codex integration path

Type: research
Status: resolved
Blocked by: none

## Question

Which way should Conduit drive Codex for a native, multi-chat chat UI: the Codex TypeScript SDK, or the `codex app-server` JSON-RPC protocol (which the dormant `CodexEngine` in `electron/services/ai/engines/` already uses)? Answer with sources (OpenAI docs, the `openai/codex` repo, changelogs):

- Interactive approvals: what each path supports. Can approvals map to the three per-chat approval modes, and can an approval wait minutes for a phone reply?
- Streaming events and resume after app restart, for each path.
- Stability: is app-server a documented, versioned protocol or an internal one? How often has it broken? What do T3 Code and other third-party clients use?
- App-owned transcripts: can Conduit store the chat itself instead of relying on Codex's own rollout files?
- MCP config: how to hand Conduit's MCP tools to Codex per chat, and how the agent identifies itself to them.
- API-key mode versus ChatGPT sign-in, and any limits the auth rules put on each path.
- Binary: bundled versus the user's installed `codex`, size, signing.

List what the dormant `CodexEngine` already covers and what is missing.

## Answer

**Recommendation.** Drive Codex through `codex app-server` JSON-RPC, not `@openai/codex-sdk`. Bundle a pinned `@openai/codex`, with a setting to use the user's install. Conduit writes its own transcript. Rewind with `thread/fork`.

Key findings:

- The SDK wraps `codex exec`, which cancels every MCP tool approval.
- App-server sends MCP approvals as `mcpServer/elicitation/request`. Source shows no timeout on the wait (not tested live). Pending approvals die with the process.
- A per-thread `config` attaches Conduit's MCP server without touching the user's config. Per-tool approval modes map onto the three chat modes. Conduit's tools have no read-only hints, so map from `mcp/src/tool-categories.ts`.
- `thread/fork` keeps the original; `thread/revert` is destructive; `thread/rollback` was removed. None undo tool side effects.
- App-server is labeled "experimental" and version-specific. T3 Code uses it.
- The darwin-arm64 package is about 378 MB unpacked.
- The dormant engine is broken: wrong launch flag, removed rollback, wrong field names, no MCP approvals, one global stream.

The research files disagree. This file's lowest-risk reading is to drive a `codex` the user signed in to themselves, and to ask OpenAI before an in-app API-key login. Subscription login rules says ship Codex with API keys now.

Not verified: parallel turns on one app-server; removing built-in shell tools; ignoring the user's `config.toml`; where "always" is saved; compaction against fork ids; tool timeout (docs 60 s, source 300 s).

Findings: branch `research/codex-integration-path`, file `docs/research/codex-integration-path.md` (local branch, not pushed).
