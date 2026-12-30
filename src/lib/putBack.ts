// Messages that come back to a message box, because they did not go or for an edit. Their answers arrive in any
// order, so each has a turn from when it was typed, and the box takes them back in that order.

const BETWEEN = "\n\n";

let turns = 0;
const turnsById = new Map<string, number>();

/** The turn of a message typed now. */
export const nextTurn = (): number => (turns += 1);

/** The turn of a waiting message: from the first time this window saw it, which is right after it was typed. */
export function turnOf(id: string): number {
  const turn = turnsById.get(id) ?? nextTurn();
  turnsById.set(id, turn);
  return turn;
}

export interface Returned {
  readonly turn: number;
  readonly text: string;
}

export interface Draft {
  readonly text: string;
  /** The messages put back at the front of the text, in order; one the user changed since counts as typed. */
  readonly returned: readonly Returned[];
}

/** What still stands at the front of the text as it was put back, and the rest. */
function split({ text, returned }: Draft): { standing: Returned[]; rest: string } {
  const standing: Returned[] = [];
  let rest = text;
  for (const message of returned) {
    if (rest !== message.text && !rest.startsWith(message.text + BETWEEN)) break;
    standing.push(message);
    rest = rest.slice(message.text.length + BETWEEN.length);
  }
  return { standing, rest };
}

/** The draft with a message put back: among those put back before it by its turn, and ahead of what was typed since. */
export function putBack(draft: Draft, message: Returned): Draft {
  const { standing, rest } = split(draft);
  const returned = [...standing, message].sort((a, b) => a.turn - b.turn);
  return { text: [...returned.map((m) => m.text), ...(rest.trim() === "" ? [] : [rest])].join(BETWEEN), returned };
}

/** Two drafts for one box, `first` ahead. */
export function joinDrafts(first: Draft, second: Draft): Draft {
  if (first.text.trim() === "") return second;
  return { text: second.text.trim() === "" ? first.text : first.text + BETWEEN + second.text, returned: first.returned };
}
