// Who answered a question and how, in the words a folded tool row and a receipt show. Pure, so the
// desktop and a paired phone (through the vectors in electron/services/remote/__vectors__/remote-approval-rows.json)
// read the same lines.

import type { QuestionAnswerSource, QuestionOutcome } from './chat-events.js';

export interface AnswerWords {
  /** The who-answered line: "You allowed it here", "Allowed on iPhone ...", "Conduit stopped waiting". */
  readonly line: string;
  readonly tone: 'allowed' | 'denied' | 'stopped';
  /** A second line: the user's note to the agent, or why Conduit stopped waiting; null when none. */
  readonly note: string | null;
}

export const STOPPED_LINE = 'Conduit stopped waiting';
const VERIFIED = ' with Face ID, Touch ID or the passcode';
const UNNAMED_PHONE = 'a paired phone';

type Answered = Exclude<QuestionOutcome, { choice: 'stopped' }>;

function hereLine(choice: Answered['choice'], here: string): string {
  if (choice === 'deny') return `You denied it${here}`;
  return choice === 'asset_in_chat' ? `You allowed this asset for the chat${here}` : `You allowed it${here}`;
}

function phoneLine(choice: Answered['choice'], by: QuestionAnswerSource): string {
  const phone = by.phone?.trim() || UNNAMED_PHONE;
  if (choice === 'deny') return `Denied on ${phone}`;
  const verb = choice === 'asset_in_chat' ? 'Allowed this asset for the chat' : 'Allowed';
  return `${verb} on ${phone}${by.verified ? VERIFIED : ''}`;
}

export function answerWords(outcome: QuestionOutcome): AnswerWords {
  if (outcome.choice === 'stopped') return { line: STOPPED_LINE, tone: 'stopped', note: null };
  const { choice, note, by } = outcome;
  if (by?.via === 'conduit') return { line: STOPPED_LINE, tone: 'stopped', note: note?.trim() || null };
  const line = by === null ? hereLine(choice, '') : by.via === 'phone' ? phoneLine(choice, by) : hereLine(choice, ' here');
  const said = choice === 'deny' ? note?.trim() : '';
  return { line, tone: choice === 'deny' ? 'denied' : 'allowed', note: said ? `Your note: ${said}` : null };
}

/**
 * The same line as a paired phone shows it: an answer given on that phone (its own `linkId`) reads
 * "You ... here", one given at the computer names the computer, the rest read as on the computer.
 */
export function phoneAnswerWords(outcome: QuestionOutcome, phone: { readonly hostName: string; readonly linkId: string }): AnswerWords {
  const words = answerWords(outcome);
  if (outcome.choice === 'stopped' || outcome.by === null) return words;
  const { choice, by } = outcome;
  if (by.via === 'phone' && by.linkId === phone.linkId) {
    // The phone that answered asked for Face ID, Touch ID or the passcode itself, so naming it again adds nothing.
    return { ...words, line: hereLine(choice, ' here') };
  }
  if (by.via === 'window' || by.via === 'notice') {
    const host = phone.hostName.trim() || 'the computer';
    const verb = choice === 'deny' ? 'Denied' : choice === 'asset_in_chat' ? 'Allowed this asset for the chat' : 'Allowed';
    return { ...words, line: `${verb} on ${host}` };
  }
  return words;
}

const RECEIPT_HEADS: Readonly<Record<QuestionOutcome['choice'], string>> = {
  once: 'Allowed once',
  asset_in_chat: 'Allowed for this asset',
  deny: 'Denied',
  stopped: 'Not answered',
};

/** A receipt's one line: what was decided about what ("Denied: Show a secret to an agent"), then who answered. */
export function receiptWords(title: string, outcome: QuestionOutcome): { readonly head: string; readonly who: AnswerWords } {
  const who = answerWords(outcome);
  const decided = who.tone === 'stopped' ? RECEIPT_HEADS.stopped : RECEIPT_HEADS[outcome.choice];
  return { head: `${decided}: ${title.replace(/\?$/, '')}`, who };
}
