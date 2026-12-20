import { Fragment, memo, useRef, type ReactNode } from "react";
import { Button, InlineNote, cx } from "../ui";
import TextBlock from "../ai/blocks/TextBlock";
import { OpenedSessionCard } from "./SessionCard";
import ChatHiddenPart from "./ChatHiddenPart";
import ErrorDetails from "./ErrorDetails";
import ThinkingRow from "./ThinkingRow";
import WithCode from "./WithCode";
import ChatScreenshots, { firstScreenshotTool } from "./ChatScreenshots";
import { MemoriesLine, MemoryNote, MemoryOfferCard, type MemoryOfferActions } from "./ChatMemoryNotes";
import MessageMenu, { type MessageMenuItem } from "./MessageMenu";
import RewindTip from "./RewindTip";
import { copyToClipboard } from "./copyToClipboard";
import { useStickToBottom } from "../../hooks/useStickToBottom";
import ToolRow from "./ToolRow";
import ChatReceipt from "./ChatReceipt";
import type { Question } from "../ai/ApprovalQuestionBody";
import type { AgentBlock, ChatMessage, ChatTranscript } from "../../lib/chatEvents";

const REWIND_WAIT = "Wait for the reply to finish";
const REWIND_ENDED = "This chat no longer runs here, so it can't go back.";

/** What the user can do with the chat's messages; absent where there is no chat to rewind (a hidden part, a new chat). */
export interface ChatRewindActions {
  /** A reply is in flight or a message is on its way, so the chat cannot go back yet. */
  busy: boolean;
  /** The chat no longer runs here: Rewind shows off with the reason, and there is no switching versions. */
  ended?: boolean;
  onRewind: (messageId: string, text: string) => void;
  onSwitchBack: (part: string) => void;
}

/** Waiting questions by the id of the tool call row each opens on. */
export type RowQuestions = ReadonlyMap<string, Question>;

const NO_QUESTIONS: RowQuestions = new Map();

// Every row keeps a 28px gutter at the column's right edge, so text, statuses and actions share one right edge
// and a reply's "..." sits in the gutter. Rows in a hidden part reach into the part's own gutter and keep theirs.
const ROW_GUTTER = "*:pr-7";
const NESTED_ROW_GUTTER = "*:-mr-7 *:pr-7";

// The message rows are memoized: a streamed part changes only the last message, and the rows before it keep their props.
const AgentMessage = memo(function AgentMessage({ blocks, working, cards, noticeTool, waiting }: { blocks: AgentBlock[]; working: boolean; cards: boolean; noticeTool: string | null; waiting: RowQuestions }) {
  const body = (
    <div data-cv-chat-agent="" className="flex flex-col gap-2 text-body text-ink">
      {blocks.map((block, i) => {
        if (block.kind === "text") return <TextBlock key={i} content={block.text} />;
        if (block.kind === "tool") {
          return (
            <Fragment key={i}>
              <ToolRow block={block} question={waiting.get(block.id)} />
              <ChatScreenshots block={block} withNotice={block.id === noticeTool} />
              {cards && <OpenedSessionCard block={block} />}
            </Fragment>
          );
        }
        return <ThinkingRow key={i} block={block} live={working && i === blocks.length - 1} />;
      })}
    </div>
  );
  const reply = blocks.flatMap((b) => (b.kind === "text" && b.text.trim() !== "" ? [b.text] : [])).join("\n\n");
  if (working || reply === "") return body;
  const items: MessageMenuItem[] = [
    { id: "copy-reply", label: "Copy reply", icon: "copy", onSelect: () => void copyToClipboard(reply, "Reply copied", "Could not copy the reply") },
  ];
  return (
    <MessageMenu label="Reply actions" items={items} align="start" className="flex flex-col gap-0.5">
      {body}
    </MessageMenu>
  );
});

/** The chat ended on an error, so Continue belongs on that error's line rather than over the message box. */
export function endsOnError(messages: readonly ChatMessage[]): boolean {
  const last = messages[messages.length - 1];
  return last?.role === "note" && last.tone === "error";
}

function ContinueButton({ onContinue, continuing }: { onContinue: () => void; continuing: boolean }) {
  return (
    <span data-cv-chat-continue="" className="flex">
      <Button size="sm" icon="playerPlay" onClick={onContinue} loading={continuing}>
        Continue
      </Button>
    </span>
  );
}

const Note = memo(function Note({ message, onContinue, continuing = false }: { message: Extract<ChatMessage, { role: "note" }>; onContinue?: () => void; continuing?: boolean }) {
  const error = message.tone === "error";
  return (
    <div data-cv-chat-note={message.tone} className="flex flex-col">
      <InlineNote
        icon={error ? "alertCircle" : "infoCircle"}
        tone={error ? "danger" : "neutral"}
        emphasis={error ? "strong" : "muted"}
        action={onContinue && <ContinueButton onContinue={onContinue} continuing={continuing} />}
      >
        <WithCode text={message.text} />
      </InlineNote>
      {message.detail && (
        <div className="pl-5">
          <ErrorDetails detail={message.detail} />
        </div>
      )}
    </div>
  );
});

