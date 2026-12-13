import { useEffect, useState } from "react";
import { invoke, listenSync } from "../../lib/electron";
import { QUESTION_ANSWERED_EVENT, QUESTION_ASKED_EVENT, type Question } from "../ai/ApprovalDialog";

/** The questions one chat's agent is waiting on, oldest first; empty with no chat. */
export function useChatQuestions(chatId: string | null): Question[] {
  const [questions, setQuestions] = useState<Question[]>([]);

  useEffect(() => {
    setQuestions([]);
    if (chatId === null) return;
    const add = (q: Question) => {
      if (q.chat?.id !== chatId) return;
      setQuestions((qs) => (qs.some((r) => r.request_id === q.request_id) ? qs : [...qs, q]));
    };
    const offAsked = listenSync<Question>(QUESTION_ASKED_EVENT, ({ payload }) => add(payload));
    const offAnswered = listenSync<{ request_id: string }>(QUESTION_ANSWERED_EVENT, ({ payload }) =>
      setQuestions((qs) => qs.filter((q) => q.request_id !== payload.request_id)),
    );
    let stopped = false;
    invoke<Question[]>("approval_list_pending")
      .then((pending) => (!stopped && Array.isArray(pending) ? pending.forEach(add) : undefined))
      .catch((err) => console.warn("[chat] could not list waiting questions", err));
    return () => {
      stopped = true;
      offAsked();
      offAnswered();
    };
  }, [chatId]);

  return questions;
}
