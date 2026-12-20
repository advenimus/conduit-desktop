// Desktop notifications for scheduled runs that are due but wait for a vault to be unlocked, while the
// window is closed or behind other apps (the window tells the user itself when it is in front). A
// notification goes away once its run stops waiting.

import type { UnlockWaits } from '../scheduled/scheduler.js';
import { unlockWaitText } from '../scheduled/run-notes.js';
import type { NoticeHandlers, NoticeSpec } from './question-notices.js';

export interface UnlockNoticeDeps {
  show(spec: NoticeSpec, on: NoticeHandlers): { close(): void };
  /** The window is shown and focused. */
  windowInFront(): boolean;
  showWindow(): void;
}

export function unlockNotices(deps: UnlockNoticeDeps): UnlockWaits {
  const shown = new Map<string, { close(): void }>();
  return {
    waits({ scheduleId, name, waiting }) {
      if (deps.windowInFront()) return;
      const { title, body } = unlockWaitText(name, waiting);
      const open = () => deps.showWindow();
      shown.set(scheduleId, deps.show({ title, body, actions: ['Open Conduit'] }, { action: open, click: open }));
    },
    done(scheduleId) {
      shown.get(scheduleId)?.close();
      shown.delete(scheduleId);
    },
  };
}
