import { startChatAbout, type AssetTarget } from "../stores/chatStore";
import { CHAT_SESSION_ID } from "./dashboardSessions";
import { ensurePinnedTabs } from "./openHome";
import { focusSession } from "./focusSession";

const ASSET_TYPES: ReadonlySet<string> = new Set(["ssh", "rdp", "vnc", "web"]);

/** An entry a chat can be started about: one you connect to (SSH, RDP, VNC or web). */
export function isAsset(entryType: string | undefined): boolean {
  return entryType !== undefined && ASSET_TYPES.has(entryType);
}

/** Shows a new chat about the asset in the Chat tab; the user then says what they want. Other chats keep running. */
export async function startChatAboutAsset(target: AssetTarget): Promise<void> {
  await startChatAbout(target);
  ensurePinnedTabs();
  focusSession(CHAT_SESSION_ID);
}
