// Which saved chats the auto-delete setting removes: those whose last activity is older than the time
// the user chose. Pinned chats and chats running in the app are kept. Off (0) by default.

const DAY_MS = 24 * 60 * 60 * 1000;

/** The times Settings offers, in days. */
export const AUTO_DELETE_DAYS: readonly number[] = [30, 90, 180, 365];

/** The saved setting as one of the offered times; anything else is off. */
export function autoDeleteDays(raw: unknown): number {
  return typeof raw === 'number' && AUTO_DELETE_DAYS.includes(raw) ? raw : 0;
}

export interface AgingChat {
  readonly chatId: string;
  readonly updatedAt: number;
  readonly pinned: boolean;
}

export function expiredChats(chats: readonly AgingChat[], now: number, days: number, isLive: (chatId: string) => boolean): string[] {
  if (days <= 0) return [];
  const cutoff = now - days * DAY_MS;
  return chats.filter((c) => c.updatedAt < cutoff && !c.pinned && !isLive(c.chatId)).map((c) => c.chatId);
}
