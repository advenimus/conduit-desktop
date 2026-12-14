import type {
  ActivityAnswerSource,
  ActivityApproval,
  ActivityKind,
  ActivityMode,
  ActivityOutcome,
  ActivityProvider,
  ActivityRecord,
} from "../../types/agentActivity";

/** What each tool or phone request did, in plain words. Anything new reads from its own name. */
const ACTIONS: Readonly<Record<string, string>> = {
  terminal_execute: "Ran a command",
  terminal_send_keys: "Typed in a terminal",
  terminal_read_pane: "Read a terminal",
  local_shell_create: "Opened a local terminal",
  command_execute: "Ran a saved command",
  connection_list: "Listed open sessions",
  connection_open: "Opened a session",
  connection_open_entry: "Opened a session",
  connection_close: "Closed a session",
  credential_list: "Listed credentials",
  credential_read: "Read a credential",
  credential_create: "Created a credential",
  credential_delete: "Deleted a credential",
  secret_create: "Created a secret",
  secret_rotate: "Rotated a secret",
  secret_commit: "Saved a new secret value",
  secret_discard: "Discarded a new secret value",
  secret_capture: "Captured a secret",
  entry_info: "Looked at an entry",
  entry_list: "Listed entries",
  entry_search: "Searched entries",
  entry_update_notes: "Changed an entry's notes",
  document_read: "Read a document",
  document_create: "Created a document",
  document_update: "Changed a document",
  ssh_key_generate: "Made an SSH key",
  kb_context: "Read what it knows about an asset",
  kb_search: "Searched knowledge",
  kb_read: "Read a knowledge article",
  kb_write: "Wrote a knowledge article",
  kb_log: "Logged a change in knowledge",
  kb_verify: "Checked a knowledge article",
  kb_archive: "Archived a knowledge article",
  kb_import_notes: "Moved notes into knowledge",
  kb_dismiss_migration: "Left notes as they are",
  memory_save: "Saved a memory",
  memory_forget: "Forgot a memory",
  memory_list: "Listed memories",
  memory_tidy: "Tidied memories",
  scheduled_chat_list: "Listed scheduled chats",
  scheduled_chat_create: "Created a scheduled chat",
  scheduled_chat_update: "Changed a scheduled chat",
  scheduled_chat_delete: "Deleted a scheduled chat",
  rdp_screenshot: "Looked at a remote desktop",
  rdp_click: "Clicked in a remote desktop",
  rdp_type: "Typed in a remote desktop",
  rdp_send_key: "Pressed a key in a remote desktop",
  vnc_screenshot: "Looked at a VNC screen",
  vnc_click: "Clicked in a VNC screen",
  vnc_type: "Typed in a VNC screen",
  vnc_send_key: "Pressed a key in a VNC screen",
  website_screenshot: "Looked at a website",
  website_read_content: "Read a website",
  website_navigate: "Went to a page",
  website_click: "Clicked on a website",
  website_click_element: "Clicked on a website",
  website_type: "Typed on a website",
  website_fill_input: "Filled in a field on a website",
  website_execute_js: "Ran a script on a website",
  "chat.start": "Started a chat",
  "chat.send": "Sent a message",
  "chat.stop": "Stopped a reply",
  "chat.continue": "Continued a chat",
  "chat.rewind": "Rewound a chat",
  "chat.set_model": "Changed a chat's model",
  "chat.set_effort": "Changed a chat's effort",
  "chat.set_approval_mode": "Changed a chat's approval mode",
  "chat.set_reach": "Changed which vaults a chat reaches",
  "chat.mark": "Pinned, archived or named a chat",
  "chat.watch": "Watched a chat",
  "chat.read": "Read a chat",
  "question.answer": "Answered a question",
  "question.get": "Looked at a question",
  "scheduled.run_now": "Ran a scheduled chat now",
  "scheduled.set_paused": "Paused or resumed a scheduled chat",
  "scheduled.list": "Listed scheduled chats",
  "session.watch": "Watched a session",
};

