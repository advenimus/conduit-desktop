/** A long chat draws its newest part first; older messages come above as the user scrolls up to them. */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ChatMessages, { type RowQuestions } from "../ChatMessages";
import type { Question } from "../../ai/ApprovalQuestionBody";
import { useStickToBottom } from "../../../hooks/useStickToBottom";
import { applyChatEvents, newTranscript, type AgentBlock, type ChatEvent, type ChatMessage, type ChatTranscript } from "../../../lib/chatEvents";

vi.mock("../SessionPreview", () => ({ default: () => <div /> }));

type ToolBlock = Extract<AgentBlock, { kind: "tool" }>;

/** The browser's part, which jsdom lacks: a view over a column of equally tall rows. */
const ROW = 40;
const VIEW = 400;
const ROWS = "[data-cv-chat-tool], [data-cv-chat-user], [data-cv-chat-note], [data-cv-chat-part], [data-cv-chat-earlier]";
let scrolledTo = 0;
const scroller = () => document.querySelector<HTMLElement>("[data-scroller]")!;
const rows = () => [...scroller().querySelectorAll(ROWS)];
const height = () => rows().length * ROW;
/** The row the browser keeps in place when rows above it come or go; a scroll by code or the user makes it pick again. */
let kept: { row: Element; top: number } | null = null;
const topOf = (el: Element) => rows().findIndex((row) => row === el || el.contains(row)) * ROW - scrolledTo;
const scrollTo = (top: number) => {
  scrolledTo = Math.max(0, Math.min(top, height() - VIEW));
  kept = null;
};
/** The browser lays the page out: it keeps the place of the first row that shows and may be held, except at the very top, and then reports the sizes. */
function change(draw: () => void) {
  const row = rows().slice(Math.floor(scrolledTo / ROW)).find((el) => !el.className.includes("[overflow-anchor:none]"));
  kept = scrolledTo > 0 && row ? { row, top: topOf(row) } : null;
  draw();
  if (kept?.row.isConnected) scrollTo(scrolledTo + topOf(kept.row) - kept.top);
  else scrollTo(scrolledTo);
  act(() => sizeWatchers.forEach((changed) => changed()));
}
const layOut = (el: HTMLElement) =>
  Object.defineProperties(el, {
    clientHeight: { configurable: true, get: () => VIEW },
    scrollHeight: { configurable: true, get: height },
    scrollTop: { configurable: true, get: () => scrolledTo, set: scrollTo },
  });

const sizeWatchers = new Set<() => void>();

