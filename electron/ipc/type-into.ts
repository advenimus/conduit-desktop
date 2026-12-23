/**
 * Typing a login or a secret from the main process: into a Conduit session the window names, or
 * with none named into the focused app. The window never holds what is typed.
 */

import type { AppState } from '../services/state.js';
import type { LoginStep } from '../services/autotype/login-steps.js';
import { globalSendTab, globalTypeText } from '../services/autotype/global-type.js';

export interface TypingTarget {
  sessionId?: unknown;
  sessionType?: unknown;
}

const INTER_STEP_DELAY_MS = 100;
const RDP_KEY_DELAY_MS = 20;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type Typist = (state: AppState, sessionId: string, step: LoginStep) => Promise<void> | void;

const TERMINAL: Typist = (state, id, step) => {
  state.terminalManager.write(id, 'text' in step ? new TextEncoder().encode(step.text) : new Uint8Array([0x09]));
};

const TYPISTS: Readonly<Record<string, Typist>> = {
  ssh: TERMINAL,
  local_shell: TERMINAL,
  rdp: async (state, id, step) => {
    const session = state.rdpManager.get(id);
    if (!session || !session.isConnected()) throw new Error('RDP session not connected');
    if ('text' in step) await session.typeText(step.text, RDP_KEY_DELAY_MS);
    else session.sendKey('Tab', []);
  },
  vnc: (state, id, step) => {
    const session = state.vncManager.get(id);
    if (!session) throw new Error(`VNC session not found: ${id}`);
    if ('text' in step) session.type(step.text);
    else session.sendKey('Tab', []);
  },
  web: async (state, id, step) => {
    if (!('text' in step)) return state.webManager.sendKey(id, 'Tab', [], 'press');
    // Like Conduit's own fill: the page holds the secret from before it is typed, so an agent's read of it asks.
    if (step.secret) state.webManager.markAgentPage(id, 'secret', [step.text], 'keys');
    await state.webManager.typeText(id, step.text);
  },
};

const GLOBAL: (step: LoginStep) => Promise<void> = (step) => ('text' in step ? globalTypeText(step.text) : globalSendTab());

/** Where steps are typed; refused, before anything is read, when the named session takes no typing. */
export function typingInto(target: TypingTarget): (state: AppState, steps: readonly LoginStep[]) => Promise<void> {
  const sessionId = typeof target.sessionId === 'string' ? target.sessionId : null;
  const typist = sessionId === null ? null : TYPISTS[String(target.sessionType)];
  if (sessionId !== null && typist === undefined) throw new Error('This session does not take typing.');
  return async (state, steps) => {
    for (const [i, step] of steps.entries()) {
      if (i > 0) await delay(INTER_STEP_DELAY_MS);
      if (typist) await typist(state, sessionId!, step);
      else await GLOBAL(step);
    }
  };
}
