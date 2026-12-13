// Which models a chat can run on, per provider. Pure: no Node or DOM imports, so both sides share it.
//
// Claude: a new chat offers Claude Code's own model aliases, and the first message starts on the
// one picked. The chat's own Claude Code then lists its models in its start-up answer (the Agent
// SDK's supportedModels), so a started Claude chat offers that list and changes model mid-chat.
// Codex: a new chat offers Codex's own default plus the models of the tested Codex version's catalog.
// Once its thread opens, the app-server's `model/list` names the models the chat can change to, and the
// chat sends the one picked with its next turn (`turn/start` takes `model` for that turn and the ones
// after it). When Codex does not answer the list, the chat offers the tested version's catalog.

import type { ChatProvider, ModelChoice } from './chat-events.js';

export const CLAUDE_MODEL_CHOICES: readonly ModelChoice[] = [
  { value: 'opus', label: 'Opus', description: 'Most capable, for complex work' },
  { value: 'sonnet', label: 'Sonnet', description: 'Fast and capable, for everyday work' },
  { value: 'haiku', label: 'Haiku', description: 'Fastest, for quick answers' },
];

export const CODEX_MODEL_CHOICES: readonly ModelChoice[] = [
  { value: 'gpt-6-luna', label: 'gpt-6-luna' },
  { value: 'gpt-6.1-sol', label: 'gpt-6.1-sol' },
];

/** The models a new chat on this provider offers before its first message. */
export function startingModelChoices(provider: ChatProvider): readonly ModelChoice[] {
  return provider === 'claude' ? CLAUDE_MODEL_CHOICES : CODEX_MODEL_CHOICES;
}
