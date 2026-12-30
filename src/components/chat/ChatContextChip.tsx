import { IconButton, IconSlot } from "@conduit/design-system";
import ChatColumn from "./ChatColumn";
import { contextLabel, type ChatContext } from "../../lib/chatContext";

const TITLES = {
  asset: "Told to the agent with your first message. It still asks before it acts.",
  scheduled: "Told to the agent with the saved instructions of a scheduled chat.",
} as const;

/** What the new chat will be told ahead of the first message, with a way to leave it out. */
export default function ChatContextChip({ context, onRemove }: { context: ChatContext; onRemove: () => void }) {
  const label = contextLabel(context);
  return (
    <ChatColumn className="pb-2">
      <div className="flex">
        <span
          data-cv-chat-context={context.kind}
          title={TITLES[context.kind]}
          className="flex h-6 min-w-0 items-center gap-1.5 rounded-md bg-well pl-2 text-meta text-ink-secondary"
        >
          <IconSlot icon={context.kind === "asset" ? "server" : "notes"} className="shrink-0 text-ink-muted" />
          <span className="truncate">{label}</span>
          <IconButton icon="close" size="sm" label={`Leave out ${label}`} onClick={onRemove} />
        </span>
      </div>
    </ChatColumn>
  );
}
