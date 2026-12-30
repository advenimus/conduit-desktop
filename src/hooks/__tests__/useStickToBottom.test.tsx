import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStickToBottom, type ChatScroll } from "../useStickToBottom";
import ErrorDetails from "../../components/chat/ErrorDetails";
import ThinkingRow from "../../components/chat/ThinkingRow";
import ToolRow from "../../components/chat/ToolRow";

/** The browser's part, which jsdom lacks: a box over taller content, a position that can't pass the end, and size reports. */
const page = { content: 1000, view: 400, top: 0 };
const furthest = () => Math.max(0, page.content - page.view);
const place = (top: number) => {
  page.top = Math.max(0, Math.min(top, furthest()));
};

const observers = new Set<Sizes>();
class Sizes {
  private readonly reported = new Map<Element, number>();
  constructor(private readonly changed: () => void) {
    observers.add(this);
  }
  observe(el: Element) {
    this.reported.set(el, -1);
  }
  unobserve(el: Element) {
    this.reported.delete(el);
  }
  disconnect() {
    observers.delete(this);
  }
  report() {
    const news = [...this.reported].filter(([el, size]) => el.isConnected && heightOf(el) !== size);
    news.forEach(([el]) => this.reported.set(el, heightOf(el)));
    if (news.length > 0) this.changed();
  }
}
const heightOf = (el: Element) => (el.hasAttribute("data-scroller") ? page.view : page.content);

function layOut(el: HTMLElement | null) {
  if (!el) return;
  Object.defineProperties(el, {
    scrollHeight: { configurable: true, get: () => Math.max(page.content, page.view) },
    clientHeight: { configurable: true, get: () => page.view },
    scrollTop: { configurable: true, get: () => page.top, set: place },
    scrollTo: { configurable: true, value: scrollTo },
  });
}

/** Where the last smooth scroll was sent; each test moves the chat there itself. */
const scrollTo = vi.fn();
let scroll: ChatScroll;

function Chat({ name = "a", part = "messages" }: { name?: string; part?: string }) {
  const scroller = useRef<HTMLDivElement>(null);
  scroll = useStickToBottom(scroller, name);
  return (
    <div data-scroller="" ref={(el) => { scroller.current = el; layOut(el); }}>
      <div key={`${name} ${part}`}>
        <button aria-expanded={false}>Show hidden part</button>
        <button aria-expanded={false} aria-haspopup="menu">Menu</button>
        <button aria-expanded>Hide it</button>
        <ToolRow block={{ kind: "tool", id: "t1", name: "Read", input: { file: "a.log" }, status: "done", output: "line" } as never} />
        <ThinkingRow block={{ kind: "thinking", text: "The disk is full." } as never} live={false} />
        <ErrorDetails detail="socket closed" />
      </div>
    </div>
  );
}

const scroller = () => document.querySelector<HTMLElement>("[data-scroller]")!;
const scrollEvent = () => fireEvent.scroll(scroller());
const moveTo = (top: number) => {
  place(top);
  scrollEvent();
};

/** The browser lays the page out: the position stays inside, then size changes are reported. */
function change(size: Partial<Pick<typeof page, "content" | "view">>) {
  Object.assign(page, size);
  const before = page.top;
  place(page.top);
  act(() => observers.forEach((o) => o.report()));
  if (page.top !== before) scrollEvent();
}

function open() {
  const view = render(<Chat />);
  change({});
  return view;
}

beforeEach(() => {
  Object.assign(page, { content: 1000, view: 400, top: 0 });
  observers.clear();
  scrollTo.mockClear();
  vi.stubGlobal("ResizeObserver", Sizes);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a chat scrolled up", () => {
  it("stays where it is when text arrives before the scroll is reported", () => {
    open();
    expect(page.top).toBe(600);
    place(100);
    change({ content: 1020 });
    expect(page.top).toBe(100);
    scrollEvent();
    change({ content: 1040 });
    expect(page.top).toBe(100);
  });

  it("stays where it is however little the user scrolled", () => {
    open();
    moveTo(598);
    change({ content: 1020 });
    expect(page.top).toBe(598);
  });

  it.each([1, 0.5])("stays where it is when the user scrolled up slowly, %s px at a time", (step) => {
    open();
    for (let up = step; up <= 10; up += step) moveTo(600 - up);
    change({ content: 1020 });
    expect(page.top).toBe(590);
  });
});

