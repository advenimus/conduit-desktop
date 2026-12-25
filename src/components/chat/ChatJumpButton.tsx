import { useEffect, useState, type RefObject } from "react";
import { IconSlot } from "../ui";
import type { Question } from "../ai/ApprovalQuestionBody";
import { NEAR_BOTTOM_PX, type ChatScroll } from "../../hooks/useStickToBottom";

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

/**
 * Reports where each question is, true for in view, as the browser finds out. A question can move while
 * it waits (from its card onto its tool call row when the row arrives), so the element watched for each
 * question follows the one the chat shows now.
 */
function watchQuestions(chat: HTMLElement, ids: readonly string[], report: (id: string, inView: boolean) => void): () => void {
  const watched = new Map<string, Element>();
  const observer = new IntersectionObserver(
    (entries) => {
      // Behind another tab nothing shows, which says nothing about where the question is.
      if (chat.clientHeight === 0) return;
      for (const { target, intersectionRatio } of entries) {
        const id = target.getAttribute("data-cv-chat-question");
        if (id !== null && watched.get(id) === target) report(id, intersectionRatio >= IN_VIEW_RATIO);
      }
    },
    { root: chat, threshold: [0, IN_VIEW_RATIO, 1] },
  );
  const follow = () => {
    for (const id of ids) {
      const shown = chat.querySelector(QUESTION(id));
      const before = watched.get(id);
      if (shown === before) continue;
      if (before) observer.unobserve(before);
      if (shown) watched.set(id, shown);
      else watched.delete(id);
      if (shown) observer.observe(shown);
    }
  };
  follow();
  const moves = new MutationObserver(follow);
  moves.observe(chat, { childList: true, subtree: true });

  let onScreen = chat.clientHeight > 0;
  // The browser reports changes only, so a question that left the view behind another tab is watched anew.
  const box = new ResizeObserver(() => {
    const cameBack = !onScreen && chat.clientHeight > 0;
    onScreen = chat.clientHeight > 0;
    if (!cameBack) return;
    observer.disconnect();
    watched.forEach((shown) => observer.observe(shown));
  });
  box.observe(chat);
  return () => {
    box.disconnect();
    moves.disconnect();
    observer.disconnect();
  };
}

/**
 * Whether some waiting question is known to be out of view. The last answer for a question holds until
 * the browser reports on it again. In a browser that cannot tell, each one counts as out of view.
 */
function useQuestionOutOfView(root: RefObject<HTMLElement | null>, requestIds: readonly string[]): boolean {
  const [outOfView, setOutOfView] = useState<readonly string[]>([]);
  const key = requestIds.join("|");
  const canObserve = typeof IntersectionObserver === "function";
  useEffect(() => {
    const ids = key === "" ? [] : key.split("|");
    setOutOfView((before) => before.filter((id) => ids.includes(id)));
    if (!canObserve || !root.current || ids.length === 0) return;
    return watchQuestions(root.current, ids, (id, inView) =>
      setOutOfView((before) => {
        const others = before.filter((other) => other !== id);
        return inView ? others : [...others, id];
      }),
    );
  }, [key, canObserve, root]);
  return requestIds.length > 0 && (!canObserve || requestIds.some((id) => outOfView.includes(id)));
}

/**
 * Jump to latest, shown while the chat is scrolled up. A small amber dot on it says a question waits
 * out of view; then it brings the oldest waiting question into view and puts the keyboard on it.
 */
export default function ChatJumpButton({ scroller, scroll, questions, chatKey }: { scroller: RefObject<HTMLElement | null>; scroll: ChatScroll; questions: readonly Question[]; chatKey: string }) {
  const atBottom = useAtBottom(scroller, chatKey);
  const waitingOutOfView = useQuestionOutOfView(scroller, questions.map((q) => q.request_id));
  if (atBottom && !waitingOutOfView) return null;

  const jump = () => {
    const first = questions.length > 0 ? scroller.current?.querySelector<HTMLElement>(QUESTION(questions[0].request_id)) : null;
    if (waitingOutOfView && first) {
      scroll.hold();
      first.scrollIntoView({ behavior: "smooth", block: "center" });
      first.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
      return;
    }
    scroll.follow();
  };

  return (
    <button
      type="button"
      data-cv-chat-jump=""
      data-cv-chat-jump-waiting={waitingOutOfView ? "" : undefined}
      aria-label={waitingOutOfView ? "Jump to the question waiting for your OK" : "Jump to latest"}
      title={waitingOutOfView ? "A question is waiting for your OK" : "Jump to latest"}
      onClick={jump}
      className="absolute bottom-3 right-6 flex size-8 items-center justify-center rounded-lg border border-card-border bg-overlay text-ink-secondary shadow-overlay transition-[color] duration-100 hover:text-ink"
    >
      <IconSlot icon="arrowUp" size={16} className="rotate-180" />
      {waitingOutOfView && <span data-cv-chat-jump-dot="" aria-hidden="true" className="absolute -right-1 -top-1 size-2 rounded-full bg-warning ring-2 ring-editor" />}
    </button>
  );
}
