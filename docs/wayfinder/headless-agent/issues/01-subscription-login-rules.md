# Subscription login rules

Type: research
Status: resolved
Blocked by: none

## Question

May a paid, open-core desktop app (Conduit) drive the user's own installed, unmodified Claude Code and Codex programs under the user's own subscription login (Claude Pro/Max, ChatGPT plan)?

Find and quote the exact current policy wording from Anthropic (Claude Agent SDK docs, consumer terms, usage policy, any branding or "third-party login" rules) and from OpenAI (Codex SDK, `codex app-server` docs, "Sign in with ChatGPT", terms for commercial or hosted use). For each, answer:

- Is driving the user's own local, signed-in CLI allowed, forbidden, or unclear? Does it matter whether Conduit ships the binary or uses the one the user installed?
- Is written approval or a partner program needed, and how is it obtained?
- How do T3 Code and Orca stay within these rules today (what they ship, what they tell users, any public statements)?
- What does API-key mode require for each provider (where the key is stored, any terms on bring-your-own-key apps)?
- What must Conduit not do (offer its own login screen, proxy traffic, show certain branding)?

Cite primary sources with dates. Flag anything that changed in the last six months.

## Answer

**Recommendation.** Claude: go ahead with conditions on the user's installed binary, and ask Anthropic in writing. Codex: do not ship ChatGPT-plan login through app-server in the paid product yet. Ship Codex with API keys; file the Sign in with ChatGPT interest form.

Key findings:

- Anthropic's legal page does not stop a user signing in to the unmodified Claude Code binary with their own plan. The SDK overview bars third-party claude.ai login unless approved. Neither says which wins.
- Conditions: no claude.ai login screen, never touch tokens, never pay for or pool usage, unmodified binary, no account switching, no "Claude Code" product label.
- Risk: Claude via the user's binary is medium; API keys are low; Codex ChatGPT login via app-server in a paid app is high.
- OpenAI: "App-server authentication has never been permitted for commercial or hosted services."
- T3 Code and Orca cite no approval. Not legal cover.

The research files disagree. Claude Agent SDK fit calls the Claude route a gray area and says ship API keys first. Codex integration path says an in-app Codex API-key login also falls under that sentence and prefers driving the user's own signed-in `codex`.

Not verified:

- Whether Anthropic sees a paid chat UI over the binary as "offering claude.ai login".
- What OpenAI means by "commercial"; whether a saved ChatGPT login counts as app-server auth.
- Whether plan credits cover SDK-launched Claude Code; whether `codex --app-server` works.

Findings: branch `research/subscription-login-rules`, file `docs/research/subscription-login-rules.md` (local branch, not pushed).
