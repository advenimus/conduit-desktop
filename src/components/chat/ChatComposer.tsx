import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { IconButton } from "../ui";
import { splitDetails } from "../../lib/errorDetail";
import ErrorDetails from "./ErrorDetails";
import WithCode from "./WithCode";

interface Props {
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
  /** Text put back in the box, for example after a rewind; each new `key` replaces what is there. */
  refill?: { text: string; key: number } | null;
  /** The chat's controls in the box's bottom row, before Send; `focusBox` puts the focus back in the box. */
  controls?: (focusBox: () => void) => ReactNode;
}

export default function ChatComposer({ placeholder, busy, ended, endedText = "This chat has ended. Start a new chat to go on.", error, blockedReason = null, onSend, refill, controls }: Props) {
  const [text, setText] = useState("");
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

  const send = async () => {
    if (!canSend) return;
    const message = text.trim();
    setText("");
    if (!(await onSend(message))) setText(message);
  };

  return (
    <div data-cv-chat-composer="" className="shrink-0 px-6 pb-4">
      <div className="mx-auto max-w-[712px]">
        {failure && (
          <div className="mb-2">
            <p role="alert" className="text-label text-danger">
              <WithCode text={failure.text} />
            </p>
            {failure.detail && <ErrorDetails detail={failure.detail} />}
          </div>
        )}
        <div className="rounded-lg border border-input-border bg-input focus-within:border-accent">
          <textarea
            ref={input}
            aria-label="Message"
            rows={2}
            value={text}
            disabled={ended}
            placeholder={ended ? endedText : placeholder}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
            className="block max-h-60 min-h-11 w-full resize-none bg-transparent px-3 py-2.5 text-body text-(--c-input-fg) outline-none placeholder:text-(--c-input-placeholder) disabled:opacity-60"
          />
          <div data-cv-chat-controls="" className="@container flex items-end gap-1.5 px-2 pb-1.5">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">{controls?.(focusBox)}</div>
            <IconButton icon="arrowUp" label="Send" onClick={() => void send()} disabled={!canSend} disabledReason={blockedReason ?? undefined} />
          </div>
        </div>
      </div>
    </div>
  );
}
