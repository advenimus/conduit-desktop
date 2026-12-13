import { useEffect, useState } from "react";
import { IconSlot } from "../ui";
import type { Question } from "../ai/ApprovalQuestionBody";

const CARD = (requestId: string) => `[data-cv-chat-question="${CSS.escape(requestId)}"]`;
/** A card counts as in view once at least half of it shows, so its buttons are not cut off. */
const IN_VIEW_RATIO = 0.5;

/** Scrolls to the oldest waiting question in the chat and puts the keyboard on its first answer. */
function jumpTo(question: Question): void {
  const card = document.querySelector<HTMLElement>(CARD(question.request_id));
  if (!card) return;
  card.scrollIntoView({ behavior: "smooth", block: "center" });
  card.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
}

/** Whether some waiting question's card is out of view. Without a way to tell, it counts as out of view. */
function useCardOutOfView(requestIds: readonly string[]): boolean {
  const [inView, setInView] = useState<ReadonlySet<string>>(new Set());
  const key = requestIds.join("|");
  const canObserve = typeof IntersectionObserver === "function";
  useEffect(() => {
    if (!canObserve) return;
    const observer = new IntersectionObserver(
      (entries) =>
        setInView((before) => {
          const next = new Set(before);
          for (const entry of entries) {
            const id = entry.target.getAttribute("data-cv-chat-question");
            if (id === null) continue;
            if (entry.intersectionRatio >= IN_VIEW_RATIO) next.add(id);
            else next.delete(id);
          }
          return next;
        }),
      { threshold: [0, IN_VIEW_RATIO, 1] },
    );
    for (const id of requestIds) {
      const card = document.querySelector(CARD(id));
      if (card) observer.observe(card);
    }
    return () => observer.disconnect();
    // The ids are read through `key`, so the observer is rebuilt only when the waiting questions change.
  }, [key, canObserve]);
  return !canObserve || requestIds.some((id) => !inView.has(id));
}

/** The bar above the message box while a waiting question's card is scrolled out of view. */
export default function ChatWaitingBar({ questions }: { questions: readonly Question[] }) {
  const outOfView = useCardOutOfView(questions.map((q) => q.request_id));
  if (questions.length === 0 || !outOfView) return null;
  const label = questions.length === 1 ? "Waiting for your OK" : `Waiting for your OK (${questions.length})`;
  return (
    <div className="flex shrink-0 justify-center px-4 pb-1">
      <button
        type="button"
        data-cv-chat-waiting-bar=""
        onClick={() => jumpTo(questions[0])}
        className="flex items-center gap-1.5 rounded-full border border-warning-border bg-warning-bg px-3 py-1 text-label font-medium text-warning hover:brightness-95"
      >
        <IconSlot icon="hand" size={12} />
        {label}
        <IconSlot icon="arrowUp" size={12} />
      </button>
    </div>
  );
}
