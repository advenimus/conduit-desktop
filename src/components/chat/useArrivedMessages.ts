import { useEffect, useRef } from "react";
import type { ChatMessage } from "../../lib/chatEvents";

const NONE: ReadonlySet<ChatMessage> = new Set();

/**
 * The messages that came in since the chat was last drawn. None in a chat that was just opened or read again from its
 * file, whose messages are all new objects, and none that a switch back to an older version brought back.
 */
export function useArrivedMessages(messages: readonly ChatMessage[]): ReadonlySet<ChatMessage> {
  const drawn = useRef<readonly ChatMessage[]>([]);
  useEffect(() => {
    drawn.current = messages;
  }, [messages]);
  const before = drawn.current;
  if (before.length === 0 || messages.length <= before.length) return NONE;
  const last = before[before.length - 1];
  const now = messages[before.length - 1];
  // Only a reply is still written to while it is the last message. A marker that changed says older messages came back.
  const goesOn = messages[0] === before[0] && (now === last || (now.role === "agent" && now.id === last.id));
  return goesOn ? new Set(messages.slice(before.length)) : NONE;
}
