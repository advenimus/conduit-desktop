import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import type { ChatMessage } from "../lib/chatEvents";
import type { ChatPlace } from "./useStickToBottom";

/** How many blocks a chat opens with, and how many older ones come at a time. */
const PART_BLOCKS = 60;
/** Drawn above a waiting question too, so it shows what led to it. */
const BLOCKS_BEFORE_QUESTION = 10;
/** More than this are drawn only while the user reads them or has text selected. */
const MOST_BLOCKS = 180;

/** Each block of a reply counts, as one reply can hold hundreds; any other message counts as one. */
const blocksIn = (message: ChatMessage) => (message.role === "agent" ? Math.max(1, message.blocks.length) : 1);

/** The messages from block `from` of the chat on. The first can be a reply cut in two: its first `skip` blocks are left out. */
function messagesFrom(messages: readonly ChatMessage[], from: number): { messages: readonly ChatMessage[]; skip: number } {
  let before = 0;
  for (let i = 0; i < messages.length; i++) {
    const blocks = blocksIn(messages[i]);
    if (before + blocks > from) return { messages: messages.slice(i), skip: from - before };
    before += blocks;
  }
  return { messages: [], skip: 0 };
}

/** Where the first tool call row with a waiting question is, counted in blocks; Infinity when there is none. */
function firstWaiting(messages: readonly ChatMessage[], waiting: ReadonlyMap<string, unknown> | undefined): number {
  if (!waiting || waiting.size === 0) return Infinity;
  let before = 0;
  for (const message of messages) {
    const at = message.role === "agent" ? message.blocks.findIndex((b) => b.kind === "tool" && waiting.has(b.id)) : -1;
    if (at !== -1) return before + at;
    before += blocksIn(message);
  }
  return Infinity;
}

/** Changes when a rewind or a switch back replaces messages, as each leaves its marker with the time. */
const versionOf = (messages: readonly ChatMessage[]) => messages.flatMap((message) => (message.role === "part" ? [`${message.id}:${message.at}`] : [])).join();

/** What is drawn, top to bottom: the blocks of each reply, and any other message whole. */
function rowsOf(transcript: HTMLElement | null): Element[] {
  return [...(transcript?.children ?? [])].flatMap((child) => {
    if (child.matches("[data-cv-chat-earlier]")) return [];
    const reply = child.querySelector(":scope > [data-cv-chat-agent]");
    return reply ? [...reply.children] : [child];
  });
}

interface Held {
  row: Element | undefined;
  top: number;
}

const held = (row: Element | undefined): Held => ({ row, top: row?.getBoundingClientRect().top ?? 0 });

/** The first row that shows. */
function heldInView(transcript: HTMLElement | null, view: HTMLElement | null | undefined): Held {
  const top = view?.getBoundingClientRect().top ?? 0;
  return held(rowsOf(transcript).find((row) => row.getBoundingClientRect().bottom > top));
}

/** Scrolls so the row is where it was. */
function putBack(view: HTMLElement | null | undefined, { row, top }: Held): void {
  if (view && row) view.scrollTop += row.getBoundingClientRect().top - top;
}

function hasSelectedText(transcript: HTMLElement): boolean {
  const selection = document.getSelection();
  return selection !== null && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(transcript);
}

/** Keeps the keyboard in the chat when what had it goes. Only then can the transcript have it, so a click on a message still gives it to nothing. */
function takeFocus(transcript: HTMLElement): void {
  transcript.tabIndex = -1;
  transcript.addEventListener("blur", () => transcript.removeAttribute("tabindex"), { once: true });
  transcript.focus({ preventScroll: true });
}

interface Options {
  messages: readonly ChatMessage[];
  /** Waiting questions by the id of the tool call row each opens on. */
  waiting?: ReadonlyMap<string, unknown>;
  /** The element that holds the drawn messages. */
  transcript: RefObject<HTMLElement | null>;
  /** The box the chat scrolls in, and what decides its place; without them older messages come only with `showEarlier`. */
  scroller?: RefObject<HTMLElement | null>;
  place?: ChatPlace;
}

/**
 * The newest part of a chat, which is all that is drawn of a long one. Older blocks come above it as the
 * user scrolls near the top, or with `showEarlier`, and what is on screen stays where it is. The part is
 * kept by where it starts, so words that arrive never move it. It always holds the row of a waiting question.
 */
export function useNewestPart({ messages, waiting, transcript, scroller, place }: Options) {
  const total = messages.reduce((sum, message) => sum + blocksIn(message), 0);
  const latest = Math.max(0, Math.min(total - PART_BLOCKS, firstWaiting(messages, waiting) - BLOCKS_BEFORE_QUESTION));
  const version = versionOf(messages);
  // No start until there is a message: a chat that opens on its waiting question gets the others later, all at once.
  const [part, setPart] = useState<{ version: string; start: number | null }>({ version, start: null });
  const replaced = part.version !== version;
  // A rewind leaves a reader where they are; a switch back can bring back far more than should be drawn at once.
  const start = replaced && total - (part.start ?? 0) > MOST_BLOCKS ? null : part.start;
  const from = Math.min(start ?? latest, latest);
  const inView = useRef<Held | null>(null);
  // Read here, as the page still shows the messages from before.
  if (replaced) inView.current = heldInView(transcript.current, scroller?.current);
  if (total > 0 && (replaced || from !== part.start)) setPart({ version, start: from });
  const hasEarlier = from > 0;

  const focused = useRef<Element | null>(null);
  const moveStart = useCallback((to: (start: number) => number) => {
    focused.current = transcript.current?.contains(document.activeElement) ? document.activeElement : null;
    setPart((now) => ({ ...now, start: to(now.start ?? 0) }));
  }, [transcript]);
  const showEarlier = useCallback(() => {
    const first = held(rowsOf(transcript.current)[0]);
    flushSync(() => moveStart((start) => Math.max(0, start - PART_BLOCKS)));
    putBack(scroller?.current, first);
  }, [moveStart, transcript, scroller]);

  // Not a layout effect: it has to listen after the chat's own scrolling, which then knows whose move it was.
  useEffect(() => {
    const el = scroller?.current;
    if (!el || !place || !hasEarlier) return;
    const scrolled = () => {
      if (place.heldBy() === "user" && el.scrollTop < el.clientHeight) showEarlier();
    };
    el.addEventListener("scroll", scrolled, { passive: true });
    return () => el.removeEventListener("scroll", scrolled);
  }, [scroller, place, hasEarlier, showEarlier]);

  useLayoutEffect(() => {
    if (transcript.current && focused.current?.isConnected === false) takeFocus(transcript.current);
    focused.current = null;
    const before = inView.current;
    inView.current = null;
    if (place?.heldBy() !== "end" && before?.row?.isConnected) putBack(scroller?.current, before);
    else if (before || place?.heldBy() === "end") place?.backToEnd();
  }, [from, version, place, scroller, transcript]);

  // A long reply that goes on would draw more and more, so the older blocks go again once nobody looks at them.
  // Selected text holds them, as copying would lose it.
  useLayoutEffect(() => {
    if (total - from <= MOST_BLOCKS || latest <= from || place?.heldBy() !== "end") return;
    if (transcript.current && !hasSelectedText(transcript.current)) moveStart(() => latest);
  }, [total, from, latest, place, moveStart, transcript]);

  return { ...messagesFrom(messages, from), hasEarlier, showEarlier };
}
