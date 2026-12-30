import { CREDENTIAL_TYPES } from "../types/credential";
import type { EntryMeta, EntryType } from "../types/entry";
import { isRdGateway } from "./rdpGateway";

/** What an entry is called. An RD Gateway is stored as a credential, but it is not a login. */
export type EntryKind = EntryType | "rd_gateway";

export const TYPE_LABELS: Readonly<Record<EntryKind | "folder", string>> = {
  ssh: "SSH",
  rdp: "RDP",
  vnc: "VNC",
  web: "Web",
  command: "Command",
  document: "Document",
  credential: "Credential",
  rd_gateway: CREDENTIAL_TYPES.rd_gateway.label,
  folder: "Folder",
};

export function entryKindOf(entry: Pick<EntryMeta, "entry_type" | "credential_type">): EntryKind {
  return isRdGateway(entry) ? "rd_gateway" : entry.entry_type;
}

export function typeLabel(type: string): string {
  return TYPE_LABELS[type as EntryKind] ?? type;
}
