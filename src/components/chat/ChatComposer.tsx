import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { IconButton } from "../ui";
import { splitDetails } from "../../lib/errorDetail";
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
    drafts.set(shownKey, text);
    setShownKey(draftKey);
    setText(drafts.get(draftKey) ?? "");
  }
  const textRef = useRef(text);
  textRef.current = text;
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      draftsRef.current.set(keyRef.current, textRef.current);
    };
  }, []);
  const input = useRef<HTMLTextAreaElement>(null);
  // Only a new key puts text back, so the same refill never overwrites what the user typed since.
  const applied = useRef(refill?.key);
  useEffect(() => {
    if (!refill || refill.key === applied.current) return;
    applied.current = refill.key;
    setText(refill.text);
    input.current?.focus();
  }, [refill]);
  const focusBox = useCallback(() => input.current?.focus(), []);
  const failure = error ? splitDetails(error) : null;
  const canSend = text.trim() !== "" && !busy && !ended && blockedReason === null;

  // A failed send puts the message back only where the box is still empty, so newer typing is never overwritten.
  const restore = (from: string, message: string) => {
    if (mounted.current && keyRef.current === from) setText((now) => (now === "" ? message : now));
    else if ((draftsRef.current.get(from) ?? "") === "") draftsRef.current.set(from, message);
  };

  const send = async () => {
    if (!canSend) return;
    const message = text.trim();
    const from = draftKey;
    setText("");
    if (!(await onSend(message))) restore(from, message);
  };

  return (
    <div data-cv-chat-composer="" className="shrink-0 px-6 pb-4">
      <div className="mx-auto max-w-content">
        {status}
        {failure && (
          <div className="mb-2">
            <p role="alert" className="text-body text-danger">
              <WithCode text={failure.text} />
            </p>
            {failure.detail && <ErrorDetails detail={failure.detail} />}
          </div>
        )}
        <div className="rounded-lg border border-card-border bg-overlay transition-[border-color] duration-100 focus-within:border-accent">
          <textarea
            ref={input}
            aria-label="Message"
            rows={2}
            value={text}
            disabled={ended}
            placeholder={ended ? endedText : placeholder}
            onChange={(e) => setText(e.target.value)}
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
            className="block max-h-60 min-h-11 w-full resize-none bg-transparent px-3 pt-3 pb-2 text-body text-ink outline-none placeholder:text-ink-muted disabled:opacity-60"
          />
          <div data-cv-chat-controls="" className="@container flex items-end gap-2 px-2 pb-2">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5">{controls?.(focusBox)}</div>
            {onStop ? (
              <IconButton icon="playerStopFilled" label="Stop" className="bg-hover" onClick={onStop} />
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
          </div>
        </div>
      </div>
    </div>
  );
}
