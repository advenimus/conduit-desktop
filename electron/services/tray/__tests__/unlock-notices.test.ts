// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { unlockNotices } from '../unlock-notices.js';
import type { NoticeSpec } from '../question-notices.js';

function world({ inFront = false } = {}) {
  const shown: Array<{ spec: NoticeSpec; action(i: number): void; click(): void; closed: number }> = [];
  let windows = 0;
  const front = { value: inFront };
  const notices = unlockNotices({
    show: (spec, on) => {
      const notice = { spec, ...on, closed: 0 };
      shown.push(notice);
      return { close: () => { notice.closed += 1; } };
    },
    windowInFront: () => front.value,
    showWindow: () => { windows += 1; },
  });
  return { notices, shown, front, windows: () => windows };
}

const WORK = { on: 'vaults', vaults: [{ id: 'v-work', name: 'Work' }, { id: 'v-home', name: 'Home' }] } as const;

describe('desktop notifications for runs that wait for an unlock', () => {
  it('says which scheduled chat waits and which vaults to unlock', () => {
    const { notices, shown } = world();
    notices.waits({ scheduleId: 's1', name: 'Backup check', waiting: WORK });
    notices.waits({ scheduleId: 's2', name: 'Patch report', waiting: { on: 'any_vault' } });
    expect(shown.map((n) => n.spec)).toEqual([
      { title: 'Backup check waits for an unlock', body: 'Its run is due. Unlock Work, Home in Conduit to start it.', actions: ['Open Conduit'] },
      { title: 'Patch report waits for an unlock', body: 'Its run is due. Unlock a vault in Conduit to start it.', actions: ['Open Conduit'] },
    ]);
  });

  it('opens Conduit from the button or a click', () => {
    const { notices, shown, windows } = world();
    notices.waits({ scheduleId: 's1', name: 'Backup check', waiting: WORK });
    shown[0].action(0);
    shown[0].click();
    expect(windows()).toBe(2);
  });

  it('shows nothing while the window is in front: the window tells the user itself', () => {
    const { notices, shown } = world({ inFront: true });
    notices.waits({ scheduleId: 's1', name: 'Backup check', waiting: WORK });
    expect(shown).toEqual([]);
    notices.done('s1');
  });

  it('takes the notification away once the run stops waiting, and only that one', () => {
    const { notices, shown } = world();
    notices.waits({ scheduleId: 's1', name: 'Backup check', waiting: WORK });
    notices.waits({ scheduleId: 's2', name: 'Patch report', waiting: WORK });
    notices.done('s1');
    notices.done('s1');
    expect(shown.map((n) => n.closed)).toEqual([1, 0]);
  });
});
