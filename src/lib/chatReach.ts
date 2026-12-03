/** What the "Can reach" picker and chips show for a chat's vault reach, from the open vaults. */

import type { VaultReach } from "./chatEvents";
import type { OpenVaultView } from "../stores/open-vault-list";

export { REACH_HELD_FOR } from "../../electron/services/chats/vault-reach";

export const ALL_OPEN_VAULTS_LABEL = "All open vaults";
export const LATER_VAULTS_NOTE = "Includes vaults you open later";
export const CODEX_REACH_NOTE = "Codex chats reach every open vault for now.";

export interface ReachRow {
  readonly id: string;
  readonly name: string;
  readonly open: boolean;
  readonly checked: boolean;
}

const FALLBACK_NAME = "Vault";

function openName(v: OpenVaultView): string {
  return v.displayName || v.name || FALLBACK_NAME;
}

/** Every open vault, then the chosen vaults that are not open now. */
export function reachRows(reach: VaultReach, openVaults: readonly OpenVaultView[]): ReachRow[] {
  const chosen = (id: string) => reach.kind === "all" || reach.vaults.some((v) => v.id === id);
  const open = openVaults.map((v) => ({ id: v.id, name: openName(v), open: true, checked: chosen(v.id) }));
  const closed = reach.kind === "chosen" ? reach.vaults.filter((v) => !openVaults.some((o) => o.id === v.id)) : [];
  return [...open, ...closed.map((v) => ({ id: v.id, name: v.name, open: false, checked: true }))];
}

/** The chips of the chat header: one for all open vaults, else one per chosen vault. */
export function reachChips(reach: VaultReach, openVaults: readonly OpenVaultView[]): { name: string; title: string }[] {
  if (reach.kind === "all") return [{ name: ALL_OPEN_VAULTS_LABEL, title: LATER_VAULTS_NOTE }];
  if (reach.vaults.length === 0) return [{ name: "No vault", title: "This chat cannot reach any vault" }];
  return reach.vaults.map((chosen) => {
    const open = openVaults.find((v) => v.id === chosen.id);
    return open ? { name: openName(open), title: openName(open) } : { name: chosen.name, title: `${chosen.name} is not open` };
  });
}

/** Unticking "All open vaults" keeps every vault open now; ticking it reaches every open vault again. */
export function withAll(all: boolean, openVaults: readonly OpenVaultView[]): VaultReach {
  if (all || openVaults.length === 0) return { kind: "all" };
  return { kind: "chosen", vaults: openVaults.map((v) => ({ id: v.id, name: openName(v) })) };
}

/** The reach with one vault ticked or unticked; the last vault ticked stays ticked. */
export function withVault(reach: VaultReach, rows: readonly ReachRow[], id: string, on: boolean): VaultReach {
  const next = rows.filter((r) => (r.id === id ? on : r.checked)).map((r) => ({ id: r.id, name: r.name }));
  return next.length === 0 ? reach : { kind: "chosen", vaults: next };
}

/** How chat_start and chat_set_reach take a reach. */
export function reachArg(reach: VaultReach): "all" | string[] {
  return reach.kind === "all" ? "all" : reach.vaults.map((v) => v.id);
}
