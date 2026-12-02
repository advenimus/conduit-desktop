# 006: Secret typing rule (the leak fix)

**What to build:** A secret reference is typed with no question only into a session of its own asset, an asset set to use that credential, or a web page whose address matches the site saved on the entry. Every other destination (the user's own shell, a server the agent picked, another asset, a non-matching page) counts as revealing it and raises an always-ask question, for every caller and in every approval mode. This closes the confirmed leak. It stays on the private integration branch until the whole rework ships.

**Blocked by:** 001 (Set up desktop mutation testing), 002 (Prefactor: every session records where it came from), 004 (Prefactor: one approval queue with no timeout), 005 (Live suite skeletons: approvals and external-agents)

**Status:** ready-for-agent

**Phase:** Phase 1: Secret rule fix and external agent approval

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: own asset types with no question; an asset set to use the credential types with no question; a matching web address types with no question; each other destination raises an always-ask question in every mode; Deny means nothing is typed; the rule covers all seven tools that take a reference (terminal execute, terminal send keys, RDP type, VNC type, website type, website fill input, and the password field of connection open).
- [ ] Live suite `approvals`: typing a secret into a different asset asks first; Deny leaves it untyped; typing into its own asset asks nothing.
- [ ] Before any code is written: list every typing handler that takes a secret reference, and record which ones already check the destination.
- [ ] The rule is enforced in the main process where references are resolved, so every caller (chats later, external agents now) gets it.
- [ ] The knowledge base doc and the features doc state the exact promise: agents use your secrets without seeing them, a secret is only typed into the asset it belongs to, anything else needs your OK. They also say plainly that an agent controlling a server could read what is typed there, and that a script run in a web page weakens the promise on that page.
- [ ] Nothing from this ticket goes to a public branch.
- [ ] Mutation run (StrykerJS, security config) on the security parts touched here (the secret typing rule, first in line for mutation) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
