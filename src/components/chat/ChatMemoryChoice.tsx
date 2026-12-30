import { Button, IconSlot, Tag, cx } from "@conduit/design-system";
import { CONTROL_WORDS } from "./composerControl";
import { MEMORY_OFF_REFUSAL, MEMORY_OFF_TAG, MEMORY_OFF_TOOLTIP } from "../../../electron/services/memory/memory-switch";

/** New chat's "Don't use memory": off by default, and fixed once the chat starts. */
export function ChatMemoryChoice({ off, onChange }: { off: boolean; onChange: (off: boolean) => void }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      data-cv-chat-memory-choice=""
      aria-pressed={off}
      aria-label="Don't use memory"
      title="The chat loads no memories and saves none."
      onClick={() => onChange(!off)}
    >
      <span className={cx(CONTROL_WORDS, off ? "text-ink" : "text-ink-muted")}>
        <IconSlot icon="eyeOff" className="shrink-0" />
        <span className="@max-[32rem]:sr-only">Don't use memory</span>
      </span>
    </Button>
  );
}

/** The header's mark on a chat with memory off; `chosen`: the chat itself was started with memory off, not only the switch in Settings. */
export function MemoryOffTag({ chosen }: { chosen: boolean }) {
  return (
    <Tag data-cv-chat-memory-off="" title={chosen ? MEMORY_OFF_REFUSAL : MEMORY_OFF_TOOLTIP} icon="eyeOff" className="whitespace-nowrap">
      {MEMORY_OFF_TAG}
    </Tag>
  );
}
