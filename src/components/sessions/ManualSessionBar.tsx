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
  const startLabel = `Start a chat about ${record.name}`;
  // The machine name is the bar's point: the meta gives way first, then "Opened by you" and the button's words drop in a narrow pane.
  return (
    <div data-cv-manual-session-bar="" className="@container flex h-8 w-full shrink-0 items-center gap-2 border-b border-divider bg-editor px-3 text-meta">
      <span data-cv-session-name="" className="max-w-3/5 shrink-0 truncate font-semibold text-ink">{record.name}</span>
      <span data-cv-session-meta="" className="min-w-0 truncate text-ink-muted">{TYPE_NAMES[record.connectionType]} in {vaultName}</span>
      <span data-cv-session-opener="" className="hidden shrink-0 text-ink-muted @lg:inline">Opened by you</span>
      <span className="flex-1" />
      <Button
        size="sm"
        variant="secondary"
        icon="message"
        aria-label={startLabel}
        title={startLabel}
        data-cv-start-chat-about=""
        className="shrink-0 @max-xl:px-1"
        onClick={() => void startChatAboutAsset(target)}
      >
        <span className="hidden @xl:inline">{startLabel}</span>
      </Button>
    </div>
  );
}
