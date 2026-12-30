import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { IconButton, InlineNote, Textarea, cx } from "@conduit/design-system";
import { splitDetails } from "../../lib/errorDetail";
import { SEND_NOW_KEYS } from "../../lib/shortcuts";
import { shortcutLabel } from "../../lib/shortcutLabel";
import { nextTurn, putBack, type Returned } from "../../lib/putBack";
import ChatColumn from "./ChatColumn";
import ErrorDetails from "./ErrorDetails";
import WithCode from "./WithCode";

/** Each chat's unsent text. The box shows it from here, so text put back from anywhere shows, and it outlasts the box being drawn again. */
export interface DraftShelf {
  get(key: string): string | undefined;
  set(key: string, text: string): void;
  /** Takes back a message that did not go, ahead of what was typed since. */
  putBack(key: string, message: Returned): void;
  /** Tells of every change; returns the stop. */
  subscribe(changed: () => void): () => void;
}

function ownShelf(): DraftShelf {
  const texts = new Map<string, string>();
  const returned = new Map<string, readonly Returned[]>();
  const told = new Set<() => void>();
  const set = (key: string, text: string) => {
    texts.set(key, text);
    told.forEach((changed) => changed());
  };
  return {
    get: (key) => texts.get(key),
    set,
    putBack: (key, message) => {
      const draft = putBack({ text: texts.get(key) ?? "", returned: returned.get(key) ?? [] }, message);
      returned.set(key, draft.returned);
      set(key, draft.text);
    },
    subscribe: (changed) => {
      told.add(changed);
      return () => told.delete(changed);
    },
  };
}

interface Props {
  /** Names the chat the box belongs to; each key keeps its own draft while another shows. */
  draftKey: string;
  /** Defaults to the box's own shelf, which goes with it. */
  drafts?: DraftShelf;
  placeholder: string;
  /** Send is off: the chat is still starting or opening. While a reply runs it stays on. */
  busy: boolean;
  ended: boolean;
  /** What the box says once the chat ended. */
  endedText?: string;
  error: string | null;
  /** Why Send is off before the user has tried, for example no Claude Code on this computer. */
  blockedReason?: string | null;
  /** Sends the text; resolves false when it failed, so the text stays in the box. */
  onSend: (text: string) => Promise<boolean>;
  /** Stops the reply that is running; present only while one runs, when it takes the place of Send, which stands beside it once there is text. Escape in the box does the same. */
  onStop?: () => void;
  /** Stops the running reply and sends the text at once, on Cmd/Ctrl+Enter; resolves as `onSend`. */
  onSendNow?: (text: string) => Promise<boolean>;
  /** Up in the empty box: puts the newest waiting message back in it. Absent when none waits. */
  onEditNewest?: () => void;
  /** What the box lies on, right above it: the waiting messages. */
  over?: (focusBox: () => void) => ReactNode;
  /** Text put back in the box, for example after a rewind; each new `key` replaces what is there, or without text only brings the focus. */
  refill?: { text?: string; key: number } | null;
  /** The chat's controls in the box's bottom row, before Send; `focusBox` puts the focus back in the box. */
  controls?: (focusBox: () => void) => ReactNode;
  /** A quiet line over the box: the one live mark while a reply is being written, or a note. */
  status?: ReactNode;
}

/** A click meant for Stop can land just after the reply ended, when Send stands there again. */
const LATE_STOP_MS = 600;

/** Tells a late Stop from a Send: a reply just ended in this chat, and nothing was typed since. */
function useStopGone(draftKey: string, running: boolean) {
  const goneAt = useRef(-Infinity);
  const last = useRef({ draftKey, running });
  useLayoutEffect(() => {
    if (last.current.draftKey !== draftKey) goneAt.current = -Infinity;
    else if (last.current.running && !running) goneAt.current = performance.now();
    last.current = { draftKey, running };
  }, [draftKey, running]);
  return {
    justGone: () => performance.now() - goneAt.current < LATE_STOP_MS,
    typed: () => (goneAt.current = -Infinity),
  };
}

