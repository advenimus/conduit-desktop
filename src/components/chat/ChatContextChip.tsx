import { IconButton, IconSlot } from "../ui";
import { contextLabel, type ChatContext } from "../../lib/chatContext";

const TITLES = {
  asset: "Told to the agent with your first message. It still asks before it acts.",
  carry_over: "A summary of the last chat, told to the agent with your first message as background.",
  scheduled: "Told to the agent with the saved instructions of a scheduled chat.",
} as const;

/** What the new chat will be told ahead of the first message, with a way to leave it out. */
export default function ChatContextChip({ context, onRemove }: { context: ChatContext; onRemove: () => void }) {
  const label = contextLabel(context);
  return (
    <div className="shrink-0 px-6 pb-1.5">
      <div className="mx-auto flex max-w-[712px]">
        <span
          data-cv-chat-context={context.kind}
          title={TITLES[context.kind]}
          className="flex h-6 min-w-0 items-center gap-1.5 rounded border border-card-border bg-well pl-2 text-label text-ink-secondary"
        >
          <IconSlot icon={context.kind === "asset" ? "server" : "notes"} size={12} className="shrink-0 text-ink-faint" />
          <span className="truncate">{label}</span>
          <IconButton icon="close" size="sm" label={`Leave out ${label}`} onClick={onRemove} />
        </span>
      </div>
    </div>
  );
}
