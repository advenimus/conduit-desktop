/** Registry entries for the scheduled chat tools (the MCP server holds the full schemas). */

import type { ToolRegistryEntry } from './tool-registry.js';
import { EFFORT_LEVELS } from '../chats/chat-effort.js';

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required });
const s = (description: string) => ({ type: 'string', description });
const ASKS = ' Conduit always asks the user first, in every approval mode.';
const SETUP = {
  name: s('Name'),
  instructions: s('What each run does'),
  provider: s('claude or codex'),
  model: s('Model, or null for the default'),
  effort: { type: ['string', 'null'], enum: [...EFFORT_LEVELS, null], description: 'Effort, or null for the default' },
  approval_mode: s('ask, ask_for_changes or full_auto (only while the user allows Full auto in Settings)'),
  vaults: { description: '"all", or a list of open vaults\' ids or names' },
  timing: { type: 'object', description: 'kind daily, weekly, monthly or hours, with hour, minute, weekday, day or every' },
};

export const SCHEDULED_TOOLS: ToolRegistryEntry[] = [
  {
    name: 'scheduled_chat_list',
    description: 'List the scheduled chats: name, what each run does, its model and effort, when it runs next, its vaults and its approval mode.',
    parameters: obj({}),
    ipcType: 'ScheduledChatList',
  },
  {
    name: 'scheduled_chat_create',
    description: 'Set up a scheduled chat that runs on a timer.' + ASKS,
    parameters: obj(SETUP, ['name', 'instructions', 'provider', 'approval_mode', 'vaults', 'timing']),
    ipcType: 'ScheduledChatCreate',
  },
  {
    name: 'scheduled_chat_update',
    description: 'Change, pause or resume a scheduled chat. Give only what changes.' + ASKS,
    parameters: obj({ scheduled_chat_id: s('Scheduled chat id'), ...SETUP, paused: { type: 'boolean' } }, ['scheduled_chat_id']),
    ipcType: 'ScheduledChatUpdate',
  },
  {
    name: 'scheduled_chat_delete',
    description: 'Delete a scheduled chat.' + ASKS,
    parameters: obj({ scheduled_chat_id: s('Scheduled chat id') }, ['scheduled_chat_id']),
    ipcType: 'ScheduledChatDelete',
  },
];
