# Contributing to Conduit

Thanks for your interest in Conduit. This repo is the Apache 2.0 client — the
Electron desktop app, protocol handlers (SSH/RDP/VNC/Web), FreeRDP helper, and
the MCP server that AI agents connect to. The server rules and schema live in
`appwrite/` (as the SQL in `supabase/` did before); billing and the website live in
a separate proprietary repo.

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

Prerequisites:
- Node 22.12+
- Docker Desktop (for the local Appwrite backend)
- macOS: Xcode Command Line Tools. Windows: Visual Studio Build Tools 2022. Linux: build-essential + GTK3.
- Apple Developer ID if you want to produce signed macOS builds (optional; ad-hoc signing works for local development)

```bash
git clone https://github.com/advenimus/conduit-desktop.git
cd conduit-desktop
npm install

# First time only: install the local Appwrite stack for auth and tier data
npm run appwrite:setup

# Start it (later runs):
npm run appwrite:start

# Run the desktop app:
npm run dev:electron
```

See `docs/LOCAL_APPWRITE.md` for the full local-backend setup.

## Repo layout

```
electron/            Electron main process (TypeScript)
  ipc/               IPC handlers registered with ipcMain
  services/          Domain services (vault, ssh, rdp, vnc, web, ai engines)
  ipc-server/        Unix socket server used by the MCP binary
mcp/                 Standalone MCP server (Node, TypeScript)
  src/tools/         One file per tool category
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
- [ ] `cd mcp && npx tsc --noEmit` passes
- [ ] `npm run test:server` passes if you changed `appwrite/`
- [ ] `npm run lint` has no new errors
- [ ] Feature or fix is described in the PR body
- [ ] Added or updated tests if the change is non-trivial
- [ ] `npm run test:mutation` passes if you changed a security part (see `docs/MUTATION_TESTING.md`)
- [ ] For UI changes, include a screenshot or short GIF

We do not require Contributor License Agreements. By contributing, you agree
your contribution is licensed under Apache 2.0 (see LICENSE).

## Reporting bugs

Open an issue with:
1. Conduit version (Settings → About, or the app menu)
2. Operating system and version
3. Steps to reproduce
4. What you expected vs. what happened
5. Any console errors (View → Toggle Developer Tools → Console)

## Reporting security issues

Please don't file public issues for security vulnerabilities. See [SECURITY.md](./SECURITY.md).

## Code style

- TypeScript strict mode
- Prefer small, focused files
- No emoji in committed code or comments
- Match surrounding style; we don't publish a formal style guide

## Community

- Issues: https://github.com/advenimus/conduit-desktop/issues
- Discussions: https://github.com/advenimus/conduit-desktop/discussions
