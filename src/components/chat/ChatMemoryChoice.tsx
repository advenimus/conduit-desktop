import { IconSlot } from "../ui";
import { MEMORY_OFF_REFUSAL, MEMORY_OFF_TAG, MEMORY_OFF_TOOLTIP } from "../../../electron/services/memory/memory-switch";

const PILL = "flex h-6 shrink-0 items-center gap-1 rounded-full border px-2";

/** New chat's "Don't use memory": off by default, and fixed once the chat starts. */
export function ChatMemoryChoice({ off, onChange }: { off: boolean; onChange: (off: boolean) => void }) {
  return (
    <button
      type="button"
      data-cv-chat-memory-choice=""
      aria-pressed={off}
      aria-label="Don't use memory"
      title="The chat loads no memories and saves none."
      onClick={() => onChange(!off)}
      className={`${PILL} ${off ? "border-accent bg-selected text-ink" : "border-card-border text-ink-muted hover:bg-hover"}`}
    >
      <IconSlot icon="eyeOff" size={12} className="shrink-0" />
      <span className="whitespace-nowrap text-meta @max-[32rem]:sr-only">Don't use memory</span>
    </button>
  );
}

/** The header's mark on a chat with memory off; `chosen`: the chat itself was started with memory off, not only the switch in Settings. */
export function MemoryOffTag({ chosen }: { chosen: boolean }) {
  return (
    <span data-cv-chat-memory-off="" title={chosen ? MEMORY_OFF_REFUSAL : MEMORY_OFF_TOOLTIP} className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-selected px-2 text-meta text-ink-secondary">
      <IconSlot icon="eyeOff" size={12} />
      {MEMORY_OFF_TAG}
    </span>
  );
}
