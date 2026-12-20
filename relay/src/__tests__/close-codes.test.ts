import { describe, expect, it } from 'vitest';
import vector from '../__vectors__/close-codes.json' with { type: 'json' };
import { CLOSE } from '../link-policy.ts';
import { CLOSE_REPLACED, CLOSE_SLOW_READER } from '../hub.ts';

describe('the close codes the relay sends', () => {
  it('are the shared ones the desktop and the phone read', () => {
    expect({ ...CLOSE, replaced: CLOSE_REPLACED, slow_reader: CLOSE_SLOW_READER }).toEqual({
      session: vector.session,
      plan: vector.plan,
      link: vector.link,
      replaced: vector.replaced,
      policy: vector.policy,
      restart: vector.restart,
      slow_reader: vector.slow_reader,
    });
  });
});
