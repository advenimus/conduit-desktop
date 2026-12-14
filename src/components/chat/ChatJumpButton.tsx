import { useEffect, useState, type RefObject } from "react";
import { IconSlot } from "../ui";
import type { Question } from "../ai/ApprovalQuestionBody";
import { NEAR_BOTTOM_PX } from "../../hooks/useStickToBottom";

const QUESTION = (requestId: string) => `[data-cv-chat-question="${CSS.escape(requestId)}"]`;
/** A question counts as in view once at least half of it shows, so its answers are not cut off. */
const IN_VIEW_RATIO = 0.5;

function useAtBottom(scroller: RefObject<HTMLElement | null>, key: string): boolean {
  const [atBottom, setAtBottom] = useState(true);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const check = () => setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_BOTTOM_PX);
    check();
    el.addEventListener("scroll", check, { passive: true });
    const resized = typeof ResizeObserver === "function" ? new ResizeObserver(check) : null;
    resized?.observe(el);
    if (el.firstElementChild) resized?.observe(el.firstElementChild);
    return () => {
      el.removeEventListener("scroll", check);
      resized?.disconnect();
    };
  }, [scroller, key]);
  return atBottom;
}

/** Whether some waiting question is out of view. Without a way to tell, it counts as out of view. */
function useQuestionOutOfView(root: RefObject<HTMLElement | null>, requestIds: readonly string[]): boolean {
  const [inView, setInView] = useState<ReadonlySet<string>>(new Set());
  const key = requestIds.join("|");
  const canObserve = typeof IntersectionObserver === "function";
  useEffect(() => {
    if (!canObserve || !root.current) return;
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
      { root: root.current, threshold: [0, IN_VIEW_RATIO, 1] },
    );
    for (const id of requestIds) {
      const shown = root.current.querySelector(QUESTION(id));
      if (shown) observer.observe(shown);
    }
    return () => observer.disconnect();
    // The ids are read through `key`, so the observer is rebuilt only when the waiting questions change.
  }, [key, canObserve, root]);
  return requestIds.length > 0 && (!canObserve || requestIds.some((id) => !inView.has(id)));
}

/**
 * Jump to latest, shown while the chat is scrolled up. A small amber dot on it says a question waits
 * out of view; then it brings the oldest waiting question into view and puts the keyboard on it.
 */
export default function ChatJumpButton({ scroller, questions, chatKey }: { scroller: RefObject<HTMLElement | null>; questions: readonly Question[]; chatKey: string }) {
  const atBottom = useAtBottom(scroller, chatKey);
  const waitingOutOfView = useQuestionOutOfView(scroller, questions.map((q) => q.request_id));
  if (atBottom && !waitingOutOfView) return null;

  const jump = () => {
    const el = scroller.current;
    if (!el) return;
    const first = questions.length > 0 ? el.querySelector<HTMLElement>(QUESTION(questions[0].request_id)) : null;
    if (waitingOutOfView && first) {
      first.scrollIntoView({ behavior: "smooth", block: "center" });
      first.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
      return;
    }
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  return (
    <button
      type="button"
      data-cv-chat-jump=""
      data-cv-chat-jump-waiting={waitingOutOfView ? "" : undefined}
      aria-label={waitingOutOfView ? "Jump to the question waiting for your OK" : "Jump to latest"}
      title={waitingOutOfView ? "A question is waiting for your OK" : "Jump to latest"}
      onClick={jump}
      className="absolute bottom-3 right-6 flex h-8 w-8 items-center justify-center rounded-full border border-card-border bg-raised text-ink-secondary shadow-sm hover:text-ink"
    >
      <IconSlot icon="arrowUp" size={16} className="rotate-180" />
      {waitingOutOfView && <span data-cv-chat-jump-dot="" aria-hidden="true" className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-warning ring-2 ring-editor" />}
    </button>
  );
}
