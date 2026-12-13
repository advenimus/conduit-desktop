import { Button, IconSlot } from "../ui";
import type { PausedChat } from "../../lib/chatPause";
import { pausedWords, TYPE_FIRST } from "../../../electron/services/chats/paused-words";

interface BannerProps {
  paused: PausedChat;
  busy: boolean;
  onContinue: () => void;
  /** For a chat a vault lock paused: whether that vault is open again, and how to unlock it. */
  vaultOpen?: boolean;
  onUnlock?: () => void;
  /** Offered only where the vault can be trusted instead of unlocked. */
  onTrust?: () => void;
}

/**
 * A chat Conduit closed while it was working: what closed, what will be asked again, and Continue. A
 * chat a vault lock paused says which vault, offers Unlock while it is locked, and Continue once it is open.
 */
export default function ChatPausedBanner({ paused, busy, onContinue, vaultOpen = false, onUnlock, onTrust }: BannerProps) {
  const lock = paused.lock;
  const { title, lines } = pausedWords(paused, vaultOpen);
  return (
    <section data-cv-chat-paused="" aria-label="Paused chat" className="mx-auto mb-2.5 flex w-[calc(100%-48px)] max-w-[712px] shrink-0 flex-col gap-2 rounded-lg border border-card-border bg-well px-3.5 py-3">
      <h3 className="flex items-center gap-2 text-body font-semibold text-ink">
        <IconSlot icon={lock ? "lock" : "pauseCircle"} size={16} className="text-ink-muted" />
        {title}
      </h3>
      <ul className="flex list-disc flex-col gap-0.5 pl-[18px] text-label text-ink-secondary">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <div className="flex items-center gap-2">
        {lock && !vaultOpen ? (
          <>
            <Button size="sm" variant="primary" icon="lockOpen" onClick={onUnlock}>
              Unlock {lock.vault.name}
            </Button>
            {onTrust && (
              <Button size="sm" icon="shieldCheck" onClick={onTrust}>
                Trust it instead
              </Button>
            )}
          </>
        ) : (
          <Button size="sm" variant="primary" icon="playerPlay" onClick={onContinue} disabled={busy}>
            Continue
          </Button>
        )}
        <span className="text-meta text-ink-faint">{TYPE_FIRST}</span>
      </div>
    </section>
  );
}
