import { useEffect } from "react";
import { create } from "zustand";
import type { Question } from "../components/ai/ApprovalDialog";
import { followQuestions } from "../components/ai/questionFeed";

interface NeedsYouState {
  /** Every question waiting in the approval queue, from chats and external agents, oldest first. */
  questions: Question[];
}

export const useNeedsYouStore = create<NeedsYouState>(() => ({ questions: [] }));

function add(question: Question): void {
  useNeedsYouStore.setState(({ questions }) =>
    questions.some((q) => q.request_id === question.request_id) ? { questions } : { questions: [...questions, question] },
  );
}

function remove(requestId: string): void {
  useNeedsYouStore.setState(({ questions }) => ({ questions: questions.filter((q) => q.request_id !== requestId) }));
}

let watchers = 0;
let stop: (() => void) | null = null;

function start(): () => void {
  return followQuestions(add, remove, "needs-you");
}

/** Keeps the store following the approval queue while any screen that shows it is mounted. */
export function useNeedsYouFeed(): void {
  useEffect(() => {
    if (watchers++ === 0) stop = start();
    return () => {
      if (--watchers > 0) return;
      stop?.();
      stop = null;
      useNeedsYouStore.setState({ questions: [] });
    };
  }, []);
}
