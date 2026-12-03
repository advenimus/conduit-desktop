/**
 * Tells an agent's input to a web page from the user's. Electron emits a page's before-input and
 * before-mouse events synchronously inside sendInputEvent, so input sent through here is known to
 * be the agent's while those events run.
 */

import type { WebContents } from 'electron';

type InputEvent = Parameters<WebContents['sendInputEvent']>[0];

let sending = 0;

export function sendAgentInput(webContents: Pick<WebContents, 'sendInputEvent'>, input: InputEvent): void {
  sending += 1;
  try {
    webContents.sendInputEvent(input);
  } finally {
    sending -= 1;
  }
}

export function isAgentInput(): boolean {
  return sending > 0;
}

/** Stops the user's keys and clicks before the page while `userMayAct` says no. */
export function guardUserInput(
  webContents: Pick<WebContents, 'on'>,
  userMayAct: () => boolean,
): void {
  const stop = (event: { preventDefault(): void }) => {
    if (!isAgentInput() && !userMayAct()) event.preventDefault();
  };
  webContents.on('before-input-event', stop);
  webContents.on('before-mouse-event', stop);
}
