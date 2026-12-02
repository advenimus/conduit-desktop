# Chat app patterns

Type: research
Status: resolved
Blocked by: none

## Question

How do T3 Code, Orca, and the Claude desktop app (plus the Codex app if useful) handle these, so the desktop layout prototype has real patterns to react to?

- Chat list: how chats are listed, grouped (by project, date, status), searched, pinned, and shown as running or waiting.
- Parallel chats: how several running agents are shown at once and how the user sees which one needs them.
- Approval prompts: where they appear, what they show, the choices offered, and how "always allow" works.
- Live tool and session views: how tool calls, terminals, browsers or remote screens are shown inside or beside the chat, and how the user takes over.
- Phone remote control: any way these apps let a phone view or drive a desktop agent, and what that looks like.

Capture screenshots or precise descriptions for each, with sources and dates. End with a short list of patterns worth copying and patterns to avoid for Conduit.

## Answer

**Recommendation.** Borrow patterns, never looks. Copy: a "needs you" view apart from the chat list; inline approval cards with a small fixed set of choices; deny rules that beat allows; a strict default mode; a rewind menu that says what each action restores; the phone as a remote control over a relay.

Key findings:

- Apps running parallel agents add a separate "needs you" surface. Running, waiting and unread are distinct states.
- Approval choices recur: once, this chat, always for a narrow scope, deny, deny with a reason. Some prompts have no "always"; reveals fit that class.
- Rewind: Claude splits conversation from file restore and puts the old prompt back in the box. Fork is a separate "keep the original" action.
- No product documents a card that opens to a full tab, or a take-over protocol. That is new design.
- Phones pair with a short-lived QR (10 minutes in T3 Code and Orca), then a revocable device token. Secrets stay on the host.
- Scheduled runs open as ordinary chats; Codex fails closed when unattended.
- Avoid: full access by default, "always allow" for reveals, per-turn snapshots, rewind as a safety net, terminal-only chat, "needs you" hidden in an unread dot.

Not verified:

- No screenshots seen; tool-card anatomy and long output are undescribed.
- Take-over in any product.

Findings: branch `research/chat-app-patterns`, file `docs/research/chat-app-patterns.md` (local branch, not pushed).
