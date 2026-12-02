# Codex sign-in route

Type: grilling
Status: resolved
Blocked by: none

## Question

OpenAI's docs say app-server authentication has never been permitted for commercial or hosted services. The approved route, Sign in with ChatGPT, has a waitlist for paid apps. The user wants people to use their own ChatGPT plan through their installed Codex, like T3 Code does. (Subscription login rules found T3 Code offers both the user's own `codex login` and its own Sign in with ChatGPT flow. Codex integration path found OpenAI documents a recipe for running `codex app-server` on a Sign in with ChatGPT token, so whether that route can drive the Codex agent should be checked, not assumed.)

Decide, for Codex:

- Ship with API keys only at first.
- Ship the user's-own-install route and accept the risk.
- Wait for OpenAI's answer.

Then the same question in lighter form for Claude, given the two readings of Anthropic's rules: Subscription login rules says medium risk and workable now; Claude Agent SDK fit says start with API keys and ask first.

Use the replies recorded by Ask Anthropic and OpenAI in writing, or its decision not to wait.

## Answer

Decided by the user on 2026-12-02: "Many tools use claude SDK locally (ie. T3 code and Orca) and chatgpt, so lets replicate how they do it. Have a terminal fallback for the chat UI piece."

- Conduit replicates how T3 Code and Orca do it, for both Claude and Codex.
- The native chat UI is powered by the provider's own agent program, installed and signed in by the user on their machine. That is the Claude Agent SDK for Claude and the Codex app-server for Codex. It runs under the user's own plan.
- Conduit never shows a provider login and never handles provider credentials.
- API keys remain an option (settled item 14).
- The user accepts the policy risk recorded in research tickets 01 and 03: OpenAI's wording on app-server authentication for commercial services, and the two readings of Anthropic's rules.
- A terminal fallback is kept for the chat UI. A chat can run as a terminal pane driving the same agent program, as today's app does.

Open details for later tickets:

- When the fallback is used: user choice, automatic on failure, or if a provider objects.
- Terminal-mode chats lack structured approvals, app-owned transcripts and rewind unless designed otherwise.