describe("a chat at the bottom", () => {
  it.each([
    ["text arrives", { content: 1020 }, 620],
    ["the message box grows", { view: 300 }, 700],
    ["the chat gets narrower, so its text gets taller", { content: 1400, view: 380 }, 1020],
    ["its content shrinks", { content: 900 }, 500],
  ])("stays there when %s", (_what, size, bottom) => {
    open();
    change(size);
    expect(page.top).toBe(bottom);
    change({ content: 2000 });
    expect(page.top).toBe(2000 - page.view);
  });

  it("stays there when the element that holds its content is replaced", () => {
    const { rerender } = render(<Chat part="nothing said yet" />);
    change({});
    rerender(<Chat />);
    change({ content: 1500 });
    expect(page.top).toBe(1100);
  });
});

describe("opening something in a chat at the bottom", () => {
  const press = (name: string) => fireEvent.click([...document.querySelectorAll("button")].find((b) => b.textContent === name)!);
  const twoFrames = () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));

  it("keeps what was opened in view, until the user scrolls to the bottom", () => {
    open();
    press("Show hidden part");
    change({ content: 3000 });
    expect(page.top).toBe(600);
    change({ content: 3020 });
    expect(page.top).toBe(600);
    moveTo(2620);
    change({ content: 3040 });
    expect(page.top).toBe(2640);
  });

  it("goes on following when little opened", () => {
    open();
    press("Show hidden part");
    change({ content: 1040 });
    expect(page.top).toBe(640);
  });

  it.each(["[data-cv-chat-tool]", "[data-cv-chat-thinking]", "[data-cv-chat-error-details]"])("keeps a folded row in view when it opens, and follows when it closes: %s", async (row) => {
    open();
    const summary = document.querySelector(`${row} > summary`)!;
    fireEvent.click(summary.firstElementChild!);
    expect(document.querySelector<HTMLDetailsElement>(row)!.open).toBe(true);
    change({ content: 3000 });
    expect(page.top).toBe(600);
    moveTo(2600);
    await twoFrames();
    fireEvent.click(summary);
    change({ content: 3100 });
    expect(page.top).toBe(2700);
  });

  it.each(["Menu", "Hide it"])("goes on following after a press on %s", (name) => {
    open();
    press(name);
    change({ content: 3000 });
    expect(page.top).toBe(2600);
  });

  it("goes on following a long reply that comes later", async () => {
    open();
    press("Show hidden part");
    await twoFrames();
    change({ content: 3000 });
    expect(page.top).toBe(2600);
  });
});

describe("what does not move a chat away from where the user has it", () => {
  it("goes on following when the browser's rounding leaves it 1 px short of the bottom", () => {
    open();
    moveTo(599);
    change({ content: 1020 });
    expect(page.top).toBe(620);
  });

  it("does not start following when content below shrinks near a user who had scrolled up", () => {
    open();
    moveTo(570);
    change({ content: 990 });
    expect(page.top).toBe(570);
  });

  it("does not start following for a press and click where no control took the user", () => {
    open();
    moveTo(580);
    fireEvent.pointerDown(scroller());
    fireEvent.click(scroller());
    change({ content: 1020 });
    expect(page.top).toBe(580);
  });
});

describe("following again", () => {
  it.each([
    ["starts when the user scrolls down to 48 px from the bottom", 552, 620],
    ["does not start at 49 px from it", 551, 551],
  ])("%s", (_what, top, after) => {
    open();
    moveTo(100);
    moveTo(top);
    change({ content: 1020 });
    expect(page.top).toBe(after);
  });

  it("does not start while the user still scrolls up near the bottom", () => {
    open();
    moveTo(590);
    moveTo(570);
    change({ content: 1020 });
    expect(page.top).toBe(570);
  });

  it("does not start when a picture above moves the text down with the chat", () => {
    open();
    moveTo(580);
    page.content += 300;
    page.top += 300;
    change({});
    scrollEvent();
    change({ content: 1320 });
    expect(page.top).toBe(880);
  });

  it("starts at the bottom of another chat", () => {
    const { rerender } = open();
    moveTo(100);
    rerender(<Chat name="b" />);
    change({ content: 3000 });
    expect(page.top).toBe(2600);
    change({ content: 3020 });
    expect(page.top).toBe(2620);
  });
});

describe("a hidden chat", () => {
  /** A hidden box has no size and no position; the browser gives it its last position back when it shows again. */
  function hideWhile(meanwhile: () => void) {
    const { view, top, content } = page;
    Object.assign(page, { view: 0, content: 0, top: 0 });
    act(() => observers.forEach((o) => o.report()));
    scrollEvent();
    page.content = content;
    meanwhile();
    Object.assign(page, { view, top });
    change({});
  }

  it("is at the bottom when shown again, with the text that came meanwhile", () => {
    open();
    hideWhile(() => (page.content = 1500));
    expect(page.top).toBe(1100);
  });

  it("is where the user left it when they had scrolled up", () => {
    open();
    moveTo(100);
    hideWhile(() => (page.content = 1500));
    expect(page.top).toBe(100);
    change({ content: 1520 });
    expect(page.top).toBe(100);
  });
});

