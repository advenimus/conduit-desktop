import { Button, SessionBar } from "@conduit/design-system";
import CutText from "./CutText";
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
  // The machine name is the bar's point: the meta gives way first and then the button's words are cut.
  // In a narrow pane "Opened by you" and the button's words drop.
  return (
    <SessionBar data-cv-manual-session-bar="">
      <CutText data-cv-session-name="" className="max-w-3/5 shrink-0 font-semibold text-ink">{record.name}</CutText>
      <CutText data-cv-session-meta="" className="shrink-9999 text-ink-muted">{TYPE_NAMES[record.connectionType]} in {vaultName}</CutText>
      <span data-cv-session-opener="" className="hidden shrink-0 text-ink-muted @lg:inline">Opened by you</span>
      <span className="flex-1" />
      <Button
        size="sm"
        icon="message"
        aria-label={startLabel}
        title={startLabel}
        data-cv-start-chat-about=""
        iconWhenNarrow
        truncate
        onClick={() => void startChatAboutAsset(target)}
      >
        {startLabel}
      </Button>
    </SessionBar>
  );
}
