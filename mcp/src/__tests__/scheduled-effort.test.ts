import { describe, expect, it, vi } from 'vitest';
import type { ConduitClient } from '../ipc-client.js';
import {
  scheduledChatCreate,
  scheduledChatCreateDefinition,
  scheduledChatUpdate,
  scheduledChatUpdateDefinition,
} from '../tools/scheduled.js';

const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max', null];

describe('the effort of a scheduled chat an agent sets up', () => {
  it('is offered on create and update as a level or null', () => {
    for (const def of [scheduledChatCreateDefinition(), scheduledChatUpdateDefinition()]) {
      const effort = (def.inputSchema.properties as Record<string, { enum?: unknown[] }>).effort;
      expect([def.name, effort?.enum]).toEqual([def.name, LEVELS]);
    }
    expect(scheduledChatCreateDefinition().inputSchema.required).not.toContain('effort');
  });

  it('is passed on to Conduit as given, null included, and left out when not given', async () => {
    const scheduledRequest = vi.fn(async () => ({}));
    const client = { scheduledRequest } as unknown as ConduitClient;
    await scheduledChatCreate(client, { name: 'n', effort: 'high' });
    await scheduledChatUpdate(client, { scheduled_chat_id: 'id', effort: null });
    await scheduledChatUpdate(client, { scheduled_chat_id: 'id', name: 'm' });
    expect(scheduledRequest.mock.calls).toEqual([
      ['ScheduledChatCreate', { name: 'n', effort: 'high' }],
      ['ScheduledChatUpdate', { scheduled_chat_id: 'id', effort: null }],
      ['ScheduledChatUpdate', { scheduled_chat_id: 'id', name: 'm' }],
    ]);
  });
});
