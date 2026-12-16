import type { ChatProvider } from "./chatEvents";

/** What a chat is doing: it waits on the user, a reply runs, it was stopped by a restart or lock, or nothing. */
export type ChatActivity = "needs_you" | "running" | "paused" | "idle";

/** One row of the chat list: a saved chat, or a terminal chat that lives only while it runs. */
export interface ChatListEntry {
  id: string;
  kind: "native" | "terminal";
  provider: ChatProvider;
  title: string;
  /** The title is the name a small model made from the first message. */
  autoTitled?: boolean;
  updatedAt: number;
  pinned: boolean;
  archived: boolean;
  activity: ChatActivity;
  /** A run of a scheduled chat. */
  scheduled?: boolean;
  /** The name of the scheduled chat this run belongs to, while that scheduled chat still exists. */
  scheduleName?: string;
  /** A run of a scheduled chat that started well after its run time. */
  ranLate?: boolean;
  /** While searching: the words around the match, when the title does not hold it. */
  snippet?: string;
  /** A running terminal chat whose program prints nothing right now: it stays in Working now without a spinner. */
  quiet?: boolean;
}

export type ChatGroupId = "working" | "pinned" | "today" | "yesterday" | "earlier" | "archived";

export interface ChatGroup {
  id: ChatGroupId;
  label: string;
  chats: ChatListEntry[];
}

const GROUPS: ReadonlyArray<{ id: ChatGroupId; label: string }> = [
  { id: "working", label: "Working now" },
  { id: "pinned", label: "Pinned" },
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "earlier", label: "Earlier" },
  { id: "archived", label: "Archived" },
];

const WORKING_ORDER: Record<ChatActivity, number> = { needs_you: 0, running: 1, paused: 2, idle: 3 };

function startOfDay(time: number): number {
  const day = new Date(time);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

/** Midnight starting the day before the day that starts at `today`; a day with a clock change is not 24 hours long. */
function startOfPreviousDay(today: number): number {
  const day = new Date(today);
  day.setDate(day.getDate() - 1);
  return startOfDay(day.getTime());
}

function groupOf(entry: ChatListEntry, today: number): ChatGroupId {
  if (entry.archived) return "archived";
  if (entry.activity !== "idle") return "working";
  if (entry.pinned) return "pinned";
  if (entry.updatedAt >= today) return "today";
  return entry.updatedAt >= startOfPreviousDay(today) ? "yesterday" : "earlier";
}

const newestFirst = (a: ChatListEntry, b: ChatListEntry) => b.updatedAt - a.updatedAt;
const byWork = (a: ChatListEntry, b: ChatListEntry) => WORKING_ORDER[a.activity] - WORKING_ORDER[b.activity] || newestFirst(a, b);

/** When a chat was last active, as its row says it: the time today, Yesterday, or the date. */
export function whenLabel(time: number, now: number): string {
  const today = startOfDay(now);
  if (time >= today) return new Date(time).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (time >= startOfPreviousDay(today)) return "Yesterday";
  return new Date(time).toLocaleDateString([], { month: "short", day: "numeric" });
}

/** The list's groups in the order shown, each newest first; Working now by what needs the user most. Empty groups are left out. */
export function groupChats(entries: readonly ChatListEntry[], now: number): ChatGroup[] {
  const today = startOfDay(now);
  return GROUPS.map(({ id, label }) => ({
    id,
    label,
    chats: entries.filter((e) => groupOf(e, today) === id).sort(id === "working" ? byWork : newestFirst),
  })).filter((g) => g.chats.length > 0);
}