function rewindItem(actions: ChatRewindActions, messageId: string, text: string): MessageMenuItem {
  const disabledReason = actions.ended ? REWIND_ENDED : actions.busy ? REWIND_WAIT : undefined;
  return { id: "rewind", label: "Rewind to here", icon: "rewind", onSelect: () => actions.onRewind(messageId, text), disabledReason };
}

/** `menu` is absent for a message still on its way to the chat; Rewind needs the chat's `actions` and the message's id. */
const UserMessage = memo(function UserMessage({ text, context, messageId, actions, menu = false }: { text: string; context?: string; messageId?: string; actions?: ChatRewindActions; menu?: boolean }) {
  const said = (
    <p data-cv-chat-user="" className="min-w-0 whitespace-pre-wrap wrap-anywhere rounded-lg bg-hover px-3 py-2 text-body text-ink">
      {text}
    </p>
  );
  const contextLine = context ? (
    <span data-cv-chat-user-context="" title="Conduit told the agent this with your message." className="text-meta text-ink-muted">
      {context}
    </span>
  ) : null;
  const layout = "flex max-w-[80%] flex-col items-end gap-1 self-end";
  if (!menu) {
    return (
      <div className={layout}>
        {contextLine}
        {said}
      </div>
    );
  }
  const items: MessageMenuItem[] = [
    { id: "copy", label: "Copy", icon: "copy", onSelect: () => void copyToClipboard(text, "Message copied", "Could not copy the message") },
    ...(actions && messageId ? [rewindItem(actions, messageId, text)] : []),
  ];
  return (
    <MessageMenu label="Message actions" items={items} align="end" className={layout}>
      {contextLine}
      {said}
    </MessageMenu>
  );
});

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
  /** Waiting questions that open on their tool call rows; none in a hidden part. */
  waiting?: RowQuestions;
  /** Continue an ended chat, shown on its closing error line. */
  onContinue?: () => void;
  /** The chat is being continued, so Continue waits. */
  continuing?: boolean;
}

/** The messages in order; a hidden part's marker draws its own messages read only. */
function MessageList({ messages, running, actions, cards, noticeTool, onUndoMemory, onKeepMemory, memoryOffer, waiting = NO_QUESTIONS, onContinue, continuing }: ListProps) {
  const last = messages[messages.length - 1];
  return (
    <>
      {messages.map((message) => {
        if (message.role === "user") return <UserMessage key={message.id} text={message.text} context={message.context} messageId={message.messageId} actions={actions} menu />;
        if (message.role === "note") {
          const closing = message === last && endsOnError(messages);
          return <Note key={message.id} message={message} onContinue={closing ? onContinue : undefined} continuing={closing && continuing === true} />;
        }
        if (message.role === "receipt") return <ChatReceipt key={message.id} message={message} />;
        if (message.role === "memories") return <MemoriesLine key={message.id} message={message} />;
        if (message.role === "memory") return <MemoryNote key={message.id} message={message} onUndo={onUndoMemory} onKeep={onKeepMemory} />;
        if (message.role === "memory_offer") return <MemoryOfferCard key={message.id} message={message} actions={memoryOffer} />;
        if (message.role === "part") {
          return (
            <ChatHiddenPart key={`${message.id}:${message.at}`} part={message} onSwitchBack={actions?.ended ? undefined : actions?.onSwitchBack} busy={actions?.busy ?? true}>
              <div className={cx("flex flex-col gap-4", NESTED_ROW_GUTTER)}>
                <MessageList messages={message.hidden} running={false} cards={false} noticeTool={null} onUndoMemory={onUndoMemory} onKeepMemory={onKeepMemory} memoryOffer={memoryOffer} />
              </div>
            </ChatHiddenPart>
          );
        }
        return <AgentMessage key={message.id} blocks={message.blocks} working={running && message === last} cards={cards} noticeTool={noticeTool} waiting={waiting} />;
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
  waiting,
  onContinue,
  continuing,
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
  waiting?: RowQuestions;
  /** Continue an ended chat whose last line is an error. */
  onContinue?: () => void;
  /** The chat is being continued, so Continue waits. */
  continuing?: boolean;
}) {
  const end = useRef<HTMLDivElement>(null);
  useStickToBottom(end, [transcript, pending, footer, waiting], chatKey);
  const noticeTool = firstScreenshotTool(transcript.messages.flatMap((m) => (m.role === "agent" ? m.blocks : [])));
  const canRewind = actions !== undefined && !actions.ended && transcript.messages.some((m) => m.role === "user" && m.messageId);
  // A chat rewound or switched back (here or on a paired phone) shows its marker; the tip would only repeat it.
  const rewound = transcript.messages.some((m) => m.role === "part");

  return (
    <div data-cv-chat-transcript="" className={cx("mx-auto box-content flex min-w-0 max-w-content flex-col gap-4 px-6 py-6 wrap-anywhere allow-select", ROW_GUTTER)}>
      <MessageList messages={transcript.messages} running={transcript.running} actions={actions} cards noticeTool={noticeTool} onUndoMemory={onUndoMemory} onKeepMemory={onKeepMemory} memoryOffer={memoryOffer} waiting={waiting} onContinue={onContinue} continuing={continuing} />
      {pending !== null && <UserMessage text={pending} />}
      {footer}
      {canRewind && !rewound && <RewindTip />}
      <div ref={end} />
    </div>
  );
}
