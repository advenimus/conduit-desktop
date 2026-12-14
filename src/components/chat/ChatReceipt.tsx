import { IconSlot, cx } from "../ui";
import { receiptWords } from "../../../electron/services/chats/answer-words";
import type { ChatMessage } from "../../lib/chatEvents";
import { TONE_COLORS, TONE_ICONS } from "./AnswerLines";


/** Where a question with no tool row was answered: one line, with the user's note under it. */
export default function ChatReceipt({ message }: { message: Extract<ChatMessage, { role: "receipt" }> }) {
  const { head, who } = receiptWords(message.title, message.answer);
  return (
    <div data-cv-chat-receipt={who.tone} className="flex flex-col gap-0.5 text-label">
      <p className="flex min-w-0 items-center gap-1.5">
        <IconSlot icon={TONE_ICONS[who.tone]} size={12} className={cx("shrink-0", TONE_COLORS[who.tone])} />
        <span className="min-w-0 truncate text-ink-secondary">{head}</span>
        <span className="shrink-0 text-meta text-ink-faint">{who.line}</span>
      </p>
      {who.note && <p className="pl-[18px] text-meta text-ink-faint">{who.note}</p>}
    </div>
  );
}
