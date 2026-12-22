/**
 * Scheduled chat tools: chats that run by themselves on a timer. The user sets them up in Conduit;
 * an agent may list them and suggest one, and Conduit asks the user before any agent creates,
 * changes, pauses, resumes or deletes one, in every approval mode.
 */

import type { ConduitClient } from '../ipc-client.js';

const ASKS =
  ' Conduit always asks the user first, in every approval mode, showing what you send; the call waits for their answer ' +
  'and fails with APPROVAL_DENIED, and any note they wrote, if they deny.';

const ID_PARAM = { type: 'string', description: 'The scheduled chat\'s id, as scheduled_chat_list shows it' };

const SETUP_PARAMS = {
  name: { type: 'string', description: 'A short name the user will recognise, at most 80 characters' },
  instructions: { type: 'string', description: 'What each run should do: the first message of every run, in full' },
  provider: { type: 'string', enum: ['claude', 'codex'], description: 'Which agent runs it: Claude Code or Codex' },
  model: { type: ['string', 'null'], maxLength: 256, description: 'The model to use; leave it out or null to let the provider choose' },
  effort: {
    type: ['string', 'null'],
    enum: ['low', 'medium', 'high', 'xhigh', 'max', null],
    description:
      'How hard each run thinks: low, medium, high, xhigh or max, and only a level the model takes; null for the provider\'s default. ' +
      'Left out, a change keeps the effort it has when the model still takes it.',
  },
  approval_mode: {
    type: 'string',
    enum: ['ask', 'ask_for_changes', 'full_auto'],
    description:
      'How each run asks: ask (before every action), ask_for_changes (before changes only) or full_auto (no questions except always-ask actions; ' +
      'only while the user allows Full auto in Conduit\'s Settings)',
  },
  vaults: {
    type: ['string', 'array'],
    maxLength: 32,
    items: { type: 'string', maxLength: 512 },
    maxItems: 1_000,
    description:
      'The vaults each run can use: "all" for every open vault (including vaults opened later), or a list of open vaults\' ids or names. ' +
      'In a chat that reaches only some vaults, name vaults that chat reaches.',
  },
  timing: {
    type: 'object',
    description:
      'When it runs, on this computer\'s clock. {"kind":"daily","hour":9,"minute":0}; ' +
      '{"kind":"weekly","weekday":1,"hour":9,"minute":0} (weekday 0 is Sunday); ' +
      '{"kind":"monthly","day":1,"hour":9,"minute":0} (day 29 to 31 runs on the last day of a shorter month); ' +
      '{"kind":"hours","every":6} (every 1 to 24 hours, counted from now).',
    properties: {
      kind: { type: 'string', enum: ['daily', 'weekly', 'monthly', 'hours'] },
      hour: { type: 'integer', minimum: 0, maximum: 23 },
      minute: { type: 'integer', minimum: 0, maximum: 59 },
      weekday: { type: 'integer', minimum: 0, maximum: 6 },
      day: { type: 'integer', minimum: 1, maximum: 31 },
      every: { type: 'integer', minimum: 1, maximum: 24 },
    },
    required: ['kind'],
  },
};

const SETUP_FIELDS = Object.keys(SETUP_PARAMS) as (keyof typeof SETUP_PARAMS)[];

/** The fields the agent gave, passed on as given; the app checks every one. */
function given(args: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(fields.filter((f) => args[f] !== undefined).map((f) => [f, args[f]]));
}

// ---------- Tool definitions ----------

export function scheduledChatListDefinition() {
  return {
    name: 'scheduled_chat_list',
    description:
      'List the user\'s scheduled chats: chats that run by themselves on a timer. Each has its id, name, instructions, ' +
      'provider, model, effort, approval mode, the vaults its runs can use, when it runs, whether it is paused and its next run.',
    inputSchema: { type: 'object' as const, properties: {} },
  };
}

export function scheduledChatCreateDefinition() {
  return {
    name: 'scheduled_chat_create',
    description:
      'Suggest a new scheduled chat: a chat that runs by itself on a timer, every run starting with your instructions. ' +
      'Each run shows up as a normal chat and stops to ask the user as its approval mode says.' + ASKS,
    inputSchema: {
      type: 'object' as const,
      properties: SETUP_PARAMS,
      required: ['name', 'instructions', 'provider', 'approval_mode', 'vaults', 'timing'],
    },
  };
}

export function scheduledChatUpdateDefinition() {
  return {
    name: 'scheduled_chat_update',
    description:
      'Change a scheduled chat, or pause or resume it. Give its id and only the fields to change; the others stay as they are.' + ASKS,
    inputSchema: {
      type: 'object' as const,
      properties: {
        scheduled_chat_id: ID_PARAM,
        ...SETUP_PARAMS,
        paused: { type: 'boolean', description: 'true pauses it (no runs until resumed); false resumes it' },
      },
      required: ['scheduled_chat_id'],
    },
  };
}

export function scheduledChatDeleteDefinition() {
  return {
    name: 'scheduled_chat_delete',
    description: 'Delete a scheduled chat. Its past runs stay in the chat list.' + ASKS,
    inputSchema: {
      type: 'object' as const,
      properties: { scheduled_chat_id: ID_PARAM },
      required: ['scheduled_chat_id'],
    },
  };
}

// ---------- Tool handlers ----------

export async function scheduledChatList(client: ConduitClient): Promise<unknown> {
  return client.scheduledRequest('ScheduledChatList', {});
}

export async function scheduledChatCreate(client: ConduitClient, args: Record<string, unknown>): Promise<unknown> {
  return client.scheduledRequest('ScheduledChatCreate', given(args, SETUP_FIELDS));
}

export async function scheduledChatUpdate(client: ConduitClient, args: Record<string, unknown>): Promise<unknown> {
  return client.scheduledRequest('ScheduledChatUpdate', given(args, ['scheduled_chat_id', ...SETUP_FIELDS, 'paused']));
}

export async function scheduledChatDelete(client: ConduitClient, args: Record<string, unknown>): Promise<unknown> {
  return client.scheduledRequest('ScheduledChatDelete', given(args, ['scheduled_chat_id']));
}
