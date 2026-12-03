import { startChatAbout, type AssetTarget } from "../stores/chatStore";
import { toast } from "../components/common/Toast";
import { CHAT_SESSION_ID } from "./dashboardSessions";
import { ensurePinnedTabs } from "./openHome";
import { focusSession } from "./focusSession";

const ASSET_TYPES: ReadonlySet<string> = new Set(["ssh", "rdp", "vnc", "web"]);

/** An entry a chat can be started about: one you connect to (SSH, RDP, VNC or web). */
export function isAsset(entryType: string | undefined): boolean {
  return entryType !== undefined && ASSET_TYPES.has(entryType);
}

/** Makes the Chat tab's chat a new one about the asset and shows it; the user then says what they want. */
export async function startChatAboutAsset(target: AssetTarget): Promise<void> {
  const started = await startChatAbout(target);
  ensurePinnedTabs();
  focusSession(CHAT_SESSION_ID);
  if (!started) {
    toast.info("The open chat is still working", `Wait for its reply or stop it, then start the chat about ${target.asset.name}.`);
  }
}
