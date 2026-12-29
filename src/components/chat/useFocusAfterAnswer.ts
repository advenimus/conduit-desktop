import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import type { Question } from "../ai/ApprovalQuestionBody";

const QUESTION = "data-cv-chat-question";

/**
 * An answered question leaves the chat and would take the keyboard with it. The next waiting question gets
 * it, else the message box. The question itself and not its first answer: a held Enter would answer that too.
 */
export function useFocusAfterAnswer(chat: RefObject<HTMLElement | null>, questions: readonly Question[]): void {
  /** The question that had the focus last. An answer that is being sent is disabled, so the page says nothing has it. */
  const focused = useRef<string | null>(null);

  useEffect(() => {
    const follow = ({ target }: FocusEvent) => {
      focused.current = target instanceof Element ? (target.closest(`[${QUESTION}]`)?.getAttribute(QUESTION) ?? null) : null;
    };
    document.addEventListener("focusin", follow);
    return () => document.removeEventListener("focusin", follow);
  }, []);

  useLayoutEffect(() => {
    if (focused.current === null || questions.some((q) => q.request_id === focused.current)) return;
    focused.current = null;
    if (document.activeElement !== null && document.activeElement !== document.body) return;
    const next = questions.length > 0 ? chat.current?.querySelector<HTMLElement>(`[${QUESTION}="${CSS.escape(questions[0].request_id)}"]`) : null;
    (next ?? chat.current?.querySelector<HTMLElement>('textarea[aria-label="Message"]'))?.focus({ preventScroll: true });
  }, [chat, questions]);
}
