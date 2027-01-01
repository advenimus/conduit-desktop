import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Button } from "@conduit/design-system";
import { QuestionActions, useQuestionActions } from "../QuestionActions";

let now = 0;
const answer = vi.fn();
const positions = new Map<string, DOMRect>();

function show(ids: string[]) {
  const rows = (questions: string[]) => questions.map((id) => (
    <QuestionActions key={id} id={id}>
      <Button onClick={() => answer(id)}>{id}</Button>
    </QuestionActions>
  ));
  const { rerender } = render(rows(ids));
  return (...next: string[]) => rerender(rows(next));
}

function place(id: string, x = 50, y = 80, width = 100, height = 30) {
  positions.set(id, new DOMRect(x, y, width, height));
}

const button = (id: string) => screen.getByText(id);
const click = (id: string, detail = 1) => fireEvent.click(button(id), { detail });

beforeEach(() => {
  now += 2000;
  answer.mockClear();
  positions.clear();
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.spyOn(HTMLButtonElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return positions.get(this.textContent!)!;
  });
});

afterEach(() => { vi.restoreAllMocks(); });

it("accepts a first click, then rejects a press started in the half second after replacement", () => {
  place("A");
  place("B");
  const change = show(["A"]);
  expect(click("A")).toBe(true);
  change("B");
  now += 499;
  expect(fireEvent.pointerDown(button("B"))).toBe(false);
  now++;
  expect(click("B")).toBe(false);
  expect(fireEvent.pointerDown(button("B"))).toBe(true);
  expect(click("B")).toBe(true);
  expect(answer.mock.calls).toEqual([["A"], ["B"]]);
});

it("handles a keyboard answer during a guard and a slow double click after it", () => {
  place("A");
  place("B");
  show(["A"])("B");
  click("B", 0);
  now += 700;
  click("B", 2);
  expect(answer.mock.calls).toEqual([["B"]]);
});

it.each(["resize", "scroll", "transitionend", "animationend"])("tracks a new resting position after %s", (event) => {
  place("A");
  place("B", 300);
  const change = show(["A"]);
  place("A", 300);
  button("A").dispatchEvent(new Event(event));
  now += 1000;
  place("A", 500);
  change("A", "B");
  click("B");
  click("A");
  expect(answer.mock.calls).toEqual([["A"]]);
});

it("uses the actual position when a question leaves after reflow", () => {
  place("A");
  place("B", 300);
  const change = show(["A"]);
  place("A", 300);
  change();
  now += 100;
  change("B");
  click("B");
  expect(answer).not.toHaveBeenCalled();
});

it("accepts a click when the previous question has been gone for half a second", () => {
  place("A");
  place("B");
  const change = show(["A"]);
  change();
  now += 500;
  change("B");
  click("B");
  expect(answer).toHaveBeenCalledWith("B");
});

it.each([[150, 80], [-50, 80], [50, 110], [50, 50]])("a touching edge at %i, %i is clear", (x, y) => {
  place("A");
  place("B", x, y);
  show(["A"])("B");
  click("B");
  expect(answer).toHaveBeenCalledWith("B");
});

it("a question can move, leave and return to its own position", () => {
  place("A");
  const change = show(["A"]);
  place("A", 51, 82);
  click("A");
  change();
  change("A");
  click("A");
  expect(answer).toHaveBeenCalledTimes(2);
});

it.each([[0, 10], [20, 0]])("a hidden button (%i by %i) does not block its neighbour", (width, height) => {
  place("A", 80, 90, width, height);
  place("B");
  show(["A"])("B");
  click("B");
  expect(answer).toHaveBeenCalledWith("B");
});

it.each([[50, 80, 120, 30, 155, 85], [50, 80, 100, 60, 60, 115]])(
  "a button at %i, %i expands to %i by %i before an arrival",
  (x, y, width, height, otherX, otherY) => {
    place("A");
    place("B", otherX, otherY);
    const change = show(["A"]);
    now += 600;
    place("A", x, y, width, height);
    fireEvent(window, new Event("resize"));
    now += 600;
    place("A", 300);
    change("A", "B");
    click("B");
    expect(answer).not.toHaveBeenCalled();
  },
);