export default function ChatComposer({ draftKey, drafts: shelf, placeholder, busy, ended, endedText = "This chat has ended. Start a new chat to go on.", error, blockedReason = null, onSend, onStop, onSendNow, onEditNewest, over, refill, controls, status }: Props) {
  const [own] = useState(ownShelf);
  const drafts = shelf ?? own;
  const text = useSyncExternalStore(drafts.subscribe, () => drafts.get(draftKey) ?? "");
  const write = useCallback((next: string) => drafts.set(draftKey, next), [drafts, draftKey]);
  const input = useRef<HTMLTextAreaElement>(null);
  // Only a new key puts text back, so the same refill never overwrites what the user typed since.
  const applied = useRef(refill?.key);
  useEffect(() => {
    if (!refill || refill.key === applied.current) return;
    applied.current = refill.key;
    if (refill.text !== undefined) write(refill.text);
    input.current?.focus();
  }, [refill, write]);
  const focusBox = useCallback(() => input.current?.focus(), []);
  const failure = error ? splitDetails(error) : null;
  const canSend = text.trim() !== "" && !busy && !ended && blockedReason === null;

  const running = onStop !== undefined;
  const stopGone = useStopGone(draftKey, running);

  const send = async (how = onSend) => {
    if (!canSend) return;
    const message = text.trim();
    const turn = nextTurn();
    write("");
    // It shows nowhere else, so the box it came from takes it back.
    if (!(await how(message))) drafts.putBack(draftKey, { turn, text: message });
  };

  const clickSend = () => {
    if (stopGone.justGone()) return;
    // Beside Stop the button leaves with the text, and the focus would go with it.
    if (running) focusBox();
    void send();
  };

  const clickStop = () => {
    // Stop goes with the reply, and the focus would go with it.
    focusBox();
    onStop?.();
  };

  return (
    <ChatColumn data-cv-chat-composer="" className="pb-4">
      {status}
      {failure && (
        <div className="mb-2">
          <InlineNote role="alert" icon="alertCircle" tone="danger" emphasis="strong">
            <WithCode text={failure.text} />
          </InlineNote>
          {failure.detail && (
            <div className="pl-6">
              <ErrorDetails detail={failure.detail} />
            </div>
          )}
        </div>
      )}
      {over?.(focusBox)}
      {/* The blue edge means "type here", so it is there for the words only, not for a control under them. */}
      <div className="relative rounded-lg border border-sheet-line bg-sheet shadow-raised transition-[border-color] has-[textarea:focus]:border-focus forced-colors:has-[textarea:focus]:outline-2">
        <Textarea
          bare
          ref={input}
          aria-label="Message"
          rows={2}
          value={text}
          disabled={ended}
          placeholder={ended ? endedText : placeholder}
          onChange={(e) => {
            stopGone.typed();
            write(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              // Enter held down on Stop repeats here, and must not send what is typed.
              if (!e.repeat) void send(e.metaKey || e.ctrlKey ? onSendNow : undefined);
            } else if (e.key === "ArrowUp" && text === "" && onEditNewest && !(e.shiftKey || e.altKey || e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              onEditNewest();
            } else if (e.key === "Escape" && onStop) {
              // An open menu or dialog takes Escape first (ui/layers.ts), so it only reaches the box with none open.
              e.preventDefault();
              e.stopPropagation();
              if (!e.repeat) onStop();
            }
          }}
        />
        <div data-cv-chat-controls="" className="@container pr-2 pb-2 pl-1">
          {/* Send stands at the end of the last line. The last control keeps its room free, so it never drops to a line of its own. */}
          <div className={cx("relative flex min-h-toolbar flex-wrap items-center gap-y-0.5", running && canSend ? "*:nth-last-2:mr-17.5" : "*:nth-last-2:mr-9")}>
            {controls?.(focusBox)}
            <span className="absolute right-0 bottom-0 flex gap-1.5">
              {(!running || canSend) && (
                <IconButton
                  icon="arrowUp"
                  label="Send"
                  title={running ? `Send (${shortcutLabel(SEND_NOW_KEYS)} stops the reply and sends it now)` : (blockedReason ?? "Send")}
                  tone="primary"
                  onClick={clickSend}
                  disabled={!canSend}
                />
              )}
              {onStop && <IconButton icon="playerStopFilled" label="Stop" tone="secondary" onClick={clickStop} />}
            </span>
          </div>
        </div>
      </div>
    </ChatColumn>
  );
}
