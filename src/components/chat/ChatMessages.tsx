import { Fragment, useRef, type ReactNode } from "react";
import { Spinner, IconButton, IconSlot, cx } from "../ui";
import TextBlock from "../ai/blocks/TextBlock";
import { OpenedSessionCard } from "./SessionCard";
import ChatHiddenPart from "./ChatHiddenPart";
import ErrorDetails from "./ErrorDetails";
import ThinkingRow from "./ThinkingRow";
import WithCode from "./WithCode";
import ChatScreenshots, { firstScreenshotTool } from "./ChatScreenshots";
import { MemoriesLine, MemoryNote, MemoryOfferCard, type MemoryOfferActions } from "./ChatMemoryNotes";
import { toast } from "../common/Toast";
import { useStickToBottom } from "../../hooks/useStickToBottom";
import { toolDisplayName } from "../../lib/toolName";
import { toolErrorLine } from "../../lib/toolErrorLine";
import { toolSummary } from "../../lib/toolSummary";
import type { AgentBlock, ChatMessage, ChatTranscript } from "../../lib/chatEvents";

const PROVIDER_NAMES = { claude: "Claude", codex: "Codex" } as const;

const TOOL_ICONS = { running: "loader", done: "circleCheck", error: "circleX", cut_off: "playerStop" } as const;
const TOOL_TONES = { running: "text-ink-faint", done: "text-success", error: "text-danger", cut_off: "text-warning" } as const;

function ToolRow({ block }: { block: Extract<AgentBlock, { kind: "tool" }> }) {
  const refused = block.refused === true;
  const failure = block.status === "error" && !refused ? toolErrorLine(block.output) : "";
  const name = toolDisplayName(block.name);
  const summary = toolSummary(block.input);
  return (
    <details data-cv-chat-tool={block.status} className="group rounded border border-card-border bg-well text-label">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 px-2 py-1 text-ink-secondary hover:text-ink">
        <IconSlot icon="chevronRight" size={12} className="text-ink-faint transition-transform group-open:rotate-90" />
        <IconSlot icon="tool" size={12} className="text-ink-faint" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-baseline gap-2">
            <span data-cv-chat-tool-label="" title={summary ?? undefined} className={cx("min-w-0 truncate font-mono", failure !== "" && "shrink-0 max-w-[40%]")}>
              {summary ?? name}
            </span>
            {failure !== "" && <span data-cv-chat-tool-failure="" className="min-w-0 flex-1 truncate text-danger">{failure}</span>}
          </span>
          {summary !== null && <span data-cv-chat-tool-name="" className="truncate text-meta text-ink-faint">{name}</span>}
        </span>
        {refused ? (
          <span className="shrink-0 text-ink-faint">Did not run</span>
        ) : (
          block.status === "cut_off" && <span className="shrink-0 text-ink-faint">Did not finish</span>
        )}
        <IconSlot
          icon={refused ? "ban" : TOOL_ICONS[block.status]}
          size={12}
          className={cx(refused ? "text-ink-faint" : TOOL_TONES[block.status], block.status === "running" && !refused && "animate-spin")}
        />
      </summary>
      <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words border-t border-card-border px-2 py-1.5 font-mono text-meta text-ink-muted">
        {block.output ?? JSON.stringify(block.input, null, 2)}
      </pre>
    </details>
  );
}

/** What the user can do with the chat's messages; absent where the chat is read only. */
export interface ChatRewindActions {
  /** A reply is in flight or a message is on its way, so the chat cannot go back yet. */
  busy: boolean;
  onRewind: (messageId: string, text: string) => void;
  onSwitchBack: (part: string) => void;
}

function AgentMessage({ blocks, working, cards, noticeTool }: { blocks: AgentBlock[]; working: boolean; cards: boolean; noticeTool: string | null }) {
  return (
    <div data-cv-chat-agent="" className="flex flex-col gap-2 text-body text-ink">
      {blocks.map((block, i) => {
        if (block.kind === "text") return <TextBlock key={i} content={block.text} />;
        if (block.kind === "tool") {
          return (
            <Fragment key={i}>
              <ToolRow block={block} />
              <ChatScreenshots block={block} withNotice={block.id === noticeTool} />
              {cards && <OpenedSessionCard block={block} />}
            </Fragment>
          );
        }
        return <ThinkingRow key={i} block={block} live={working && i === blocks.length - 1} />;
      })}
    </div>
  );
}

function Note({ message }: { message: Extract<ChatMessage, { role: "note" }> }) {
  return (
    <div data-cv-chat-note={message.tone} className="flex flex-col items-center self-center text-center">
      <p className={cx("flex items-start justify-center gap-1.5 text-label", message.tone === "error" ? "text-danger" : "text-ink-faint")}>
        <IconSlot icon={message.tone === "error" ? "alertCircle" : "infoCircle"} size={12} className="mt-0.5 shrink-0" />
        <span>
          <WithCode text={message.text} />
        </span>
      </p>
      {message.detail && <ErrorDetails detail={message.detail} />}
    </div>
  );
}

