import { useEffect } from "react";
import { EmptyState, IconButton, IconSlot, SegmentedControl, Spinner, type SegmentOption } from "../ui";
import ChatQuestionCard from "./ChatQuestionCard";
import { useChatQuestions } from "./useChatQuestions";
import EngineLogo from "../ai/EngineLogo";
import { listenForChatEvents, useChatStore } from "../../stores/chatStore";
import type { ChatProvider, ChatTranscript } from "../../lib/chatEvents";
import ChatComposer from "./ChatComposer";
import ChatMessages from "./ChatMessages";

const PROVIDER_NAMES = { claude: "Claude", codex: "Codex" } as const;
const ENGINE_TYPES = { claude: "claude-code", codex: "codex" } as const;
const PROVIDER_OPTIONS: ReadonlyArray<SegmentOption<ChatProvider>> = [
  { value: "claude", label: "Claude" },
  { value: "codex", label: "Codex" },
];

function Status({ transcript, open, busy, needsYou }: { transcript: ChatTranscript; open: boolean; busy: boolean; needsYou: boolean }) {
  if (needsYou) {
    return (
      <span data-cv-chat-status="needs-you" className="flex items-center gap-1 rounded-full bg-warning-bg px-2 text-meta text-warning">
        <IconSlot icon="lock" size={12} />
        Needs you
      </span>
    );
  }
  if (busy) {
    return (
      <span data-cv-chat-status="running" className="flex items-center gap-1 rounded-full bg-selected px-2 text-meta text-ink-secondary">
        <Spinner size={12} />
        Running
      </span>
    );
  }
  if (transcript.ended) return <span data-cv-chat-status="ended" className="text-meta text-ink-faint">Ended</span>;
  return open ? <span data-cv-chat-status="ready" className="text-meta text-ink-faint">Ready</span> : null;
}

function Header({ transcript, open, busy, needsYou, onNewChat }: { transcript: ChatTranscript; open: boolean; busy: boolean; needsYou: boolean; onNewChat: () => void }) {
  const name = PROVIDER_NAMES[transcript.provider];
  return (
    <div data-cv-chat-header="" className="flex min-h-11 shrink-0 items-center gap-2 border-b border-divider px-4 py-1.5">
      <h1 className="text-body font-semibold text-ink">{open ? "Chat" : "New chat"}</h1>
      <Status transcript={transcript} open={open} busy={busy} needsYou={needsYou} />
      <span
        data-cv-chat-provider=""
        title="The provider is fixed for this chat. Start a new chat to switch."
        className="flex h-6 items-center gap-1.5 rounded border border-card-border px-2 text-label text-ink-secondary"
      >
        <EngineLogo type={ENGINE_TYPES[transcript.provider]} size={13} />
        {name}
      </span>
      {transcript.signIn && <span data-cv-chat-sign-in="" className="truncate text-meta text-ink-faint">Signed in with {transcript.signIn}</span>}
      <span className="flex-1" />
      <IconButton icon="plus" label="New chat" onClick={onNewChat} disabled={!open} disabledReason="This chat is already new" />
    </div>
  );
}

/** The chat in the pinned Chat tab: the conversation with the agent, streaming as it comes. */
export default function ChatView() {
  const chatId = useChatStore((s) => s.chatId);
  const transcript = useChatStore((s) => s.transcript);
  const pending = useChatStore((s) => s.pending);
  const sendError = useChatStore((s) => s.sendError);
  const send = useChatStore((s) => s.send);
  const newChat = useChatStore((s) => s.newChat);
  const chooseProvider = useChatStore((s) => s.chooseProvider);

  useEffect(() => listenForChatEvents(), []);
  const questions = useChatQuestions(chatId);

  const name = PROVIDER_NAMES[transcript.provider];
  const empty = transcript.messages.length === 0 && questions.length === 0;
  const busy = pending !== null || transcript.running;
  const cards = questions.length > 0 ? questions.map((q) => <ChatQuestionCard key={q.request_id} question={q} />) : null;

  return (
    <div data-cv-chat="" className="flex h-full w-full min-w-0 flex-col bg-editor">
      <Header transcript={transcript} open={chatId !== null} busy={busy} needsYou={questions.length > 0} onNewChat={() => void newChat()} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {empty && pending === null ? (
          <EmptyState
            icon="messageChatbot"
            title={`Chat with ${name}`}
            description={`${name} runs on your own install and can use only Conduit's tools.`}
            className="h-full justify-center px-6"
            action={
              chatId === null && (
                <SegmentedControl
                  data-cv-chat-provider-choice=""
                  aria-label="Provider"
                  className="mt-2"
                  options={PROVIDER_OPTIONS}
                  value={transcript.provider}
                  onChange={chooseProvider}
                />
              )
            }
          />
        ) : (
          <ChatMessages transcript={transcript} pending={pending} footer={cards} />
        )}
      </div>
      <ChatComposer
        placeholder={`Message ${name}`}
        busy={busy}
        ended={transcript.ended}
        error={sendError}
        onSend={(text) => send(text)}
      />
    </div>
  );
}
