// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { switchable } from '../notice-switch.js';

const spec = { title: 'Claude needs your OK', body: 'Delete an entry', actions: ['Allow once', 'Deny'] } as const;
const handlers = { action: vi.fn(), click: vi.fn() };

describe('the Desktop notifications switch', () => {
  it('shows a notice while the switch is on', () => {
    const shown = { close: vi.fn() };
    const show = vi.fn(() => shown);
    expect(switchable(show, () => true)(spec, handlers)).toBe(shown);
    expect(show).toHaveBeenCalledWith(spec, handlers);
  });

  it('shows nothing while the switch is off, and hands back a notice that can still be closed', () => {
    const show = vi.fn();
    const notice = switchable(show, () => false)(spec, handlers);
    expect(show).not.toHaveBeenCalled();
    expect(() => notice.close()).not.toThrow();
  });

  it('reads the switch at the time of each notice, so turning it off takes effect at once', () => {
    let on = true;
    const show = vi.fn(() => ({ close: () => {} }));
    const gated = switchable(show, () => on);
    gated(spec, handlers);
    on = false;
    gated(spec, handlers);
    expect(show).toHaveBeenCalledTimes(1);
  });
});