it("a split pane resizing before another question arrives updates the resting position", () => {
  let reflow = () => {};
  const observed = new Set<Element>();
  vi.stubGlobal("ResizeObserver", class {
    constructor(changed: () => void) { reflow = changed; }
    observe(node: Element) { observed.add(node); }
    disconnect() { observed.clear(); }
  });
  try {
    place("A");
    place("B", 300);
    const change = show(["A"]);
    place("A", 300);
    expect([...observed].some((node) => node?.contains(button("A")))).toBe(true);
    reflow();
    now += 800;
    place("A", 500);
    change("A", "B");
    click("B");
    expect(answer).not.toHaveBeenCalled();
    change();
    expect(observed.size).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("an unrelated transition does not keep a settled row guarded", () => {
  place("A");
  place("B");
  show(["A"])("B");
  now += 400;
  fireEvent.transitionEnd(document.body);
  now += 100;
  click("B");
  expect(answer).toHaveBeenCalledWith("B");
});

it("protects a stationary row uncovered when a dialog is resolved elsewhere", () => {
  place("card");
  place("dialog");
  const change = show(["card", "dialog"]);
  now += 900;
  change("card");
  click("card");
  expect(answer).not.toHaveBeenCalled();
});

it("checks the new position at press without starting another half second on the first attempt", () => {
  place("A");
  place("B", 300);
  const change = show(["A", "B"]);
  change("B");
  place("B");
  now += 400;
  expect(fireEvent.pointerDown(button("B"))).toBe(false);
  click("B");
  now += 250;
  expect(fireEvent.pointerDown(button("B"))).toBe(true);
  click("B");
  expect(answer.mock.calls).toEqual([["B"]]);
});

it("a sliding row gets half a second from its landing, even after another notice disappears", () => {
  place("A");
  place("B", 300);
  place("C", 500);
  const change = show(["A", "B", "C"]);
  change("A", "B");
  change("B");
  now += 180;
  place("B");
  fireEvent.transitionEnd(button("B"));
  now += 400;
  click("B");
  expect(answer).not.toHaveBeenCalled();
  now += 100;
  click("B");
  expect(answer.mock.calls).toEqual([["B"]]);
});

it("a dialog arriving over a stationary card also needs its own click", () => {
  place("card");
  place("dialog");
  const change = show(["card"]);
  now += 900;
  change("card", "dialog");
  click("dialog");
  expect(answer).not.toHaveBeenCalled();
  now += 500;
  click("dialog");
  expect(answer).toHaveBeenCalledWith("dialog");
});

it("one moving button protects the row, even when another choice stays put", () => {
  place("A");
  place("B", 300);
  place("C", 50, 280);
  const row = (
    <QuestionActions id="second" key="second">
      <Button onClick={() => answer("B")}>B</Button>
      <Button onClick={() => answer("C")}>C</Button>
    </QuestionActions>
  );
  const { rerender } = render(<><QuestionActions id="first"><Button>A</Button></QuestionActions>{row}</>);
  rerender(<>{row}</>);
  place("C");
  click("B");
  expect(answer).not.toHaveBeenCalled();
});

it("a reused notice element takes the new identity and leaves ordinary notices alone", () => {
  function Notice({ id }: { id?: string }) {
    return <div {...useQuestionActions(id)}><Button onClick={() => answer(id)}>Notice</Button></div>;
  }
  place("Notice");
  const { rerender } = render(<Notice id="A" />);
  rerender(<Notice id="B" />);
  click("Notice");
  expect(answer).not.toHaveBeenCalled();
  rerender(<Notice />);
  click("Notice", 2);
  expect(answer.mock.calls).toEqual([[undefined]]);
});

it("shares one scroll listener and releases it when the last question leaves", () => {
  const start = vi.spyOn(window, "addEventListener");
  const stop = vi.spyOn(window, "removeEventListener");
  place("A");
  place("B", 300);
  const change = show(["A", "B"]);
  change("B");
  const scroll = start.mock.calls.filter(([type]) => type === "scroll");
  expect(scroll).toHaveLength(1);
  expect(stop).not.toHaveBeenCalledWith(...scroll[0]);
  change();
  expect(stop).toHaveBeenCalledWith(...scroll[0]);
});
