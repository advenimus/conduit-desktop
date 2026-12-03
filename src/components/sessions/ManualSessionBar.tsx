import { Button } from "../ui";
import { useOpenSessionsStore } from "../../stores/openSessionsStore";
import { useVaultStore } from "../../stores/vaultStore";
import { sessionVaultLabel } from "../../lib/openSessionLabels";
import { isAsset, startChatAboutAsset } from "../../lib/startChatAboutAsset";

const TYPE_NAMES: Readonly<Record<string, string>> = { ssh: "SSH", rdp: "RDP", vnc: "VNC", web: "Web" };

/** Over a session the user opened to an asset: no chat owns it, and a chat can start about the asset. */
export default function ManualSessionBar({ sessionId }: { sessionId: string }) {
  const record = useOpenSessionsStore((s) => s.sessions.find((r) => r.sessionId === sessionId));
  const openVaults = useVaultStore((s) => s.openVaults);
  if (!record || record.openedBy.kind !== "manual" || !record.entryId || !record.vault || !isAsset(record.connectionType)) return null;

  const vaultName = sessionVaultLabel(record.vault, openVaults);
  const target = {
    asset: { id: record.entryId, name: record.name, type: record.connectionType },
    vault: { id: record.vault.vaultId, name: vaultName },
  };
  return (
    <div data-cv-manual-session-bar="" className="flex h-8 w-full shrink-0 items-center gap-2 border-b border-divider bg-editor px-3 text-label">
      <span className="truncate font-semibold text-ink">{record.name}</span>
      <span className="shrink-0 text-ink-faint">{TYPE_NAMES[record.connectionType]} in {vaultName}</span>
      <span className="truncate text-ink-faint">Manual session, opened by you.</span>
      <span className="flex-1" />
      <Button size="sm" variant="secondary" icon="messageChatbot" data-cv-start-chat-about="" onClick={() => void startChatAboutAsset(target)}>
        Start a chat about {record.name}
      </Button>
    </div>
  );
}
