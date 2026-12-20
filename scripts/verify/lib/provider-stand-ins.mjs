// Provider stand-ins for a live scenario: ctx.providerStandIns({ claude: [...], codex: [...] }) writes
// the fake `claude` and `codex` into one folder of the run, and its `env` makes a device start them in
// place of any real install (the launcher's CV_PROVIDER_STAND_INS switch, lib/provider-redirect.mjs).

import fs from 'node:fs';
import path from 'node:path';
import { createClaudeStandIn, createCodexStandIn } from '../../provider-stand-ins/stand-in.mjs';

let made = 0;

/**
 * `claude` and `codex` are lists of recording names; leave one out to give the device no such program.
 * `codexUserMcpServers` are the MCP server names the stand-in's config/read reports as the user's own.
 * `codexHoldReply` holds the first Codex reply before its first part until `codex.release()`.
 * `claudeExposeMcpConfig` keeps the Claude chat's real MCP server config (session token included) in the
 * stand-in's log, for a scenario that makes tool calls as the chat's own agent; `codexExposeMcpConfig` does the
 * same for Codex chats (the log's thread entries). `holdName` holds each stand-in's naming reply until its
 * `releaseName()`, so a scenario can act while a chat's name is being made.
 */
export function prepareProviderStandIns(run, { claude, codex, codexUserMcpServers = [], codexHoldReply = false, claudeExposeMcpConfig = false, codexExposeMcpConfig = false, holdName = false } = {}) {
  if (!claude && !codex) throw new Error('providerStandIns needs claude or codex recordings');
  const dir = path.join(run.tmpRoot, `provider-stand-ins-${++made}`);
  fs.mkdirSync(dir, { recursive: true });
  const claudeStandIn = claude ? createClaudeStandIn({ tapes: claude, dir, exposeMcpConfig: claudeExposeMcpConfig, holdName }) : null;
  const codexStandIn = codex ? createCodexStandIn({ tapes: codex, dir, userMcpServers: codexUserMcpServers, holdReply: codexHoldReply, exposeMcpConfig: codexExposeMcpConfig, holdName }) : null;
  return {
    dir,
    claude: claudeStandIn,
    codex: codexStandIn,
    /** For launchDevice(name, { env }): the app runs the stand-ins and reads the stand-in Claude config folder. */
    env: {
      CV_PROVIDER_STAND_INS: path.join(dir, 'bin'),
      ...(claudeStandIn ? { CLAUDE_CONFIG_DIR: claudeStandIn.configDir } : {}),
      ...(codexStandIn ? { CODEX_HOME: codexStandIn.codexHome } : {}),
    },
  };
}

/** Every provider start the device's launcher redirected: [{ program, command, args }]. */
export function providerSpawns(ui, device) {
  return ui.mainEval(device, () => globalThis.__cvProviderSpawns ?? null, undefined, { label: 'read provider starts' });
}
