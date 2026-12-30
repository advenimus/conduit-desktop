import { memo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Button, InlineNote, cx } from "@conduit/design-system";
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
import { useArrivedMessages } from "./useArrivedMessages";
import ToolRow from "./ToolRow";
import ChatReceipt from "./ChatReceipt";
import type { Question } from "../ai/ApprovalQuestionBody";
import { useNewestPart } from "../../hooks/useNewestPart";
import type { ChatPlace } from "../../hooks/useStickToBottom";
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

// Two margins that meet become one, the larger. Rules about neighbors ("+") would restyle the whole chat each time older
// rows come in at its top.

// Little room inside a turn, more between turns, most before a new question. Notes that follow each other stand together.
const TURNS = cx(
  "[&>:not(:first-child)]:mt-2",
  "[&>[data-chat-turn=agent]:not(:first-child)]:mt-5 [&>[data-chat-turn=user]:not(:first-child)]:mt-8 [&>[data-chat-turn]:not(:last-child)]:mb-5",
  "[&>[data-cv-chat-question]:not(:last-child)]:mb-5",
);
// A tool call stands close to the sentence that announced it, calls in a row are one block, and the next sentence starts
// anew. A session's card belongs to the call that opened it, so it stands closer to that row than to the next one.
const REPLY = cx(
  "[&>:not(:first-child)]:mt-3 [&>:not(:last-child)]:mb-1.5",
  "[&>details]:flow-root [&>details:not(:first-child)]:mt-0 [&>details:not(:last-child)]:mb-0",
  "[&>[data-chat-pictures]:not(:first-child)]:mt-0.5",
  "[&>[data-cv-session-card]:not(:first-child)]:mt-1.5 [&>[data-cv-session-card]:not(:last-child)]:mb-4",
  "[&>.cv-prose]:flow-root [&>.cv-prose:not(:first-child)]:mt-4",
);

/** One block of a reply. Memoized: an unchanged block stays the same object, so a streamed part draws only the block it changes. */
const ReplyBlock = memo(function ReplyBlock({ block, live, arrives, cards, withNotice, question }: { block: AgentBlock; live: boolean; arrives: boolean; cards: boolean; withNotice: boolean; question?: Question }) {
  if (block.kind === "text") return <TextBlock content={block.text} arrives={arrives} />;
  if (block.kind === "thinking") return <ThinkingRow block={block} live={live} />;
  return (
    <>
      <ToolRow block={block} question={question} />
      <ChatScreenshots block={block} withNotice={withNotice} />
      {cards && <OpenedSessionCard block={block} />}
    </>
  );
});

/** A question about this call was answered, so what the agent says next rises into place. */
const wasAnswered = (block: AgentBlock | undefined) => block?.kind === "tool" && Boolean(block.answer);

/** Text without words, and thinking the provider shared no words of, leave nothing in a finished reply. */
const isDrawn = (block: AgentBlock) => block.kind === "tool" || Boolean(block.text?.trim());

