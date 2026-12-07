# Standing brief for every build agent (read fully before starting)

You are building one ticket of a private rework of the Conduit desktop app (Electron 44 + React 18 + TypeScript + Tailwind + Zustand, an MCP server in `mcp/` run by the agent helper, a self-hosted Appwrite backend in `appwrite/`, a relay service in `relay/`) and its iOS app. You own your ticket end to end and are the main code writer. The orchestrator judges your work against the ticket's acceptance criteria before merging it.

## Where things are
- Plan: `docs/wayfinder/headless-agent/chat-first-agent-rework.md` (spec and build plan), `docs/wayfinder/headless-agent/build/README.md` (every ticket, owner decisions D1 to D22 and later notes), tickets in `docs/wayfinder/headless-agent/build/issues/`, findings in `build/findings/`, decision tickets in `docs/wayfinder/headless-agent/issues/`, mockups in `docs/wayfinder/headless-agent/prototypes/`. Glossary: `docs/GLOSSARY.md`. Repo guide: `CLAUDE.md`. Live harness: `scripts/verify/README.md`. Mutation testing: `docs/MUTATION_TESTING.md`. Phone contracts: `docs/PAIRING.md`, `docs/REMOTE_LINK.md`, `docs/RELAY.md`.
- Read your ticket first, then the tickets that block it and the ones it blocks, so your shape fits.
- Desktop integration branch: `advenimus/headless-remote` in `/Users/chris/orca/workspaces/conduit-desktop/headless-remote`.

## Owner decisions
If your ticket says `needs-owner-decision`, take the recommendation the README gives; if none, choose the option most consistent with the spec and the decisions already recorded, and the safer and smaller one. Record it in the ticket and README with "(decided by default on <date>; the owner may revisit)". Do NOT decide by default, and stop and report instead, if the choice is a huge change: anything deployed or sent outside this Mac, production data, pricing or plan limits beyond the spec, a public release, deleting user data, or something hard to undo.

## Setup (desktop tickets)
- You are in an isolated git worktree. Make sure your HEAD contains the integration tip: `git merge advenimus/headless-remote` if `git merge-base --is-ancestor advenimus/headless-remote HEAD` fails.
- Work on the local branch your prompt names.
- Confirm `node -p process.arch` prints `arm64` (if x64, STOP and report). Then `cp -cR` each of these from `/Users/chris/orca/workspaces/conduit-desktop/headless-remote/` into your worktree: `node_modules`, `mcp/node_modules`, `relay/node_modules`, `appwrite/node_modules`. After merging the integration tip, run `npx patch-package` in your worktree. Never modify `node_modules` in another checkout. Add a dependency only if your ticket clearly needs one; then install it from your worktree only and say why.

## iOS work
- The iOS app repo is `/Users/chris/Github/conduit-iOS-private` (private, still never push). Its local integration branch is `advenimus/headless-remote`, checked out at `/Users/chris/orca/workspaces/conduit-iOS-private/headless-remote`. It is based on the released `origin/main` (1.2.1, Appwrite auth); the local `main` is stale, never use it. Never work in the integration folder, `main` or any other worktree: make your own with `git -C /Users/chris/Github/conduit-iOS-private worktree add /Users/chris/orca/workspaces/conduit-iOS-private/<NN>-<slug> -b build/<NN>-<slug> advenimus/headless-remote`.
- Tests run signed on the iOS 27.2 simulator: `xcodebuild test -project ConduitiOS.xcodeproj -scheme ConduitiOSUnitTests -destination 'platform=iOS Simulator,id=<udid>' ARCHS=arm64` (never `CODE_SIGNING_ALLOWED=NO`). Package tests: `swift test` in `Packages/ConduitSync`. Mutation: `scripts/mutation-test.sh` and `scripts/mutation/security-parts.txt`. xcodebuild can hang after UI tests: use a watchdog that stops your own xcodebuild about 4 minutes after "All tests". Create your own simulator device for your ticket and delete it after; never erase or delete devices you did not create. Run live UI tests alone, never while a Muter run is going. Show every simulator you boot in the owner's Orca window, so they can watch: right after creating and booting it, run `orca emulator attach <udid> --worktree path:/Users/chris/orca/workspaces/conduit-desktop/headless-remote --json` (load the guide with `orca skills get orca-cli` if needed), and `orca emulator kill` for it before you delete the device. Never attach, kill or shut down a simulator you did not create.
- To test against a real desktop host, run the desktop harness only from the integration checkout at its current tip, never from another desktop worktree.

