import type { ChatEvent, ChatEventEnvelope } from "../lib/chatEvents";

const ON_SCREEN_MS = 33;
const OFF_SCREEN_MS = 500;

type Words = Extract<ChatEvent, { type: "text_delta" | "thinking_delta" }>;
type WordsEnvelope = ChatEventEnvelope & { event: Words };

interface Held {
  groups: WordsEnvelope[];
  timer: ReturnType<typeof setTimeout>;
}

const isWords = (envelope: ChatEventEnvelope): envelope is WordsEnvelope => envelope.event.type === "text_delta" || envelope.event.type === "thinking_delta";

/** The groups with the words added: to the last group when it is of the same kind, which then carries the newer `seq`. */
function withWords(groups: WordsEnvelope[], next: WordsEnvelope): WordsEnvelope[] {
  const last = groups[groups.length - 1];
  if (last?.event.type !== next.event.type) return [...groups, next];
  return [...groups.slice(0, -1), { ...next, event: { ...next.event, text: last.event.text + next.event.text } }];
}

/**
 * Holds the words of streaming replies for a moment and hands them on in groups, so a fast reply does
 * not draw the chat once a word. A chat that is not `onScreen` waits longer. Timers and not animation
 * frames, which stop in a hidden window.
 */
export function holdWords(deliver: (envelope: ChatEventEnvelope) => void, onScreen: (chatId: string) => boolean) {
  const held = new Map<string, Held>();

  const release = (chatId: string): void => {
    const waiting = held.get(chatId);
    if (waiting === undefined) return;
    held.delete(chatId);
    clearTimeout(waiting.timer);
    waiting.groups.forEach(deliver);
  };

  return {
    /** Takes an event of a chat: words wait for their group, anything else goes on at once, after the words before it. */
    take: (envelope: ChatEventEnvelope): void => {
      const { chatId } = envelope;
      if (!isWords(envelope)) {
        release(chatId);
        deliver(envelope);
        return;
      }
      const waiting = held.get(chatId);
      held.set(chatId, {
        groups: withWords(waiting?.groups ?? [], envelope),
        timer: waiting?.timer ?? setTimeout(() => release(chatId), onScreen(chatId) ? ON_SCREEN_MS : OFF_SCREEN_MS),
      });
    },
    releaseAll: (): void => [...held.keys()].forEach(release),
  };
}
