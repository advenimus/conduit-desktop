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
    <section data-cv-chat-paused="" aria-label="Paused chat" className="mx-auto mb-3 box-content flex max-w-content shrink-0 flex-col gap-2 px-6">
      <h3 className="flex h-7 items-center gap-2 text-body font-semibold text-ink">
        <IconSlot icon={lock ? "lock" : "pauseCircle"} className="shrink-0 text-ink-muted" />
        {title}
      </h3>
      <ul className="flex flex-col gap-1 pl-6 text-body text-ink-secondary">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2 pl-6">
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
        <span className="text-meta text-ink-muted">{TYPE_FIRST}</span>
      </div>
    </section>
  );
}
