import { InlineNote } from "../ui";
import { receiptWords } from "../../../electron/services/chats/answer-words";
import type { ChatMessage } from "../../lib/chatEvents";
import { TONE_ICONS } from "./AnswerLines";

/** Where a question with no tool row was answered: one quiet line, with the user's note under it. */
export default function ChatReceipt({ message }: { message: Extract<ChatMessage, { role: "receipt" }> }) {
  const { head, who } = receiptWords(message.title, message.answer);
  return (
    <div data-cv-chat-receipt={who.tone} className="flex flex-col">
      <InlineNote icon={TONE_ICONS[who.tone]} action={<span className="text-meta text-ink-muted">{who.line}</span>}>
        <span className="block truncate text-ink-secondary">{head}</span>
      </InlineNote>
      {who.note && <p className="pl-6 text-meta text-ink-muted">{who.note}</p>}
    </div>
  );
}
