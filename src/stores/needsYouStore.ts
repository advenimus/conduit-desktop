import { useEffect } from "react";
import { create } from "zustand";
import { invoke, listenSync } from "../lib/electron";
import { QUESTION_ANSWERED_EVENT, QUESTION_ASKED_EVENT, type Question } from "../components/ai/ApprovalDialog";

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
  const offAsked = listenSync<Question>(QUESTION_ASKED_EVENT, ({ payload }) => add(payload));
  const offAnswered = listenSync<{ request_id: string }>(QUESTION_ANSWERED_EVENT, ({ payload }) => remove(payload.request_id));
  // A question asked before this window listened is listed by the queue.
  let stopped = false;
  invoke<Question[]>("approval_list_pending")
    .then((pending) => (!stopped && Array.isArray(pending) ? pending.forEach(add) : undefined))
    .catch((err) => console.warn("[needs-you] could not list waiting questions", err));
  return () => {
    stopped = true;
    offAsked();
    offAnswered();
  };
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
