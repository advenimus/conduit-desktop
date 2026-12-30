import { InlineNote, cx } from "@conduit/design-system";
import { receiptWords } from "../../../electron/services/chats/answer-words";
import type { ChatMessage } from "../../lib/chatEvents";
import { TONE_ICONS } from "./AnswerLines";
import { useArrival } from "./useArrival";

/**
 * Where a question with no tool row was answered: one quiet line, with the user's note under it. `arrives` lets it rise
 * into place as it is first drawn.
 */
export default function ChatReceipt({ message, arrives = false }: { message: Extract<ChatMessage, { role: "receipt" }>; arrives?: boolean }) {
  const arrival = useArrival(arrives);
  const { head, who } = receiptWords(message.title, message.answer);
  return (
    <div data-cv-chat-receipt={who.tone} className={cx("flex flex-col", arrival.className)} onAnimationEnd={arrival.onAnimationEnd}>
      <InlineNote icon={TONE_ICONS[who.tone]} action={<span className="text-meta text-ink-muted">{who.line}</span>}>
        <span className="block truncate text-ink-secondary">{head}</span>
      </InlineNote>
      {who.note && <p className="pl-6 text-meta text-ink-muted">{who.note}</p>}
    </div>
  );
}
