import { EntryChip, type EntryChipProps, type EntryChipType } from "@conduit/design-system";
import type { EntryMeta } from "../../types/entry";
import { isRdGateway } from "../../lib/rdpGateway";
import { getEntryIcon } from "./entryIcons";

export type ChipEntry = Pick<EntryMeta, "entry_type" | "credential_type" | "icon" | "color">;

const CHIP_TYPES: ReadonlySet<string> = new Set<EntryChipType>(["ssh", "rdp", "vnc", "web", "credential", "document", "command"]);

/** The chip type whose color the entry takes; none for a type this version does not know. */
function chipType(entry: ChipEntry): EntryChipType | undefined {
  if (isRdGateway(entry)) return "rdp";
  if (entry.entry_type === "credential" && entry.credential_type === "ssh_key") return "sshkey";
  return CHIP_TYPES.has(entry.entry_type) ? (entry.entry_type as EntryChipType) : undefined;
}

interface EntryTypeChipProps extends Pick<EntryChipProps, "size" | "live" | "flat" | "className"> {
  entry: ChipEntry;
}

/** The chip before an entry's name: its type's drawing and color, or the ones a person set on the entry. */
export default function EntryTypeChip({ entry, live = false, ...rest }: EntryTypeChipProps) {
  return (
    <EntryChip
      type={chipType(entry)}
      icon={getEntryIcon(entry.entry_type, false, entry.icon, entry.credential_type)}
      color={entry.color || undefined}
      live={live}
      title={live ? "Connected" : undefined}
      {...rest}
    />
  );
}
