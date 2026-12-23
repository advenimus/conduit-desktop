// Which saved chats the auto-delete setting removes: those whose last activity is older than the time
// the user chose. Pinned chats and chats running in the app are kept. Off (0) by default. Pure: no
// Node or DOM imports, so Settings offers exactly the times read here.

const DAY_MS = 24 * 60 * 60 * 1000;

/** What Settings offers, in days: off, then each time a chat may wait. */
export const AUTO_DELETE_CHOICES: ReadonlyArray<{ days: number; label: string }> = [
  { days: 0, label: 'Never' },
  { days: 30, label: 'After 30 days' },
  { days: 90, label: 'After 90 days' },
  { days: 180, label: 'After 6 months' },
  { days: 365, label: 'After 1 year' },
];

const AUTO_DELETE_DAYS: readonly number[] = AUTO_DELETE_CHOICES.map((c) => c.days).filter((days) => days > 0);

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
