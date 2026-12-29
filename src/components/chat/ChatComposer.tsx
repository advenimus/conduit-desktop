import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { IconButton, InlineNote, Textarea } from "@conduit/design-system";
import { splitDetails } from "../../lib/errorDetail";
import ChatColumn from "./ChatColumn";
import ErrorDetails from "./ErrorDetails";
import WithCode from "./WithCode";

/** Where the box keeps each chat's unsent text, so it outlasts the box being drawn again. */
export interface DraftShelf {
  get(key: string): string | undefined;
  set(key: string, text: string): void;
}

interface Props {
  /** Names the chat the box belongs to; each key keeps its own draft while another shows. */
  draftKey: string;
  /** Defaults to the box's own shelf, which goes with it. */
  drafts?: DraftShelf;
  placeholder: string;
  /** The box and Send are off: a reply is coming, the message is on its way, or the chat ended. */
  busy: boolean;
  ended: boolean;
  /** What the box says once the chat ended. */
  endedText?: string;
  error: string | null;
  /** Why Send is off before the user has tried, for example no Claude Code on this computer. */
  blockedReason?: string | null;
  /** Sends the text; resolves false when it failed, so the text stays in the box. */
  onSend: (text: string) => Promise<boolean>;
  /** Stops the reply that is running; present only while one runs, when it takes the place of Send. Escape in the box does the same. */
  onStop?: () => void;
  /** Text put back in the box, for example after a rewind; each new `key` replaces what is there. */
  refill?: { text: string; key: number } | null;
  /** The chat's controls in the box's bottom row, before Send; `focusBox` puts the focus back in the box. */
  controls?: (focusBox: () => void) => ReactNode;
  /** A quiet line over the box: the one live mark while a reply is being written, or a note. */
  status?: ReactNode;
}

export default function ChatComposer({ draftKey, drafts: shelf, placeholder, busy, ended, endedText = "This chat has ended. Start a new chat to go on.", error, blockedReason = null, onSend, onStop, refill, controls, status }: Props) {
  const [ownShelf] = useState<DraftShelf>(() => new Map<string, string>());
  const drafts = shelf ?? ownShelf;
  const [text, setText] = useState(() => drafts.get(draftKey) ?? "");
  const [shownKey, setShownKey] = useState(draftKey);
  const keyRef = useRef(draftKey);
  keyRef.current = draftKey;
  if (shownKey !== draftKey) {
    setShownKey(draftKey);
    setText(drafts.get(draftKey) ?? "");
  }
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  // Saved as it changes, never while the box is drawn: the shelf can be state other parts of the window draw from.
  const write = useCallback(
    (next: string) => {
      setText(next);
      drafts.set(draftKey, next);
    },
    [drafts, draftKey],
  );
  const input = useRef<HTMLTextAreaElement>(null);
  // Only a new key puts text back, so the same refill never overwrites what the user typed since.
  const applied = useRef(refill?.key);
  useEffect(() => {
    if (!refill || refill.key === applied.current) return;
    applied.current = refill.key;
    write(refill.text);
    input.current?.focus();
  }, [refill, write]);
  const focusBox = useCallback(() => input.current?.focus(), []);
  const failure = error ? splitDetails(error) : null;
  const canSend = text.trim() !== "" && !busy && !ended && blockedReason === null;

  // A failed send puts the message back only where the box is still empty, so newer typing is never overwritten.
  const restore = (from: string, message: string) => {
    if ((draftsRef.current.get(from) ?? "") !== "") return;
    draftsRef.current.set(from, message);
    if (keyRef.current === from) setText(message);
  };

  const send = async () => {
    if (!canSend) return;
    const message = text.trim();
    const from = draftKey;
    write("");
    if (!(await onSend(message))) restore(from, message);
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
      {/* The blue edge means "type here", so it is there for the words only, not for a control under them. */}
      <div className="rounded-lg border border-sheet-line bg-sheet shadow-raised transition-[border-color] has-[textarea:focus]:border-focus forced-colors:has-[textarea:focus]:outline-2">
        <Textarea
          bare
          ref={input}
          aria-label="Message"
          rows={2}
          value={text}
          disabled={ended}
          placeholder={ended ? endedText : placeholder}
          onChange={(e) => write(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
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
          <div className="relative flex min-h-toolbar flex-wrap items-center gap-y-0.5 *:nth-last-2:mr-9">
            {controls?.(focusBox)}
            <span className="absolute right-0 bottom-0 flex">
              {onStop ? (
                <IconButton icon="playerStopFilled" label="Stop" tone="secondary" onClick={onStop} />
              ) : (
                <IconButton
                  icon="arrowUp"
                  label="Send"
                  tone="primary"
                  onClick={() => void send()}
                  disabled={!canSend}
                  disabledReason={blockedReason ?? undefined}
                />
              )}
            </span>
          </div>
        </div>
      </div>
    </ChatColumn>
  );
}
