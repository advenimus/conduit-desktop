// What the user set on a saved chat: pinned, archived, and a name of their own. Kept apart from the
// chat's lines, so marking a chat is not activity and its file stays append-only.

export interface ChatMarks {
  readonly pinned: boolean;
  readonly archived: boolean;
  /** The user's name for the chat; null: named by its first message. */
  readonly name: string | null;
}

export type ChatMarksChange = Partial<ChatMarks>;

export const NO_MARKS: ChatMarks = { pinned: false, archived: false, name: null };

/** Longest name a user can give a chat, the same as a title taken from the first message. */
export const NAME_MAX = 80;

export function parseMarks(text: string | null): ChatMarks {
  if (text === null) return NO_MARKS;
  try {
    const raw: unknown = JSON.parse(text);
    const { pinned, archived, name } = (raw ?? {}) as Record<string, unknown>;
    if (typeof pinned !== 'boolean' || typeof archived !== 'boolean') return NO_MARKS;
    if (name !== null && (typeof name !== 'string' || name.length > NAME_MAX)) return NO_MARKS;
    return { pinned, archived, name };
  } catch {
    return NO_MARKS;
  }
}

export function changeMarks(marks: ChatMarks, change: ChatMarksChange): ChatMarks {
  return {
    pinned: change.pinned ?? marks.pinned,
    archived: change.archived ?? marks.archived,
    name: change.name === undefined ? marks.name : change.name,
  };
}
