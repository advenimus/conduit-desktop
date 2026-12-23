// How a terminal chat starts: the user's own Claude Code or Codex as the install check found it,
// with the environment built for provider programs (so a stray API key never reaches it) and a
// terminal chat token, which lets it use Conduit's tools with "Allow external agents" off while its
// calls still go through the external agent approval mode.

import type { AgentLaunchToken } from '../agent-session-tokens.js';
import { getHarness, PROGRAMS } from './cli-harnesses.js';
import type { EngineType } from './engines/engine.js';
import type { ChatStart } from './providers/provider-help.js';
import type { ProviderProgram } from './providers/provider-versions.js';

export interface TerminalChatLaunchDeps {
  findInstall(program: ProviderProgram): Promise<{ path: string | null; env: Record<string, string>; chatStart: ChatStart }>;
  tokens: { forTerminalChat(name: string): AgentLaunchToken };
}

export interface TerminalChatLaunch {
  command: string;
  args: string[];
  /** The program's whole environment; nothing else is inherited. */
  env: Record<string, string>;
  /** Ends the chat's token; call when the program exits. */
  release: () => void;
}

/** The name a terminal chat's questions and log entries show. */
export function terminalChatName(engineType: EngineType): string {
  return `${getHarness(engineType).name} terminal chat`;
}

export async function terminalChatLaunch(deps: TerminalChatLaunchDeps, engineType: EngineType): Promise<TerminalChatLaunch> {
  const install = await deps.findInstall(PROGRAMS[engineType]);
  if (!install.chatStart.allowed) throw new Error(install.chatStart.message);
  const token = deps.tokens.forTerminalChat(terminalChatName(engineType));
  // A chat start is allowed only for a program the check found.
  return { command: install.path!, args: [], env: { ...install.env, ...token.env }, release: token.release };
}
