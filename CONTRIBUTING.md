# Contributing to Conduit

This Apache 2.0 repository includes the Electron desktop app, protocol
handlers, FreeRDP helper, MCP server and pairing relay. Server rules and
schema live in `appwrite/`. Billing and the website live in a separate
repository.

## What we accept

| Welcome | Discuss first |
|---|---|
| Bug fixes | Large refactors |
| New MCP tools with clear use cases | Major architectural changes |
| Protocol fixes (SSH/RDP/VNC/Web) | New connection protocols |
| Docs, typo fixes, examples | Changes to tier enforcement, auth flow |
| Accessibility improvements | Third-party backends / hosted clones |

For anything in the "discuss first" column, open an issue describing your
proposal before starting work.

## Getting set up

Use Node.js 22.18 or later with npm, Python 3 and a running Docker engine
for the local Appwrite backend. Install the build tools for your platform.

- macOS requires Xcode Command Line Tools. Local builds can use ad hoc signing.
- Windows requires Visual Studio Build Tools 2022.
- Linux requires build-essential and GTK3.

```bash
git clone https://github.com/advenimus/conduit-desktop.git
cd conduit-desktop
npm ci
npm ci --prefix mcp
npm ci --prefix relay

# First time only: install the local Appwrite stack for auth and tier data
npm run appwrite:setup

# Start it (later runs):
npm run appwrite:start

# Run the desktop app:
npm run dev:electron
```

The setup script installs the backend dependencies. See the [local Appwrite
guide](docs/LOCAL_APPWRITE.md) for the development stack and the
[FreeRDP build guide](docs/BUILD_FREERDP.md) for the RDP helper.

## Repo layout

```
electron/            Electron main process (TypeScript)
  ipc/               IPC handlers registered with ipcMain
  services/          Sessions, vaults, chats, schedules, memory and pairing
  ipc-server/        Local socket or named pipe for the MCP helper
mcp/                 Standalone MCP server (Node, TypeScript)
  src/tools/         One file per tool category
scripts/agent-helper/ Builds the standalone MCP executable
relay/               WebSocket relay for paired devices
design-system/       Colors, icons and shared UI parts; imports nothing from the app
src/                 React renderer (Vite)
  components/        UI
  stores/            Zustand state
freerdp-helper/      FreeRDP C helper binary + build scripts
appwrite/            Backend: Appwrite `api` function, schema as code, deploy scripts
supabase/            Old Supabase migrations (history only)
```

## Pull request checklist

Before opening a PR:

- [ ] `npx tsc --noEmit -p electron/tsconfig.json` passes
- [ ] `npx tsc --noEmit` (renderer) passes
- [ ] `npm run typecheck:mcp` passes, including MCP tests
- [ ] `npm run typecheck:server` and `npm run test:server` pass for changes to `appwrite/`
- [ ] `npm run typecheck:relay` and `npm run test:relay` pass for changes to `relay/`
- [ ] Relevant unit tests and [live checks](scripts/verify/README.md) pass
- [ ] Feature changes are reflected in the [feature reference](docs/FEATURES.md)
- [ ] `npm run lint` has no new errors
- [ ] Feature or fix is described in the PR body
- [ ] Added or updated tests if the change is non-trivial
- [ ] `npm run test:mutation` passes if you changed a security part (see `docs/MUTATION_TESTING.md`)
- [ ] For UI changes, include a screenshot or short GIF

We do not require Contributor License Agreements. By contributing, you agree
your contribution is licensed under Apache 2.0 (see LICENSE).

## Reporting bugs

Remove secrets, hostnames and personal details from logs and screenshots.
Include the following in the issue.

1. Conduit version (**Settings > General > Updates**)
2. Operating system and version
3. Steps to reproduce
4. What you expected vs. what happened
5. Relevant error messages

## Reporting security issues

Please don't file public issues for security vulnerabilities. See [SECURITY.md](./SECURITY.md).

## Code style

- TypeScript strict mode
- Prefer small, focused files
- No emoji in committed code or comments
- Match surrounding style; we don't publish a formal style guide

## Community

[GitHub Issues](https://github.com/advenimus/conduit-desktop/issues)