beforeEach(() => {
  scrolledTo = 0;
  sizeWatchers.clear();
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("ResizeObserver", class {
    constructor(private readonly changed: () => void) {}
    observe() { sizeWatchers.add(this.changed); }
    unobserve() {}
    disconnect() { sizeWatchers.delete(this.changed); }
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const top = !scroller() || this.contains(scroller()) ? 0 : topOf(this);
    return { top, bottom: top + ROW } as DOMRect;
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const tool = (n: number, more: Partial<ToolBlock> = {}): ToolBlock => ({ kind: "tool", id: `t-${n}`, name: "terminal_execute", input: { command: `check ${n}` }, status: "done", output: "ok", ...more });
const calls = (count: number, first = 0) => Array.from({ length: count }, (_, i) => tool(first + i));
const reply = (id: string, blocks: AgentBlock[]): ChatMessage => ({ role: "agent", id, blocks });
const said = (n: number): ChatMessage => ({ role: "user", id: `u${n}`, messageId: `u${n}`, text: `question ${n}` });
const chat = (messages: ChatMessage[], more: Partial<ChatTranscript> = {}): ChatTranscript => ({ ...newTranscript("claude"), messages, ...more });

const asked = (id: string) =>
  ({ request_id: "q1", kind: "normal", choices: ["once", "deny"], tool_call_id: id, vault: { id: "v1", name: "Personal" }, detail: { type: "tool_call", tool: "terminal_execute", tool_class: "act", target: "web-01", summary: "df -h" } }) as unknown as Question;

let scroll: ReturnType<typeof useStickToBottom>;

function Chat({ transcript, waiting }: { transcript: ChatTranscript; waiting?: RowQuestions }) {
  const box = useRef<HTMLDivElement | null>(null);
  scroll = useStickToBottom(box, "a");
  return (
    <div data-scroller="" ref={(el) => { box.current = el; if (el) layOut(el); }}>
      <ChatMessages transcript={transcript} pending={null} scroller={box} scroll={scroll} waiting={waiting} />
    </div>
  );
}

function open(first: ChatTranscript, waiting?: RowQuestions) {
  let transcript = first;
  const view = render(<Chat transcript={transcript} waiting={waiting} />);
  change(() => {});
  const show = (next: ChatTranscript, asked = waiting) => {
    transcript = next;
    change(() => view.rerender(<Chat transcript={transcript} waiting={asked} />));
  };
  return { ...view, show, receive: (...events: ChatEvent[]) => show(applyChatEvents(transcript, events)) };
}

/** The commands of the tool rows drawn, first to last. */
const drawn = () => [...document.querySelectorAll("[data-cv-chat-tool-label]")].map((el) => Number(el.textContent?.replace("check ", "")));
const ends = () => [drawn()[0], drawn()[drawn().length - 1]];
/** The row at the top of the view. */
const inView = () => rows()[Math.ceil(scrolledTo / ROW)]?.textContent;
const row = (n: number) => rows().find((el) => el.querySelector("[data-cv-chat-tool-label]")?.textContent === `check ${n}`) as HTMLDetailsElement;
const userScrollsTo = (top: number) => {
  fireEvent.wheel(scroller());
  scrollTo(top);
  act(() => void fireEvent.scroll(scroller()));
};

const started = (count: number, first = 0) => calls(count, first).map((t): ChatEvent => ({ type: "tool_call", id: t.id, name: t.name, input: t.input }));

describe("a long chat", () => {
  it("draws the newest 60 blocks, also when one reply holds more", () => {
    open(chat([said(0), reply("m1", calls(600))]));
    expect(drawn()).toHaveLength(60);
    expect(ends()).toEqual([540, 599]);
  });

  it("draws 60 older blocks when the user scrolls near the top, and what is on screen does not move", () => {
    open(chat([said(0), reply("m1", calls(600))]));
    userScrollsTo(ROW * 5);
    expect(ends()).toEqual([480, 599]);
    expect(inView()).toContain("check 544");
  });

  it("spaces its rows without neighbor rules, which restyle the whole chat each time older rows come in", () => {
    open(chat([said(0), reply("m1", calls(60))]));
    const boxes = [...document.querySelectorAll("[data-cv-chat-transcript], [data-cv-chat-agent]")];
    expect(boxes.length).toBeGreaterThan(1);
    for (const box of boxes) expect(box.className.split(" ").filter((c) => /^\[&.*[+~]/.test(c))).toEqual([]);
  });

  it("draws only the newest part of a chat whose messages come all at once, as when it opens on a waiting question", () => {
    const { show } = open(chat([]));
    show(chat([said(0), reply("m1", calls(600))]));
    expect(ends()).toEqual([540, 599]);
  });

  it("always draws the row of a waiting question and what led to it, and keeps them once the question is answered", () => {
    const messages = [said(0), reply("m1", calls(200))];
    const { show } = open(chat(messages), new Map([["t-100", asked("t-100")]]));
    expect(rows()[11]).toHaveAttribute("data-cv-chat-tool", "asking");
    expect(ends()).toEqual([90, 199]);
    show(chat(messages), new Map());
    expect(row(100)).toBeDefined();
    expect(ends()).toEqual([90, 199]);
  });

  it("still draws its newest 60 blocks after a rewind made it shorter", () => {
    const { receive } = open(chat([said(0), reply("m1", calls(100)), said(1), reply("m2", calls(300, 100))]));
    expect(ends()).toEqual([340, 399]);
    receive({ type: "rewound", id: "p1", messageId: "u1", at: 0 });
    expect(ends()).toEqual([41, 99]);
    expect(rows()[rows().length - 1]).toHaveAttribute("data-cv-chat-part", "rewound");
    receive({ type: "user_message", id: "u2", text: "again" }, ...started(5, 400));
    expect(ends()).toEqual([41, 404]);
  });
});

describe("where the drawn part of a long chat starts", () => {
  it("leaves out a message that ends right where it starts", () => {
    open(chat([said(0), said(1), reply("m1", calls(59))]));
    expect(screen.queryByText("question 0")).toBeNull();
    expect(screen.getByText("question 1")).toBeInTheDocument();
  });

  it("keeps what is on screen in place in a chat of plain messages", () => {
    open(chat(Array.from({ length: 200 }, (_, i) => said(i))));
    userScrollsTo(ROW * 5);
    expect(rows().filter((el) => el.matches("[data-cv-chat-user]"))).toHaveLength(120);
    expect(inView()).toContain("question 144");
  });

  it("is kept when a new message arrives while the user reads far up", () => {
    const { receive } = open(chat([said(0), reply("m1", calls(400))]));
    for (let i = 0; i < 3; i++) userScrollsTo(ROW * 5);
    const reading = inView();
    receive({ type: "user_message", id: "u2", text: "again" });
    expect(ends()).toEqual([160, 399]);
    expect(inView()).toBe(reading);
  });

  it("is the newest part also where nothing scrolls the chat, and older blocks come with the button", () => {
    const whole = chat([said(0), reply("m1", calls(400)), said(1), reply("m2", calls(5, 400))]);
    const list = (transcript: ChatTranscript) => <ChatMessages transcript={transcript} pending={null} />;
    const { rerender } = render(list(chat([])));
    rerender(list(whole));
    expect(ends()).toEqual([346, 404]);
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole("button", { name: "Show earlier messages" }));
    expect(ends()).toEqual([166, 404]);
    rerender(list(applyChatEvents(whole, [{ type: "rewound", id: "p1", messageId: "u1", at: 0 }])));
    expect(ends()).toEqual([341, 399]);
  });
});

describe("what a long chat keeps", () => {
  const picture = (n: number) => tool(n, { images: [{ kind: "image", mediaType: "image/png", data: "aGk=" }] });

  it("shows the note about screenshots on the first one drawn", () => {
    window.localStorage.clear();
    open(chat([reply("m1", [picture(0), ...calls(99, 1), picture(100)])]));
    expect(document.querySelectorAll("img")).toHaveLength(1);
    expect(document.querySelectorAll("[data-cv-chat-screenshots-notice]")).toHaveLength(1);
    userScrollsTo(0);
    expect(document.querySelectorAll("img")).toHaveLength(2);
    expect(document.querySelectorAll("[data-cv-chat-screenshots-notice]")).toHaveLength(1);
  });

  it("shows Continue on the error line it ended on", () => {
    const onContinue = vi.fn();
    const ended = chat([reply("m1", calls(100)), { role: "note", id: "n1", tone: "error", text: "Claude stopped." }], { ended: true });
    render(<ChatMessages transcript={ended} pending={null} onContinue={onContinue} />);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it("shows the hidden messages again when the user switches back", () => {
    const { receive } = open(chat([said(0), reply("m1", calls(100)), said(1), reply("m2", calls(20, 100))]));
    receive({ type: "rewound", id: "p1", messageId: "u1", at: 0 });
    expect(ends()[1]).toBe(99);
    receive({ type: "switched_back", id: "p1", at: 1 });
    expect(ends()[1]).toBe(119);
    expect(screen.getByText("question 1")).toBeInTheDocument();
  });
});

describe("a long chat rewound and switched back while the user reads further up", () => {
  /** 100 calls, then a second message with `hidden` calls, rewound to that message; 40 calls came after it. */
  const rewound = (hidden: number) => {
    const chatAtMarker = open(chat([said(0), reply("m1", calls(100)), said(1), reply("m2", calls(hidden, 100))]));
    chatAtMarker.receive({ type: "rewound", id: "p1", messageId: "u1", at: 0 });
    chatAtMarker.receive({ type: "user_message", id: "u2", text: "again" }, ...started(40, 900));
    return chatAtMarker;
  };

  it("draws only the newest part again, and shows and follows its end when what was on screen is not in it", () => {
    const { receive } = rewound(300);
    userScrollsTo(ROW * 40);
    receive({ type: "switched_back", id: "p1", at: 1 });
    expect(ends()).toEqual([340, 399]);
    expect(inView()).toContain("check 390");
    receive(...started(5, 400));
    expect(inView()).toContain("check 395");
  });

  it("moves nothing when a later message is rewound, as from the phone", () => {
    const { receive } = open(chat([said(0), reply("m1", calls(300)), said(1), reply("m2", calls(10, 300))]));
    userScrollsTo(ROW * 5);
    userScrollsTo(ROW * 5);
    expect(ends()).toEqual([131, 309]);
    const reading = inView();
    receive({ type: "rewound", id: "p1", messageId: "u1", at: 0 });
    expect(ends()).toEqual([131, 299]);
    expect(inView()).toBe(reading);
    receive({ type: "user_message", id: "u2", text: "again" }, ...started(5, 900));
    expect(inView()).toBe(reading);
  });

  it("draws only the newest part again when too much would stay drawn, and moves nothing when what was on screen is in it", () => {
    const { receive } = open(chat([said(0), reply("m1", calls(300)), said(1), reply("m2", calls(10, 300))]));
    for (let i = 0; i < 3; i++) userScrollsTo(ROW * 5);
    expect(ends()).toEqual([71, 309]);
    userScrollsTo(ROW * 210);
    const reading = inView();
    expect(reading).toContain("check 280");
    receive({ type: "rewound", id: "p1", messageId: "u1", at: 0 });
    expect(ends()).toEqual([241, 299]);
    expect(inView()).toBe(reading);
  });

  it("moves nothing when a short hidden part comes back", () => {
    const { receive } = rewound(5);
    userScrollsTo(ROW * 40);
    const reading = inView();
    expect(reading).toMatch(/check \d\d\D/);
    receive({ type: "switched_back", id: "p1", at: 1 });
    expect(ends()).toEqual([41, 104]);
    expect(inView()).toBe(reading);
    receive(...started(5, 105));
    expect(inView()).toBe(reading);
  });
});

describe("the button at the top of a long chat", () => {
  const button = () => screen.queryByRole("button", { name: "Show earlier messages" });

  it("draws 60 older blocks without moving what is on screen, and goes away once all are drawn", () => {
    open(chat([said(0), reply("m1", calls(119))]));
    scrollTo(0);
    expect(inView()).toContain("Show earlier messages");
    const place = row(59).getBoundingClientRect().top;
    fireEvent.click(button()!);
    expect(rows()[0]).toHaveTextContent("question 0");
    expect(row(59).getBoundingClientRect().top).toBe(place);
    expect(button()).toBeNull();
  });

  it("does not hold the place for the browser, so an older question above moves nothing while the button shows", () => {
    const messages = [said(0), reply("m1", calls(300))];
    const { show } = open(chat(messages), new Map([["t-101", asked("t-101")]]));
    scroll.hold();
    scrollTo(ROW / 2);
    const place = row(102).getBoundingClientRect().top;
    show(chat(messages), new Map([["t-101", asked("t-101")], ["t-60", asked("t-60")]]));
    expect(ends()[0]).toBe(50);
    expect(row(102).getBoundingClientRect().top).toBe(place);
  });

  it("hands the keyboard to the chat when it goes, and keeps it while there is more", () => {
    open(chat([said(0), reply("m1", calls(170))]));
    button()!.focus();
    fireEvent.click(button()!);
    expect(document.activeElement).toBe(button());
    fireEvent.click(button()!);
    expect(button()).toBeNull();
    const transcript = document.querySelector<HTMLElement>("[data-cv-chat-transcript]")!;
    expect(document.activeElement).toBe(transcript);
    expect(transcript).toHaveAttribute("tabindex", "-1");
    transcript.blur();
    expect(transcript).not.toHaveAttribute("tabindex");
  });

  it("is not there in a chat that is drawn whole", () => {
    open(chat([said(0), reply("m1", calls(59))]));
    expect(drawn()).toHaveLength(59);
    expect(button()).toBeNull();
  });
});

describe("what the user did in a long chat stays", () => {
  it("keeps the place and the drawn part while they read further up and new blocks arrive", () => {
    const { receive } = open(chat([said(0), reply("m1", calls(300))], { running: true }));
    userScrollsTo(ROW * 20);
    const reading = inView();
    receive(...started(200, 300));
    expect(ends()).toEqual([240, 499]);
    expect(inView()).toBe(reading);
  });

  it("keeps a row they opened open when older blocks come above it", () => {
    open(chat([reply("m1", calls(200))]));
    row(150).open = true;
    const opened = row(150);
    userScrollsTo(0);
    expect(ends()).toEqual([80, 199]);
    expect(row(150)).toBe(opened);
    expect(opened.open).toBe(true);
  });

  it("draws nothing more while a jump passes the top, until they scroll themselves", () => {
    open(chat([reply("m1", calls(200))]));
    scroll.hold();
    scrollTo(0);
    act(() => void fireEvent.scroll(scroller()));
    expect(drawn()).toHaveLength(60);
    userScrollsTo(1);
    expect(drawn()).toHaveLength(120);
  });

  it("copies the whole reply, also the part that is not drawn", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    open(chat([reply("m1", [{ kind: "text", text: "First words." }, ...calls(100), { kind: "text", text: "Last words." }])]));
    expect(screen.queryByText("First words.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reply actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy reply" }));
    expect(writeText).toHaveBeenCalledWith("First words.\n\nLast words.");
  });
});

describe("a long reply that goes on", () => {
  const goesOn = () => open(chat([said(0), reply("m1", calls(100))], { running: true }));

  it("lets its older blocks go once more than 180 are drawn and the chat follows its end", () => {
    const { receive } = goesOn();
    receive(...started(120, 100));
    expect(ends()).toEqual([40, 219]);
    receive(...started(1, 220));
    expect(ends()).toEqual([161, 220]);
    expect(inView()).toContain("check 211");
  });

  it("still follows its end after they went, also when more blocks came with them", () => {
    const { receive } = goesOn();
    receive(...started(120, 100));
    receive(...started(5, 220));
    expect(ends()).toEqual([165, 224]);
    expect(inView()).toContain("check 215");
    receive(...started(10, 225));
    expect(inView()).toContain("check 225");
  });

  it.each([
    ["text is selected", () => { document.getSelection()!.selectAllChildren(rows()[5]); }],
    ["the user reads further up", () => userScrollsTo(ROW * 30)],
  ])("keeps them while %s", (_when, act) => {
    const { receive } = goesOn();
    act();
    receive(...started(200, 100));
    expect(ends()).toEqual([40, 299]);
    document.getSelection()!.removeAllRanges();
  });

  it("lets them go although a row the user clicked among them still has the focus, and the keyboard stays in the chat", () => {
    const { receive } = goesOn();
    const clicked = rows()[5].querySelector("summary")!;
    clicked.tabIndex = 0;
    clicked.focus();
    receive(...started(200, 100));
    expect(ends()).toEqual([240, 299]);
    expect(document.activeElement).toBe(document.querySelector("[data-cv-chat-transcript]"));
  });

  it("lets them go although a row the user opened is among them, and that row is closed when they come back to it", () => {
    const { receive } = goesOn();
    (rows()[5] as HTMLDetailsElement).open = true;
    expect(row(44).open).toBe(true);
    receive(...started(200, 100));
    expect(ends()).toEqual([240, 299]);
    for (let i = 0; i < 4; i++) userScrollsTo(0);
    expect(row(44).open).toBe(false);
  });

  it("lets an open hidden part go too, and it comes back closed and whole", () => {
    const { receive } = open(chat([reply("m1", calls(20)), said(1), reply("m2", calls(5, 20))]));
    receive({ type: "rewound", id: "p1", messageId: "u1", at: 0 });
    fireEvent.click(screen.getByRole("button", { name: "Show hidden part" }));
    expect(screen.getByText("question 1")).toBeInTheDocument();
    receive({ type: "user_message", id: "u2", text: "again" }, ...started(200, 900));
    expect(ends()).toEqual([1040, 1099]);
    expect(document.querySelector("[data-cv-chat-part]")).toBeNull();
    for (let i = 0; i < 4; i++) userScrollsTo(0);
    expect(document.querySelectorAll("[data-cv-chat-part]")).toHaveLength(1);
    expect(screen.queryByText("question 1")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show hidden part" }));
    expect(screen.getByText("question 1")).toBeInTheDocument();
    expect([20, 21, 22, 23, 24].map((n) => row(n) !== undefined)).toEqual([true, true, true, true, true]);
  });

  it("keeps them down to a waiting question", () => {
    const { receive } = open(chat([said(0), reply("m1", calls(100))], { running: true }), new Map([["t-60", asked("t-60")]]));
    receive(...started(200, 100));
    expect(ends()).toEqual([50, 299]);
  });
});
