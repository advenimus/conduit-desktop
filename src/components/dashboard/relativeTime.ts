const OLDER_THAN_DAYS = 30;

function relativeWord(then: number, now: number): string | null {
  const diffMs = now - then;
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return "Just now";
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays}d ago`;
  if (diffDays < OLDER_THAN_DAYS) return `${Math.floor(diffDays / 7)}w ago`;
  return null;
}

/** A time on its own (a list's meta column): "Just now", "5m ago", "Yesterday", or the date. */
export function formatRelativeTime(dateString: string, now: number = Date.now()): string {
  return relativeWord(new Date(dateString).getTime(), now) ?? new Date(dateString).toLocaleDateString();
}

/** The same time inside a sentence ("edited this just now", "last backup on 12/1/2026"). */
export function formatRelativeTimeInSentence(dateString: string, now: number = Date.now()): string {
  const word = relativeWord(new Date(dateString).getTime(), now);
  return word ? word.charAt(0).toLowerCase() + word.slice(1) : `on ${new Date(dateString).toLocaleDateString()}`;
}
