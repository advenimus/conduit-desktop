// The app's keep-awake: held while any chat here has a reply running (see keep-awake.ts).

import { powerSaveBlocker } from 'electron';
import type { AppState } from './state.js';
import { keepAwakeWhile } from './keep-awake.js';

/** Starts following the chats' work; returns the stop for quit. */
export function startKeepAwake(state: AppState): () => void {
  const awake = keepAwakeWhile(powerSaveBlocker, () => state.chatHost.workingChats().length > 0);
  let queued = false;
  // After the event that told it: a provider marks its reply over only once its last event is out.
  state.onChatWorkChanged(() => {
    if (queued) return;
    queued = true;
    setImmediate(() => {
      queued = false;
      awake.update();
    });
  });
  return () => awake.stop();
}