// The message rows are memoized: a streamed part changes only the last message, and the rows before it keep their props.
/** One reply; its first `skip` blocks are not drawn, and "Copy reply" copies them too. */
const AgentMessage = memo(function AgentMessage({ blocks, skip, working, cards, noticeTool, waiting }: { blocks: AgentBlock[]; skip: number; working: boolean; cards: boolean; noticeTool: string | null; waiting: RowQuestions }) {
  const reply = working ? "" : blocks.flatMap((b) => (b.kind === "text" && b.text.trim() !== "" ? [b.text] : [])).join("\n\n");
  const items: MessageMenuItem[] =
    reply === "" ? [] : [{ id: "copy-reply", label: "Copy reply", icon: "copy", onSelect: () => void copyToClipboard(reply, "Reply copied", "Could not copy the reply") }];
  // What the reply already held when it was drawn did not just come in.
  const [drawnWith] = useState(blocks.length);
  // Only a finished reply has the menu.
  const startsWithRow = items.length > 0 && blocks.slice(skip).find(isDrawn)?.kind !== "text";
  return (
    <MessageMenu label="Reply actions" items={items} turn="agent" startsWithRow={startsWithRow} className="flex flex-col">
      <div data-cv-chat-agent="" className={cx(REPLY, "text-body text-ink")}>
        {blocks.slice(skip).map((block, drawn) => {
          const i = skip + drawn;
          const id = block.kind === "tool" ? block.id : null;
          const written = working && i === blocks.length - 1;
          return (
            <ReplyBlock
              key={i}
              block={block}
              live={written && block.kind === "thinking"}
              arrives={written && i >= drawnWith && block.kind === "text" && wasAnswered(blocks[i - 1])}
              cards={cards}
              withNotice={id !== null && id === noticeTool}
              question={id === null ? undefined : waiting.get(id)}
            />
          );
        })}
      </div>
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
        <div className="pl-6">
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
    <p data-cv-chat-user="" className="min-w-0 whitespace-pre-wrap wrap-anywhere rounded-lg bg-well px-3 py-2 text-body text-ink">
      {text}
    </p>
  );
  const contextLine = context ? (
    <span data-cv-chat-user-context="" title="Conduit told the agent this with your message." className="text-right text-meta text-ink-muted">
      {context}
    </span>
  ) : null;
  const layout = "ml-auto flex w-fit max-w-4/5 flex-col items-end gap-1";
  if (!menu) {
    return (
      <div data-chat-turn="user" className={layout}>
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
    <MessageMenu label="Message actions" items={items} turn="user" className={layout}>
      {contextLine}
      {said}
    </MessageMenu>
  );
});

interface ListProps {
  messages: readonly ChatMessage[];
  /** The blocks of the first message that are not drawn. */
  skip?: number;
  /** Messages that came in while the chat was on screen; none in a hidden part. */
  arrived?: ReadonlySet<ChatMessage>;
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
function MessageList({ messages, skip = 0, arrived, running, actions, cards, noticeTool, onUndoMemory, onKeepMemory, memoryOffer, waiting = NO_QUESTIONS, onContinue, continuing }: ListProps) {
  const last = messages[messages.length - 1];
  return (
    <>
      {messages.map((message) => {
        if (message.role === "user") return <UserMessage key={message.id} text={message.text} context={message.context} messageId={message.messageId} actions={actions} menu />;
        if (message.role === "note") {
          const closing = message === last && endsOnError(messages);
          return <Note key={message.id} message={message} onContinue={closing ? onContinue : undefined} continuing={closing && continuing === true} />;
        }
        if (message.role === "receipt") return <ChatReceipt key={message.id} message={message} arrives={arrived?.has(message)} />;
        if (message.role === "memories") return <MemoriesLine key={message.id} message={message} />;
        if (message.role === "memory") return <MemoryNote key={message.id} message={message} onUndo={onUndoMemory} onKeep={onKeepMemory} />;
        if (message.role === "memory_offer") return <MemoryOfferCard key={message.id} message={message} actions={memoryOffer} />;
        if (message.role === "part") {
          return (
            <ChatHiddenPart key={`${message.id}:${message.at}`} part={message} onSwitchBack={actions?.ended ? undefined : actions?.onSwitchBack} busy={actions?.busy ?? true}>
              <div className={TURNS}>
                <MessageList messages={message.hidden} running={false} cards={false} noticeTool={null} onUndoMemory={onUndoMemory} onKeepMemory={onKeepMemory} memoryOffer={memoryOffer} />
              </div>
            </ChatHiddenPart>
          );
        }
        return <AgentMessage key={message.id} blocks={message.blocks} skip={message === messages[0] ? skip : 0} working={running && message === last} cards={cards} noticeTool={noticeTool} waiting={waiting} />;
      })}
    </>
  );
}

/** The conversation, newest at the bottom. `pending` is the user's message on its way to the chat, shown until the chat takes it. */
export default function ChatMessages({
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
  scroller,
  scroll,
}: {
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
  /** The box the chat scrolls in, and what decides its place: near its top the chat draws older messages. */
  scroller?: RefObject<HTMLElement | null>;
  scroll?: ChatPlace;
}) {
  const box = useRef<HTMLDivElement>(null);
  const { messages, skip, hasEarlier, showEarlier } = useNewestPart({ messages: transcript.messages, waiting, transcript: box, scroller, place: scroll });
  const arrived = useArrivedMessages(transcript.messages);
  const noticeTool = firstScreenshotTool(messages.flatMap((m, i) => (m.role === "agent" ? m.blocks.slice(i === 0 ? skip : 0) : [])));
  const canRewind = actions !== undefined && !actions.ended && transcript.messages.some((m) => m.role === "user" && m.messageId);
  // A chat rewound or switched back (here or on a paired phone) shows its marker; the tip would only repeat it.
  const rewound = transcript.messages.some((m) => m.role === "part");

  return (
    <div ref={box} data-cv-chat-transcript="" className={cx(TURNS, "mx-auto box-content min-w-0 max-w-content p-6 outline-none wrap-anywhere allow-select")}>
      {hasEarlier && (
        // Older messages come below this button, so the browser must not keep the place by it.
        <div data-cv-chat-earlier="" className="flex justify-center [overflow-anchor:none]">
          <Button size="sm" variant="ghost" icon="arrowUp" onClick={showEarlier}>
            Show earlier messages
          </Button>
        </div>
      )}
      <MessageList messages={messages} skip={skip} arrived={arrived} running={transcript.running} actions={actions} cards noticeTool={noticeTool} onUndoMemory={onUndoMemory} onKeepMemory={onKeepMemory} memoryOffer={memoryOffer} waiting={waiting} onContinue={onContinue} continuing={continuing} />
      {pending !== null && <UserMessage text={pending} />}
      {footer}
      {canRewind && !rewound && <RewindTip />}
    </div>
  );
}
