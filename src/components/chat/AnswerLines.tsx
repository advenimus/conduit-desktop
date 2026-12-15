import { IconSlot } from "../ui";
import { answerWords } from "../../../electron/services/chats/answer-words";
import type { QuestionOutcome } from "../../lib/chatEvents";

export const TONE_ICONS = { allowed: "shieldCheck", denied: "ban", stopped: "clock" } as const;

/** Who answered a question and how, with the user's note (or why Conduit stopped waiting) under it. */
export default function AnswerLines({ answer }: { answer: QuestionOutcome }) {
  const { line, tone, note } = answerWords(answer);
  return (
    <>
      <span data-cv-chat-tool-answer={tone} className="flex min-w-0 items-center gap-1.5 text-meta text-ink-muted">
        <IconSlot icon={TONE_ICONS[tone]} className="shrink-0" />
        <span className="min-w-0 truncate">{line}</span>
      </span>
      {note && (
        <span data-cv-chat-tool-answer-note="" className="min-w-0 whitespace-pre-wrap wrap-anywhere text-meta text-ink-muted">
          {note}
        </span>
      )}
    </>
  );
}
