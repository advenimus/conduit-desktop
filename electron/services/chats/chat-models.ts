// Which models a chat can run on, per provider. Pure: no Node or DOM imports, so both sides share it.
//
// Claude: the chat's own Claude Code lists its models in its start-up answer (the Agent SDK's
// supportedModels), so a Claude chat offers that list once it has started and changes model mid-chat.
// Codex: a chat keeps the model its thread started on, so the model is picked before the first
// message. Codex lists models only through its app-server's model catalog, which the provider
// stand-ins do not replay and which may refresh from OpenAI, so Conduit offers Codex's own default
// plus the models of the tested Codex version's catalog.

import type { ChatProvider, ModelChoice } from './chat-events.js';

export const CODEX_MODEL_CHOICES: readonly ModelChoice[] = [
  { value: 'gpt-6-luna', label: 'gpt-6-luna' },
  { value: 'gpt-6.1-sol', label: 'gpt-6.1-sol' },
];

/** Whether a chat on this provider can change its model after it started. */
export function modelChangesInChat(provider: ChatProvider): boolean {
  return provider === 'claude';
}

const PROVIDER_NAMES: Record<ChatProvider, string> = { claude: 'Claude', codex: 'Codex' };

/** Why the model of a chat on this provider does not change. */
export function keepsModel(provider: ChatProvider): string {
  return `A ${PROVIDER_NAMES[provider]} chat keeps the model it started with. Start a new chat to use another model.`;
}
