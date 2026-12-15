import { useEffect } from "react";
import { toast } from "../common/Toast";
import { listenSync } from "../../lib/electron";
import { askerLabel, noticeWanted, quickAnswers } from "../../lib/needsYou";
import { showChat } from "../../lib/showChat";
import { CHAT_SESSION_ID } from "../../lib/dashboardSessions";
import { getAllLeaves, useLayoutStore } from "../../stores/layoutStore";
import { useChatStore } from "../../stores/chatStore";
import { useTerminalChatStore } from "../../stores/terminalChatStore";
import { QUESTION_ANSWERED_EVENT, QUESTION_ASKED_EVENT, type Question } from "../ai/ApprovalDialog";
import { titleOf } from "../chat/ChatQuestionCard";
import { answerFromOutside } from "./NeedsYouView";
import { ALLOW_ONCE_LABEL, DENY_LABEL } from "../../lib/approvalModes";

/** The chat whose cards are on screen now: the Chat tab in front in some pane, showing a normal chat. */
function shownChatId(): string | null {
  const chatTabInFront = getAllLeaves(useLayoutStore.getState().root).some((pane) => pane.activeSessionId === CHAT_SESSION_ID);
  if (!chatTabInFront || useTerminalChatStore.getState().openId !== null) return null;
  return useChatStore.getState().chatId;
}

function failed(err: unknown): void {
  toast.error("Could not send your answer", err instanceof Error ? err.message : String(err));
}

function actionsFor(question: Question, chatId: string) {
  if (!quickAnswers(question)) return [{ label: "Open to answer", variant: "default" as const, onClick: () => showChat(chatId) }];
  return [
    { label: ALLOW_ONCE_LABEL, variant: "primary" as const, onClick: () => void answerFromOutside(question, { choice: "once" }).catch(failed) },
    { label: DENY_LABEL, variant: "default" as const, onClick: () => void answerFromOutside(question, { choice: "deny", note: null }).catch(failed) },
    { label: "Open chat", variant: "default" as const, onClick: () => showChat(chatId) },
  ];
}

/**
 * Tells the user in the window when a chat's agent starts waiting on them out of sight. The notice
 * stays until the question is answered, here or anywhere else.
 */
export default function NeedsYouNotices() {
  useEffect(() => {
    const shown = new Map<string, string>();
    const offAsked = listenSync<Question>(QUESTION_ASKED_EVENT, ({ payload: question }) => {
      const chat = question.chat;
      if (!chat || !noticeWanted(question, shownChatId()) || shown.has(question.request_id)) return;
      const id = toast.warning(`${askerLabel(question)} needs you`, {
        message: titleOf(question),
        persistent: true,
        actions: actionsFor(question, chat.id),
      });
      if (id) shown.set(question.request_id, id);
    });
    const offAnswered = listenSync<{ request_id: string }>(QUESTION_ANSWERED_EVENT, ({ payload }) => {
      const id = shown.get(payload.request_id);
      if (id === undefined) return;
      shown.delete(payload.request_id);
      toast.dismiss(id);
    });
    return () => {
      offAsked();
      offAnswered();
    };
  }, []);
  return null;
}
