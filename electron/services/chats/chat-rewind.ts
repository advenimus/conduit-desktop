// Rewind in a chat transcript: going back to before one of the user's own messages, and switching
// back to a part hidden that way. Nothing is ever dropped: each part the chat leaves stays behind a
// marker, where it can be read and switched back to. Pure, like chat-events, so both sides share it.

import type { ChatEvent, ChatMessage, ChatTranscript } from './chat-events.js';

type Rewound = Extract<ChatEvent, { type: 'rewound' }>;
type SwitchedBack = Extract<ChatEvent, { type: 'switched_back' }>;
type Part = Extract<ChatMessage, { role: 'part' }>;
/** Where the user's message `messageId` is among the messages shown; -1 when it is not shown. */
export function shownMessageIndex(t: ChatTranscript, messageId: string): number {
  return t.messages.findIndex((m) => m.role === 'user' && m.messageId === messageId);
}

export function rewound(t: ChatTranscript, event: Rewound): ChatTranscript {
  const at = shownMessageIndex(t, event.messageId);
  if (at === -1) return t;
  const part: Part = { role: 'part', id: event.id, how: 'rewound', at: event.at, hidden: t.messages.slice(at) };
  return { ...t, messages: [...t.messages.slice(0, at), part], running: false };
}

export function switchedBack(t: ChatTranscript, event: SwitchedBack): ChatTranscript {
  const at = t.messages.findIndex((m) => m.role === 'part' && m.id === event.id);
  if (at === -1) return t;
  const part = t.messages[at] as Part;
  const marker: Part = { ...part, how: 'switched_back', at: event.at, hidden: t.messages.slice(at + 1) };
  return { ...t, messages: [...t.messages.slice(0, at), marker, ...part.hidden], running: false };
}
