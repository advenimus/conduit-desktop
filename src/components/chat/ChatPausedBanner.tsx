import { Button, IconSlot, Tray, TrayHead, TraySheet } from "@conduit/design-system";
import ChatColumn from "./ChatColumn";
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
    <ChatColumn className="pt-1 pb-3">
      <section data-cv-chat-paused="" aria-label="Paused chat">
        <Tray>
          <TrayHead title={title} leading={<IconSlot icon={lock ? "lock" : "pauseCircle"} className="text-ink-muted" />} />
          <TraySheet inset="text" className="flex flex-col gap-3">
            <ul className="flex flex-col gap-1 text-body text-ink-secondary">
              {lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-2">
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
          </TraySheet>
        </Tray>
      </section>
    </ChatColumn>
  );
}