function UserMessage({ text, context, rewind, copyable = false }: { text: string; context?: string; rewind?: { busy: boolean; onRewind: () => void }; copyable?: boolean }) {
  const said = (
    <p data-cv-chat-user="" className="min-w-0 whitespace-pre-wrap break-words rounded-lg bg-selected px-3 py-2 text-body text-ink">
      {text}
    </p>
  );
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => toast.success("Message copied"),
      () => toast.error("Could not copy the message", "Conduit could not reach the clipboard."),
    );
  const bubble = (
    <div className="group flex max-w-[80%] items-start justify-end gap-1 self-end">
      {copyable && (
        <IconButton
          icon="copy"
          label="Copy message"
          size="sm"
          className="mt-1 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
          onClick={() => void copy()}
        />
      )}
      {rewind && (
        <IconButton
          icon="rewind"
          label="Rewind to here"
          size="sm"
          className="mt-1 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 disabled:opacity-0! group-hover:disabled:opacity-40!"
          onClick={rewind.onRewind}
          disabled={rewind.busy}
          disabledReason="Wait for the reply to finish"
        />
      )}
      {said}
    </div>
  );
  if (!context) return bubble;
  return (
    <div className="flex flex-col items-end gap-1">
      <span data-cv-chat-user-context="" title="Conduit told the agent this with your message." className="flex items-center gap-1 text-meta text-ink-faint">
        <IconSlot icon="infoCircle" size={12} />
        {context}
      </span>
      {bubble}
    </div>
  );
}

interface ListProps {
  messages: readonly ChatMessage[];
  running: boolean;
  actions?: ChatRewindActions;
  /** Session cards show after the calls that opened them; a hidden part lists its sessions at its marker instead. */
  cards: boolean;
  /** The tool call whose screenshot carries the one-time note about screenshots. */
  noticeTool: string | null;
  /** Undo on a memory note; absent where there is no chat to undo it in. */
  onUndoMemory?: (note: string) => void;
  /** Keep on the note of a team memory waiting for review. */
  onKeepMemory?: (note: string) => void;
  /** Create and Not now on the offer of a personal vault for memories; absent where there is no chat to answer in. */
  memoryOffer?: MemoryOfferActions;
}

/** The messages in order; a hidden part's marker draws its own messages read only. */
function MessageList({ messages, running, actions, cards, noticeTool, onUndoMemory, onKeepMemory, memoryOffer }: ListProps) {
  const last = messages[messages.length - 1];
  return (
    <>
      {messages.map((message) => {
        if (message.role === "user") {
          const { messageId } = message;
          const rewind = actions && messageId ? { busy: actions.busy, onRewind: () => actions.onRewind(messageId, message.text) } : undefined;
          return <UserMessage key={message.id} text={message.text} context={message.context} rewind={rewind} copyable />;
        }
        if (message.role === "note") return <Note key={message.id} message={message} />;
        if (message.role === "memories") return <MemoriesLine key={message.id} message={message} />;
        if (message.role === "memory") return <MemoryNote key={message.id} message={message} onUndo={onUndoMemory} onKeep={onKeepMemory} />;
        if (message.role === "memory_offer") return <MemoryOfferCard key={message.id} message={message} actions={memoryOffer} />;
        if (message.role === "part") {
          return (
            <ChatHiddenPart key={`${message.id}:${message.at}`} part={message} onSwitchBack={actions?.onSwitchBack} busy={actions?.busy ?? true}>
              <div className="flex flex-col gap-4">
                <MessageList messages={message.hidden} running={false} cards={false} noticeTool={null} onUndoMemory={onUndoMemory} onKeepMemory={onKeepMemory} memoryOffer={memoryOffer} />
              </div>
            </ChatHiddenPart>
          );
        }
        return <AgentMessage key={message.id} blocks={message.blocks} working={running && message === last} cards={cards} noticeTool={noticeTool} />;
      })}
    </>
  );
}

/**
 * The conversation, newest at the bottom; follows the reply as it streams. `pending` is the user's
 * message on its way to the chat, shown until the chat takes it.
 */
export default function ChatMessages({
  chatKey = "",
  transcript,
  pending,
  footer,
  actions,
  onUndoMemory,
  onKeepMemory,
  memoryOffer,
}: {
  /** Names the chat shown; a different one starts at the bottom again. */
  chatKey?: string;
  transcript: ChatTranscript;
  pending: string | null;
  footer?: ReactNode;
  actions?: ChatRewindActions;
  onUndoMemory?: (note: string) => void;
  onKeepMemory?: (note: string) => void;
  memoryOffer?: MemoryOfferActions;
}) {
  const end = useRef<HTMLDivElement>(null);
  useStickToBottom(end, [transcript, pending, footer], chatKey);
  const last = transcript.messages[transcript.messages.length - 1];
  const waitingForText = pending !== null || (transcript.running && last?.role !== "agent");
  const noticeTool = firstScreenshotTool(transcript.messages.flatMap((m) => (m.role === "agent" ? m.blocks : [])));

  return (
    <div data-cv-chat-transcript="" className="mx-auto flex w-full max-w-[760px] flex-col gap-4 px-6 py-5 allow-select">
      <MessageList messages={transcript.messages} running={transcript.running} actions={actions} cards noticeTool={noticeTool} onUndoMemory={onUndoMemory} onKeepMemory={onKeepMemory} memoryOffer={memoryOffer} />
      {pending !== null && <UserMessage text={pending} />}
      {waitingForText && (
        <p data-cv-chat-working="" className="flex items-center gap-2 text-label text-ink-muted">
          <Spinner size={12} />
          {PROVIDER_NAMES[transcript.provider]} is working
        </p>
      )}
      {footer}
      <div ref={end} />
    </div>
  );
}
