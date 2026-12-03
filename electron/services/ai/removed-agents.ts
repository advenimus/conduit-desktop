import type { EngineType } from './engines/engine.js';
import { isKnownEngineType } from './cli-harnesses.js';

const REMOVED_AGENT_NAMES: Readonly<Record<string, string>> = {
  grok: 'Grok Build',
  cursor: 'Cursor Agent',
  openclaw: 'OpenClaw',
  gemini: 'Gemini CLI',
  copilot: 'GitHub Copilot',
  opencode: 'OpenCode',
};

export const FALLBACK_ENGINE: EngineType = 'claude-code';

/** The saved default agent to use, and the name of a removed agent the user had picked, if any. */
export function savedDefaultEngine(saved: unknown): { engine: EngineType; removedAgent: string | null } {
  const id = typeof saved === 'string' ? saved : '';
  if (isKnownEngineType(id)) return { engine: id, removedAgent: null };
  const removedAgent = Object.hasOwn(REMOVED_AGENT_NAMES, id) ? REMOVED_AGENT_NAMES[id] : null;
  return { engine: FALLBACK_ENGINE, removedAgent };
}
