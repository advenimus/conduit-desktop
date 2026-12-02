# Secret references bypass reveal approval

Type: grilling
Status: resolved
Blocked by: none

## Question

A read-only code review on 2026-12-02 confirmed that an agent can have a `{{secret:}}` or `{{cred:}}` reference resolved into any destination it controls (its own local shell, a host it picks with `connection_open`, a web page) with no approval prompt. `substitutePayload` in `electron/ipc-server/secret-guard.ts` and `secret-resolver.ts` check only that the vault is unlocked, never the destination. Output scrubbing is exact-match only and does not cover screenshots, usernames or one-time codes. `docs/KNOWLEDGE_BASE.md` says agents never receive the value. Trusted vault key storage found the same gap and called it the biggest risk of trust.

The user decided this is a must-fix in phase one of the rework, not a separate hotfix.

- What rule ties a secret to the places it may be typed: sessions opened from its own entry, its own host, or something else?
- What happens for any other destination: the same approval as a reveal, a block, or something else?
- How this interacts with trusted vaults, the per-chat approval modes, and full-auto chats.
- What the docs (`docs/KNOWLEDGE_BASE.md` and the product copy) should promise once it is fixed.

## Answer

Decided with the user on 2026-12-02.

1. A secret is typed with no prompt only into a session of the asset it belongs to, or of an asset that is set to use that credential. Any other destination (a local shell, a host the agent picked, another asset) counts as a reveal and asks the user, in every approval mode including Full auto. So it is an always-ask action.
2. For web assets, the secret is typed only when the page's address matches the site saved on the entry, like a password manager. Any other page asks.
3. The product promise becomes: "Agents use your secrets without seeing them. A secret is only typed into the asset it belongs to. Anything else needs your OK." The docs must also say plainly that an agent with control of a server could still read what is typed there.
4. This is a must-fix in phase one of the rework, not a separate hotfix. Keep it quiet until shipped, because the repo is public.

### Carried to other tickets

Open details, not decided here.

- External agents: the same rule applying to them (External agents under the new trust model).
- Approval prompt for an off-asset secret: how it looks on the desktop with no window, and on the remote (Approval rules).
- Output scrubbing stays an accident guard only. It does not cover screenshots, usernames or one-time codes.
- Correct the wording in `docs/KNOWLEDGE_BASE.md` and `docs/FEATURES.md` at build time.
- Tests for this rule are first in line for mutation testing (Test strategy).
