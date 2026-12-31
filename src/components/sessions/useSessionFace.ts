import type { IconComponent } from "@conduit/design-system/icons";
import { useEntryStore } from "../../stores/entryStore";
import { useSessionStore } from "../../stores/sessionStore";
import { useVaultStore } from "../../stores/vaultStore";
import { vaultEntriesOf } from "../../stores/vault-entries";
import { entryAddress } from "../entries/entryAddress";
import { getEntryIcon } from "../entries/entryIcons";
import { useAddressOnRight } from "../vault-panel/panelSettings";

/** Whose session it is, for the pages that stand in for its screen. */
export interface SessionFace {
  /** The entry's name. A session of no entry goes by its tab's, which for a quick connection is the address. */
  readonly name: string;
  readonly kind: string;
  /** The drawing and the color a person set on the entry. */
  readonly icon?: IconComponent;
  readonly color?: string;
  /** Null without an entry, and for a person who hides addresses beside entries. */
  readonly address: string | null;
  readonly reconnecting: boolean;
}

export function useSessionFace(sessionId: string): SessionFace {
  const session = useSessionStore((s) => s.sessions.find((x) => x.id === sessionId));
  const frontId = useVaultStore((s) => s.activeVaultId);
  const entry = useEntryStore((s) => (session?.entryId ? vaultEntriesOf(s, session.vaultId ?? null, frontId).entries.find((e) => e.id === session.entryId) : undefined));
  const addressShown = useAddressOnRight();
  return {
    name: entry?.name ?? session?.title ?? "",
    kind: session?.type ?? "",
    icon: entry?.icon ? getEntryIcon(entry.entry_type, false, entry.icon) : undefined,
    color: entry?.color || undefined,
    address: entry && addressShown ? entryAddress(entry) : null,
    reconnecting: session?.metadata?.reconnecting === true,
  };
}
