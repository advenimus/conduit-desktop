import type { OpenSession, OpenSessionOpener } from "../stores/openSessionsStore";
import type { OpenVaultView } from "../stores/open-vault-list";
import { vaultName } from "./startup-vault-copy";
import { chatTitleOf } from "../stores/chatListStore";

/** Who owns a session, as the list and the tab marks show it. External agents name themselves; a chat goes by its current name. */
export function openerLabel(openedBy: OpenSessionOpener): string {
  if (openedBy.kind === "manual") return "You";
  if (openedBy.kind === "chat") return chatTitleOf(openedBy.chatId, openedBy.name.trim() || "New chat");
  return openedBy.name ? `${openedBy.name} (self-declared)` : "Unnamed agent";
}

export function sessionVaultLabel(vault: OpenSession["vault"], openVaults: readonly OpenVaultView[]): string {
  if (vault === null) return "No vault";
  const open = openVaults.find((v) => v.id === vault.vaultId);
  if (vault.kind === "team") return open?.name ?? "Team vault";
  return open?.path ? vaultName(open.path) : "Personal vault";
}
