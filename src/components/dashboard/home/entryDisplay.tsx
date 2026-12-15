import type { EntryMeta, EntryType, FolderData } from "../../../types/entry";
import { getEntryColor, getEntryIcon } from "../../entries/entryIcons";
import { useEntryStore } from "../../../stores/entryStore";
import { useTierStore } from "../../../stores/tierStore";
import { openDashboardForEntry } from "../../../lib/openDashboard";
import type { ReactNode } from "react";
import { IconButton } from "../../ui";
import { copyEntryPassword } from "../../../lib/entryLogin";
import { useVaultStore } from "../../../stores/vaultStore";

export const TYPE_LABELS: Readonly<Record<EntryType | "folder", string>> = {
  ssh: "SSH",
  rdp: "RDP",
  vnc: "VNC",
  web: "Web",
  command: "Command",
  document: "Document",
  credential: "Credential",
  folder: "Folder",
};

export function typeLabel(type: string): string {
  return TYPE_LABELS[type as EntryType] ?? type;
}

export function EntryIcon({ entry }: { entry: Pick<EntryMeta, "entry_type" | "icon" | "color"> }) {
  const Icon = getEntryIcon(entry.entry_type, false, entry.icon);
  const color = getEntryColor(entry.entry_type, entry.color);
  return <Icon size={16} className={color.className} style={color.style} />;
}

export function FolderIcon({ folder }: { folder: Pick<FolderData, "icon" | "color"> }) {
  const Icon = getEntryIcon("folder", false, folder.icon);
  const color = getEntryColor("folder", folder.color);
  return <Icon size={16} className={color.className} style={color.style} />;
}

/**
 * A Home row's label: an optional state mark before the name, and the vault after it when several are open.
 * The right column of a Home row is kept for time.
 */
export function HomeRowLabel({ state, children, after, vaultName }: { state?: ReactNode; children: ReactNode; after?: ReactNode; vaultName?: string | null }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      {state}
      <span data-home-name="" className="truncate">{children}</span>
      {after}
      {vaultName && <span data-home-vault="" className="shrink-0 text-meta text-ink-muted">{vaultName}</span>}
    </span>
  );
}

/** Entries that count toward the plan's connection limit (everything but credentials and documents). */
export function countConnections(entries: readonly EntryMeta[]): number {
  return entries.filter((e) => e.entry_type !== "credential" && e.entry_type !== "document").length;
}

/** The entry's vault comes to front first, as a click in its tree would, so its info tab and open both use it. */
async function frontFor(vaultId: string | undefined): Promise<void> {
  if (vaultId !== undefined && useVaultStore.getState().activeVaultId !== vaultId) await useVaultStore.getState().activateVault(vaultId);
}

/** The Home open rule: a credential shows its info tab, anything else opens (locked entries toast in openEntry). */
export async function openHomeEntry(entry: Pick<EntryMeta, "id" | "entry_type">, vaultId?: string): Promise<void> {
  await frontFor(vaultId);
  if (entry.entry_type === "credential") {
    openDashboardForEntry(entry.id);
    return;
  }
  await useEntryStore.getState().openEntry(entry.id, vaultId);
}

/** Copy password (not for entries the plan locks) and View info, the trailing actions of Home entry rows. */
export function EntryRowActions({ entryId, vaultId }: { entryId: string; vaultId?: string }) {
  const locked = useTierStore((s) => s.lockedEntryIds.has(entryId));
  return (
    <>
      {!locked && <IconButton size="sm" icon="key" label="Copy password" onClick={() => void copyEntryPassword(entryId, vaultId)} />}
      <IconButton size="sm" icon="infoCircle" label="View info" onClick={() => void frontFor(vaultId).then(() => openDashboardForEntry(entryId))} />
    </>
  );
}
