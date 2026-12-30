import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { FloatingBox, IconButton, cx, prefersReducedMotion } from "@conduit/design-system";
import { ArrowUpIcon, type IconProps } from "@conduit/design-system/icons";
import type { Question } from "../ai/ApprovalQuestionBody";
import { NEAR_BOTTOM_PX, type ChatScroll } from "../../hooks/useStickToBottom";

const QUESTION = (requestId: string) => `[data-cv-chat-question="${CSS.escape(requestId)}"]`;
/** A question counts as in view once at least half of it shows, so its answers are not cut off. */
const IN_VIEW_RATIO = 0.5;
const TITLES = "[data-cv-chat-question-title]";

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

/** Whether the button's box lies on the words of a waiting question's title, which name the machine it is about. */
function liesOnTitle(chat: HTMLElement, box: HTMLElement): boolean {
  const over = box.getBoundingClientRect();
  return [...chat.querySelectorAll(TITLES)].some((title) =>
    [...title.getClientRects()].some((line) => line.left < over.right && line.right > over.left && line.top < over.bottom && line.bottom > over.top),
  );
}

/**
 * In the middle over the message box: at the column's right edge stand outcomes, Copy and the buttons of notes.
 * It steps aside while the title of a question passes under it.
 */
function JumpBox({ scroller, children }: { scroller: RefObject<HTMLElement | null>; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [aside, setAside] = useState(false);
  useLayoutEffect(() => {
    const chat = scroller.current;
    if (!chat) return;
    const check = () => setAside(box.current !== null && liesOnTitle(chat, box.current));
    check();
    chat.addEventListener("scroll", check, { passive: true });
    const resized = typeof ResizeObserver === "function" ? new ResizeObserver(check) : null;
    resized?.observe(chat);
    if (chat.firstElementChild) resized?.observe(chat.firstElementChild);
    return () => {
      chat.removeEventListener("scroll", check);
      resized?.disconnect();
    };
  }, [scroller]);
  return (
    <FloatingBox ref={box} className={cx("absolute right-(--scrollbar-width) bottom-3 left-0 mx-auto w-fit @min-[600px]/chat:right-0", aside && "invisible")}>
      {children}
    </FloatingBox>
  );
}

/** No icon set names one of its own. */
function ArrowDown({ className, ...rest }: IconProps) {
  return <ArrowUpIcon {...rest} className={cx("rotate-180", className)} />;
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
      first.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "center" });
      first.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
      return;
    }
    scroll.follow();
  };

  return (
    <JumpBox scroller={scroller}>
      <IconButton
        icon={ArrowDown}
        data-cv-chat-jump=""
        data-cv-chat-jump-waiting={waitingOutOfView ? "" : undefined}
        label={waitingOutOfView ? "Jump to the question waiting for your OK" : "Jump to latest"}
        title={waitingOutOfView ? "A question is waiting for your OK" : "Jump to latest"}
        onClick={jump}
      />
      {waitingOutOfView && <span data-cv-chat-jump-dot="" aria-hidden="true" className="pointer-events-none absolute -top-0.75 -right-0.75 size-2.5 rounded-full border-2 border-sheet bg-warning" />}
    </JumpBox>
  );
}