export function actionLabel(tool: string): string {
  const known = ACTIONS[tool];
  if (known) return known;
  const words = tool.replace(/[._]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : tool;
}

export const OUTCOMES: Readonly<Record<ActivityOutcome, { label: string; tone: string }>> = {
  allowed: { label: "Allowed", tone: "text-success" },
  denied: { label: "Denied", tone: "text-warning" },
  blocked: { label: "Blocked", tone: "text-ink-muted" },
  failed: { label: "Failed", tone: "text-danger" },
};

export const KINDS: Readonly<Record<ActivityKind, string>> = {
  tool: "Tools",
  secret: "Secrets",
  memory: "Memory",
  schedule: "Scheduled",
  phone: "Phone",
};

export const PROVIDERS: Readonly<Record<ActivityProvider, string>> = { claude: "Claude", codex: "Codex" };

const MODES: Readonly<Record<ActivityMode, string>> = {
  ask: "Ask",
  ask_for_changes: "Ask for changes",
  full_auto: "Full auto",
};

const APPROVALS: Readonly<Record<ActivityApproval, string>> = {
  none_needed: "No approval needed",
  not_asked: "Stopped before anyone was asked",
  once: "Allowed once",
  asset_in_chat: "Allowed for this asset in this chat",
  denied: "Denied",
  mode_ask: "Allowed by the Ask mode",
  mode_ask_for_changes: "Allowed by the Ask for changes mode",
  mode_full_auto: "Allowed by the Full auto mode",
};

export function approvalLabel(approval: ActivityApproval): string {
  return APPROVALS[approval];
}

/** Why the user was asked, in one sentence. */
export function askedReason(record: Pick<ActivityRecord, "asked">): string | null {
  const asked = record.asked;
  if (!asked) return null;
  if (asked.about === "reveal") return "Showing a secret always asks you.";
  if (asked.about === "type_secret") return "Typing a secret outside its own asset always asks you.";
  if (asked.kind === "always_ask") return "This action always asks you.";
  return asked.mode ? `The chat's ${MODES[asked.mode]} mode asks before this kind of action.` : "Conduit's approval mode asks before this kind of action.";
}

/** Who answered and how. */
export function answeredByLabel(by: ActivityAnswerSource | null): string | null {
  if (!by) return null;
  if (by.via === "window") return "You, in Conduit";
  if (by.via === "notice") return "You, from a notification";
  if (by.via === "conduit") return "Conduit, because the agent stopped waiting or the vault locked";
  const phone = by.phone ?? "a paired phone";
  return by.verified ? `You, on ${phone}, with Face ID, Touch ID or the passcode` : `You, on ${phone}`;
}

/** Who acted. */
export function agentLabel(record: Pick<ActivityRecord, "agent">): string {
  const name = record.agent.name ?? "Unnamed program";
  if (record.agent.caller === "remote") return `${name} (paired phone)`;
  if (record.agent.caller === "outside") return `${name} (self-declared)`;
  return name;
}

/** The chat that acted, as it is named now when it still exists. */
export function chatLabel(record: Pick<ActivityRecord, "chat_title" | "chat_name" | "chat_id">): string | null {
  return record.chat_title ?? record.chat_name ?? (record.chat_id ? "A chat that was deleted" : null);
}

export function whereLabel(record: Pick<ActivityRecord, "vault" | "asset">): string {
  const asset = record.asset?.name;
  const vault = record.vault?.name ?? "No vault open";
  return asset ? `${asset}, ${vault}` : vault;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function dayStart(at: number): number {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** "Today", "Yesterday", then the weekday and date. */
export function dayLabel(at: number, now: number = Date.now()): string {
  const days = Math.round((dayStart(now) - dayStart(at)) / DAY_MS);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Date(at).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

export function timeLabel(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

/** Records newest first, in runs of one day. */
export function groupByDay<T extends { at: number }>(records: readonly T[]): Array<{ day: number; items: T[] }> {
  const groups: Array<{ day: number; items: T[] }> = [];
  for (const record of records) {
    const day = dayStart(record.at);
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.items.push(record);
    else groups.push({ day, items: [record] });
  }
  return groups;
}

export function durationLabel(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}
