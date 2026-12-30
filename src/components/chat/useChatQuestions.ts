import { useEffect, useMemo, useState } from "react";
import type { Question } from "../ai/ApprovalDialog";
import { followQuestions } from "../ai/questionFeed";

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
    return followQuestions(add, (requestId) => setQuestions((qs) => qs.filter((q) => q.request_id !== requestId)), "chat");
  }, [chatId]);

  // Until the effect above has run for another chat, the list still holds the last one's.
  return useMemo(() => (questions.every((q) => q.chat?.id === chatId) ? questions : questions.filter((q) => q.chat?.id === chatId)), [questions, chatId]);
}