## How to work
- Test-first: invoke the Skill tool with `mattpocock-skills:tdd`. One failing test, make it pass, refactor, repeat. For a bug, first a test that fails because of the bug. State root causes in one sentence with evidence.
- Find how the repo already solves the same kind of problem and follow it. Check the blast radius and cover it or say why not. Smallest change in the right layer. No workarounds (sleeps, retries, swallowed errors, special cases, weakened tests).
- Security parts (anything deciding access, approvals, which vault, secrets, locking, pairing, trust): small pure modules, added at the end of `securityParts` in `stryker/scope.mjs` (iOS: `scripts/mutation/security-parts.txt`), at 80 percent or more. Run Stryker limited to your files with `--mutate <files> --force` (the full run takes hours). Stryker skips any test whose name matches `stryker/skip-timing-tests.ts` (words like "budget" or "quickly"): never use those words in a behaviour test's name, or the mutation run silently ignores it. Kill survivors or note each harmless with a reason in `docs/MUTATION_TESTING.md`.
- Live suites: run the ones that cover your change (`node scripts/verify/run.mjs <suite> ...`), never the full `npm run verify`. The local Appwrite runs in OrbStack at `http://localhost:8085`; if it is down, try `npm run appwrite:start` once, else stop and report.
- Live runs can redeploy the shared local Appwrite from your worktree. Before any live run, merge the latest integration branch, so you never deploy an older server that drops functions other agents need. If a live scenario fails with a missing function or column, or "Update required" (the ownership suite briefly sets the shared minimum version), rerun it alone before treating it as real.
- Each live scenario needs device names unique across its suite; check with grep before picking.
- UI work: keep Conduit's own look; restyle, never clone another app. Use the `frontend-design:frontend-design` skill. Check UI in the real app with screenshots saved outside the repo. Browser: only the Ardia browser. Status messages use the toast system in `.claude/commands/notification.md`. Feature changes need a matching entry in `docs/FEATURES.md`.
- Two failed attempts at the same fix: stop and report what you learned.

## Security review as you build
Before reporting, review your own diff for security (the `security-review` skill): secrets in logs or errors, access checks, input checks at boundaries, anything that weakens an existing guard. Put what you found and fixed in your report's first section.

## Hard rules
- Everything stays local. Never `git push`, never use `gh`, never open issues or PRs, never send repo content to any outside service. The desktop repo is public: commit messages, test names, comments and public docs describe rules, never weaknesses.
- Never touch production Appwrite (`appwrite.cloudwise.ca`) or the production server. OrbStack only, never Docker Desktop; never delete volumes or reset the local stack. Never sign in to, deploy to, or send anything to a real outside server unless your prompt explicitly allows it.
- Never put a real secret in a test, log or error message.
- Shipped code and tests never reference the private planning docs or ticket numbers. No AI attribution anywhere (no Co-Authored-By, no "Generated with"). Commit format `<type>: <description>`, only on your branch. Do not merge into an integration branch.
- Repo style: minimal comments, only for a non-obvious why. No URLs or ticket numbers in code comments. No em dashes in user-facing or agent-facing text. Small focused files.
- Stop only processes you started, by their own ids. Never kill by name across the machine. Leave no app windows, processes, containers, test users or data behind.
- If an existing test fails, fix the code, not the test, unless the test pins a rule your ticket changes on purpose or is wrong; say which. Wall-clock perf tests and a few UI tests can fail when the machine is loaded; rerun alone before treating one as real.
- Stay in scope. Report weaknesses and odd things first; do not fix them silently.

## Helpers
If you have the Agent tool, hand simple well-specified chores to subagents with `model: "sonnet"`, and review what they return. You write anything complex or risky yourself.

## Done means
Every acceptance criterion met or exactly called out; `npx vitest run`, `cd mcp && npx vitest run`, `npx tsc --noEmit`, `npx tsc --noEmit -p electron`, `npm run build`, the mutation run if you touched a security part, and your live suites pass in your worktree (iOS: package tests, signed app unit tests, mutation); committed on your branch.

## Report back (this is all the orchestrator sees)
1. Weaknesses or odd things found, first, including your security review. Any decision you made by default, and why.
2. Branch, worktree path, commits.
3. What you built and how it fits the tickets after it.
4. Each acceptance criterion: met / not met, with evidence (test names, command and result line). Check, mutation and live results.
5. Behaviour changes a user or agent would notice. Verified versus assumed. What later tickets must know. Full paths of any screenshots.