describe("jumping to the latest text", () => {
  it("goes there at once when the system asks for less motion", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    open();
    moveTo(100);
    scroll.follow();
    expect(scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: "auto" });
  });

  it("scrolls smoothly, and text that arrives on the way does not stop it from following", () => {
    open();
    moveTo(100);
    scroll.follow();
    expect(scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: "smooth" });
    moveTo(250);
    change({ content: 1020 });
    expect(page.top).toBe(620);
    change({ content: 1040 });
    expect(page.top).toBe(640);
  });

  it("stops when the user scrolls up on the way", () => {
    open();
    moveTo(100);
    scroll.follow();
    moveTo(250);
    moveTo(240);
    change({ content: 1020 });
    expect(page.top).toBe(240);
  });

  // The browser ignores the wheel while its own smooth scroll runs, so the chat still ends at the bottom.
  it("is not undone by a wheel turn on the way", () => {
    open();
    moveTo(100);
    scroll.follow();
    moveTo(250);
    fireEvent.wheel(scroller(), { deltaY: -200 });
    change({ content: 1020 });
    expect(page.top).toBe(620);
  });
});

describe("jumping to a question", () => {
  it("stops following, also when the question is at the end", () => {
    open();
    moveTo(100);
    scroll.hold();
    moveTo(400);
    moveTo(600);
    change({ content: 1500 });
    expect(page.top).toBe(600);
  });

  it("holds a chat that was at the bottom before the scroll starts", () => {
    open();
    scroll.hold();
    change({ content: 1020 });
    expect(page.top).toBe(600);
  });

  it.each(["wheel", "pointerDown", "keyDown"] as const)("follows again once the user scrolls down to the bottom (%s)", (input) => {
    open();
    scroll.hold();
    moveTo(300);
    fireEvent[input](scroller());
    moveTo(600);
    change({ content: 1020 });
    expect(page.top).toBe(620);
  });

  it("follows the reply once the user answered the question at the end", () => {
    open();
    moveTo(100);
    scroll.hold();
    moveTo(600);
    fireEvent.click(scroller());
    change({ content: 1020 });
    expect(page.top).toBe(620);
  });

  it("follows the reply after an answer at the end, also when a lot of it arrives at once", () => {
    open();
    scroll.hold();
    fireEvent.click(scroller());
    change({ content: 1300 });
    expect(page.top).toBe(900);
  });

  // The answered question goes away, so the chat gets shorter and ends up at its end by itself.
  it("follows the reply after a question taller than the view is answered in its middle", () => {
    open();
    change({ content: 2000 });
    scroll.hold();
    moveTo(1300);
    fireEvent.click(scroller());
    change({ content: 1040 });
    change({ content: 1060 });
    expect(page.top).toBe(660);
  });

  it("follows the reply when the user first scrolled down to the answers of a tall question", () => {
    open();
    change({ content: 2000 });
    scroll.hold();
    moveTo(1300);
    fireEvent.wheel(scroller(), { deltaY: 200 });
    moveTo(1500);
    fireEvent.click(scroller());
    change({ content: 1040 });
    change({ content: 1060 });
    expect(page.top).toBe(660);
  });

  it("follows the reply when the user answers while the chat still moves up to the question", () => {
    open();
    scroll.hold();
    moveTo(560);
    fireEvent.keyDown(scroller());
    fireEvent.click(scroller());
    moveTo(520);
    change({ content: 900 });
    change({ content: 920 });
    expect(page.top).toBe(520);
  });

  it("stays where the user scrolls after the answer, also near the end", () => {
    open();
    moveTo(100);
    scroll.hold();
    moveTo(600);
    fireEvent.click(scroller());
    fireEvent.wheel(scroller(), { deltaY: -20 });
    moveTo(580);
    change({ content: 1020 });
    expect(page.top).toBe(580);
  });

  it("stays when the user scrolls up after the jump and then clicks, for example to open a tool row", () => {
    open();
    scroll.hold();
    fireEvent.wheel(scroller(), { deltaY: -20 });
    moveTo(580);
    fireEvent.click(scroller());
    change({ content: 1020 });
    expect(page.top).toBe(580);
  });

  it("does not follow for a click in a chat the user scrolled up themself", () => {
    open();
    moveTo(580);
    fireEvent.click(scroller());
    change({ content: 1020 });
    expect(page.top).toBe(580);
  });

  it("is over when another chat opens", () => {
    const { rerender } = open();
    scroll.hold();
    rerender(<Chat name="b" />);
    change({ content: 1200 });
    expect(page.top).toBe(800);
    moveTo(300);
    moveTo(800);
    change({ content: 1220 });
    expect(page.top).toBe(820);
  });
});
