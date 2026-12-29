import { useCallback, type PointerEvent, type ReactNode } from "react";
import { cx, IconButton, isNumeric } from "@conduit/design-system";
import type { EntryMeta, EntryType } from "../../../types/entry";
import { titleWhenCut } from "../../../lib/cutTitle";
import { copyEntryPassword } from "../../../lib/entryLogin";
import { openDashboardForEntry } from "../../../lib/openDashboard";
import { bringVaultToFront } from "../../../lib/vaultFront";
import { useEntryStore } from "../../../stores/entryStore";
import { useTierStore } from "../../../stores/tierStore";
import { entryAddress } from "../../entries/entryAddress";
import { useAddressOnRight } from "../../vault-panel/panelSettings";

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

/** An entry's address, or null for a person who hides addresses beside entries. The choice is the vault panel's. */
export function useHomeAddress(): (entry: Parameters<typeof entryAddress>[0]) => string | null {
  const shown = useAddressOnRight();
  return useCallback((entry) => (shown ? entryAddress(entry) : null), [shown]);
}

interface Facts {
  address: string | null;
  vaultName: string | null;
}

interface FactsProps extends Facts {
  /**
   * What is cut last. In a row the address, which people know a server by: the vault's name ends in dots first, then it
   * leaves. On a card, which has more room, the vault: a long address ends in dots beside the whole name.
   */
  keeps?: "address" | "vault";
}

/** One line high. What finds no room on a line wraps, and all but one line is cut off. */
const ONE_LINE = "flex h-lh flex-wrap overflow-hidden";
/** This box shows its last line, so an address with too little room leaves when what follows it wraps. */
const LAST_LINE = cx(ONE_LINE, "content-end");

/** titleWhenCut for words drawn from data-vault, which are not in the page. */
function vaultWhenCut({ currentTarget: line }: PointerEvent<HTMLElement>): void {
  if (line.scrollWidth > line.clientWidth) line.title = line.dataset.vault ?? "";
  else line.removeAttribute("title");
}

const LAYOUT = {
  // An address with less than 80px leaves.
  address: { box: cx(ONE_LINE, "basis-20"), address: "max-w-full", rest: "max-w-max min-w-0 grow basis-14", vault: "min-w-0" },
  // Each asks for the width given here, or for all it needs when that is less, and the line for the sum. What is left goes to the address first.
  vault: { box: "flex basis-[min-content]", address: "w-20 max-w-max shrink-0 grow-99999", rest: "shrink-0 grow", vault: "w-36 max-w-max grow" },
} as const;

function AddressAndVault({ address, vaultName, keeps }: { address: string; vaultName: string; keeps: "address" | "vault" }) {
  const layout = LAYOUT[keeps];
  return (
    <span className={cx("min-w-0 grow-99999", layout.box)}>
      <span className={cx("truncate", layout.address, isNumeric(address) && "tabular-nums")} onPointerEnter={titleWhenCut}>
        {address}
      </span>
      <span className={cx("flex", layout.rest)}>
        <span className="shrink-0 whitespace-pre"> · </span>
        <span data-home-vault="" className={cx("truncate", layout.vault)} onPointerEnter={titleWhenCut}>
          {vaultName}
        </span>
      </span>
    </span>
  );
}

/** The quiet words of an entry on one line: its address, then its vault when several are open. Without room for both, the vault alone. */
export function QuietFacts({ address, vaultName, keeps = "address" }: FactsProps) {
  if (!address) {
    return (
      vaultName && (
        <span data-home-vault="" className="block truncate" onPointerEnter={titleWhenCut}>
          {vaultName}
        </span>
      )
    );
  }
  if (!vaultName) {
    return (
      <span className={LAST_LINE}>
        <span className={cx("max-w-max min-w-0 grow basis-20 truncate", isNumeric(address) && "tabular-nums")} onPointerEnter={titleWhenCut}>
          {address}
        </span>
        <span className="h-lh w-px shrink-0" />
      </span>
    );
  }
  return (
    <span className={LAST_LINE}>
      <AddressAndVault address={address} vaultName={vaultName} keeps={keeps} />
      {/* Drawn from an attribute, so the name is in the page, and read out, once. */}
      <span aria-hidden="true" data-vault={vaultName} className="min-w-0 flex-1 truncate before:content-[attr(data-vault)]" onPointerEnter={vaultWhenCut} />
    </span>
  );
}

/** A Home row's label: the name, then the quiet words. Short names take the same room, so the addresses line up. */
export function HomeRowLabel({ children, address, vaultName }: Facts & { children: ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span
        data-home-name=""
        // Beside a long name a vault keeps 8rem, enough for "Acme Infrastructure", but in a narrow row the name comes first.
        className={cx("shrink-0 truncate", address && "min-w-22", vaultName ? "max-w-[max(60%,calc(100%-8.5rem))]" : "max-w-full")}
        onPointerEnter={titleWhenCut}
      >
        {children}
      </span>
      {(address || vaultName) && (
        <span className="min-w-0 flex-1 text-meta font-normal text-ink-muted">
          <QuietFacts address={address} vaultName={vaultName} />
        </span>
      )}
    </span>
  );
}

/** Entries that count toward the plan's connection limit (everything but credentials and documents). */
export function countConnections(entries: readonly EntryMeta[]): number {
  return entries.filter((e) => e.entry_type !== "credential" && e.entry_type !== "document").length;
}

/** The Home open rule: a credential shows its info tab, anything else opens (locked entries toast in openEntry). */
export async function openHomeEntry(entry: Pick<EntryMeta, "id" | "entry_type">, vaultId?: string): Promise<void> {
  await bringVaultToFront(vaultId);
  if (entry.entry_type === "credential") {
    openDashboardForEntry(entry.id);
    return;
  }
  await useEntryStore.getState().openEntry(entry.id, vaultId);
}

/** Copy password (not for entries the plan locks) and View info, the actions of Home entry rows and cards. */
export function EntryRowActions({ entryId, vaultId }: { entryId: string; vaultId?: string }) {
  const locked = useTierStore((s) => s.lockedEntryIds.has(entryId));
  return (
    <>
      {!locked && <IconButton size="sm" icon="key" label="Copy password" onClick={() => void copyEntryPassword(entryId, vaultId)} />}
      <IconButton size="sm" icon="infoCircle" label="View info" onClick={() => void bringVaultToFront(vaultId).then(() => openDashboardForEntry(entryId))} />
    </>
  );
}
