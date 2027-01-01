import { QuestionActions } from "../common/QuestionActions";
import { useState } from "react";
import { ApprovalCard, Tag, Button, CountBadge, EmptyState, ScrollArea, Tabs } from "@conduit/design-system";
import { invoke } from "../../lib/electron";
import { errorText } from "../../lib/errorText";
import { askerLabel, quickAnswers } from "../../lib/needsYou";
import { ALLOW_ONCE_LABEL, DENY_LABEL } from "../../lib/approvalModes";
import { showChat } from "../../lib/showChat";
import { QuestionTitle, titleOf } from "../chat/ApprovalCard";
import { asksAlways, questionIcon, type Question } from "../ai/ApprovalQuestionBody";
import { isNewServer } from "../../../electron/services/chats/question-words";
import { useChatTitles, type ChatListView } from "../../stores/chatListStore";

type QuickAnswer = { choice: "once" } | { choice: "deny"; note: null };

/** Sends Once or Deny from outside the chat; the first answer anywhere wins. */
export async function answerFromOutside(question: Question, answer: QuickAnswer): Promise<void> {
  await invoke("approval_respond", { request_id: question.request_id, ...answer });
}

/** The answers a question can take from here, and what went wrong with the last one. */
function useAnswers(question: Question) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chat = question.chat;
  const respond = async (answer: QuickAnswer) => {
    setBusy(true);
    setError(null);
    try {
      await answerFromOutside(question, answer);
    } catch (err) {
      setError(errorText(err, "Could not send your answer"));
    } finally {
      setBusy(false);
    }
  };

  if (!quickAnswers(question)) {
    const actions = chat && (
      <Button variant="primary" size="sm" onClick={() => showChat(chat.id)}>
        Open to answer
      </Button>
    );
    return { actions, note: chat ? undefined : "Answer it in the question shown over the window.", error: null };
  }
  const actions = (
    <>
      {chat && (
        <Button variant="ghost" size="sm" className="-ml-2" onClick={() => showChat(chat.id)} disabled={busy}>
          Open
        </Button>
      )}
      <Button variant="primary" size="sm" onClick={() => void respond({ choice: "once" })} loading={busy} disabled={busy}>
        {ALLOW_ONCE_LABEL}
      </Button>
      <Button variant="secondary" size="sm" onClick={() => void respond({ choice: "deny", note: null })} disabled={busy}>
        {DENY_LABEL}
      </Button>
    </>
  );
  return { actions, note: undefined, error };
}

function WaitingQuestion({ question }: { question: Question }) {
  useChatTitles();
  const { actions, note, error } = useAnswers(question);
  const always = asksAlways(question);
  return (
    <li data-cv-needs-you-item={question.request_id} aria-label={`${askerLabel(question)}: ${titleOf(question)}`}>
      <ApprovalCard
        icon={questionIcon(question)}
        tone={always ? "danger" : "warning"}
        title={<QuestionTitle question={question} />}
        meta={always && <Tag tone="warning">{isNewServer(question.detail) ? "New server" : "Always asks"}</Tag>}
        facts={[{ label: "Vault", value: question.vault.name }]}
        reason={note}
        actions={actions && <QuestionActions id={question.request_id}>{actions}</QuestionActions>}
        error={error}
      >
        <p className="truncate text-meta text-ink-muted" title={askerLabel(question)}>
          {askerLabel(question)}
        </p>
      </ApprovalCard>
    </li>
  );
}

export type ListView = ChatListView;

/** Switches the chats pane between every chat and the questions waiting on the user, with their count. */
export function ListViewTabs({ view, onChange, count }: { view: ListView; onChange: (view: ListView) => void; count: number }) {
  const items = [
    { value: "all" as const, label: "All chats" },
    {
      value: "needs_you" as const,
      label: (
        <span data-cv-needs-you-count={count} className="flex items-center gap-1.5">
          Needs you
          {count > 0 && <CountBadge tone="warning" count={count} max={99} />}
        </span>
      ),
    },
  ];
  return <Tabs aria-label="Chat list view" items={items} value={view} onChange={onChange} className="-mx-1" />;
}

/** Every question waiting on the user, across chats and external agents, oldest first. */
export default function NeedsYouView({ questions }: { questions: readonly Question[] }) {
  return (
    <ScrollArea data-cv-needs-you="">
      {questions.length === 0 ? (
        <EmptyState compact flush title="Nothing is waiting for you" className="mt-2" />
      ) : (
        <ul aria-label="Waiting questions" className="space-y-2 pt-3">
          {questions.map((q) => (
            <WaitingQuestion key={q.request_id} question={q} />
          ))}
        </ul>
      )}
    </ScrollArea>
  );
}
