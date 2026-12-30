import type { EngineType } from './engines/engine.js';
import type { McpServerLaunch } from './conduit-mcp-launch.js';

type SetupShell = 'posix' | 'powershell';

export function quoteSetupValue(value: string, shell: SetupShell = 'posix'): string {
  if (/^[a-zA-Z0-9_:./ -]+$/.test(value)) return `"${value}"`;
  const escaped = shell === 'powershell' ? value.replaceAll("'", "''") : value.replaceAll("'", "'\\''");
  return `'${escaped}'`;
}

export function mcpSetupCommand(
  id: EngineType,
  launch: McpServerLaunch,
  socketPath: string,
  shell: SetupShell = 'posix',
): string {
  const flag = id === 'codex' ? '--env' : '-e';
  const env = Object.entries({ ...launch.env, CONDUIT_SOCKET_PATH: socketPath })
    .map(([key, value]) => `${flag} ${key}=${quoteSetupValue(value, shell)}`).join(' ');
  const run = [launch.command, ...launch.args].map((part) => quoteSetupValue(part, shell)).join(' ');
  switch (id) {
    case 'claude-code':
      return `claude mcp add --transport stdio --scope project conduit ${env} -- ${run}`;
    case 'codex':
      return `codex mcp add conduit ${env} -- ${run}`;
  }
}
