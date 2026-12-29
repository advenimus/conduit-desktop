import { TerminalIcon } from "@conduit/design-system/icons";
import { getEntryColor, getEntryIcon } from "../entries/entryIcons";
import type { EntryType } from "../../types/entry";

const ENTRY_KINDS: ReadonlySet<string> = new Set(["ssh", "rdp", "vnc", "web", "command"]);

/** A session's protocol, in its entry colour; a local shell (or anything else) shows a terminal. */
export default function SessionKindIcon({ connectionType, size = 16 }: { connectionType: string; size?: number }) {
  if (!ENTRY_KINDS.has(connectionType)) return <TerminalIcon size={size} className="shrink-0 text-ink-muted" />;
  const Icon = getEntryIcon(connectionType as EntryType);
  const color = getEntryColor(connectionType as EntryType);
  return <Icon size={size} className={`shrink-0 ${color.className ?? ""}`} style={color.style} />;
}
