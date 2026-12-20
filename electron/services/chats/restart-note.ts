// What a chat that was working when Conduit closed is told when the user continues it: that Conduit
// restarted, that its sessions closed with it, and what became of each question that was waiting.

import type { AskedAgain } from './restart-question.js';

/** The label the user sees on the message that carried the note. */
export const RESTART_LABEL = 'Conduit told the agent it restarted';
/** What the user's message shows when they continued without typing one. */
export const CONTINUED = 'Continue';

function outcome({ question, result, message }: AskedAgain): string {
  const asked = `Before Conduit closed you asked to use ${question.tool}.`;
  if (result === 'allowed') return `${asked} The user has now allowed it: call it again to run it.`;
  if (result === 'denied') return `${asked} ${message}`;
  return `${asked} It cannot run now: ${message}`;
}

/** The message the agent gets: the note, then the user's own words, or a request to carry on. */
export function restartNote(asked: readonly AskedAgain[], ownWords: string | null): string {
  const note = [
    'Context from Conduit: Conduit closed while you were working and has started again.',
    'Every session you had open closed with it; open a new one if you still need it.',
    ...asked.map(outcome),
  ].join(' ');
  return ownWords === null ? `${note} Carry on where you left off.` : `${note}\n\n${ownWords}`;
}
