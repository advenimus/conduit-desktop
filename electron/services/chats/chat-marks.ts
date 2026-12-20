// What the user set on a saved chat: pinned, archived, and a name of their own. Kept apart from the
// chat's lines, so marking a chat is not activity and its file stays append-only. The same sealed file
// keeps the name Conduit made for the chat from its first message, which the user's own name beats.

export interface ChatMarks {
  readonly pinned: boolean;
  readonly archived: boolean;
  /** The user's name for the chat; null: named by its first message. */
  readonly name: string | null;
}

export type ChatMarksChange = Partial<ChatMarks>;

/** What is kept beside a chat: the user's marks, and the name a small model gave it (null: none yet, or naming failed). */
export interface KeptMarks extends ChatMarks {
  readonly autoName: string | null;
}

export const NO_MARKS: ChatMarks = { pinned: false, archived: false, name: null };
export const NO_KEPT_MARKS: KeptMarks = { ...NO_MARKS, autoName: null };

/** Longest name a user can give a chat, the same as a title taken from the first message. */
export const NAME_MAX = 80;

const usableName = (value: unknown): value is string | null => value === null || (typeof value === 'string' && value.length <= NAME_MAX);

export function parseMarks(text: string | null): KeptMarks {
  if (text === null) return NO_KEPT_MARKS;
  try {
    const raw: unknown = JSON.parse(text);
    const { pinned, archived, name, autoName } = (raw ?? {}) as Record<string, unknown>;
    if (typeof pinned !== 'boolean' || typeof archived !== 'boolean') return NO_KEPT_MARKS;
    if (!usableName(name)) return NO_KEPT_MARKS;
    // Marks saved before chats were named have no autoName; a damaged one leaves the chat named by its first message.
    return { pinned, archived, name, autoName: usableName(autoName ?? null) ? ((autoName ?? null) as string | null) : null };
  } catch {
    return NO_KEPT_MARKS;
  }
}

export function changeMarks(marks: KeptMarks, change: ChatMarksChange): KeptMarks {
  return {
    pinned: change.pinned ?? marks.pinned,
    archived: change.archived ?? marks.archived,
    name: change.name === undefined ? marks.name : change.name,
    autoName: marks.autoName,
  };
}

/** The marks the user set, as the chat list and a paired phone are told them. */
export function userMarks({ pinned, archived, name }: KeptMarks): ChatMarks {
  return { pinned, archived, name };
}
