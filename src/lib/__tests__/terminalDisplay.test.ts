import { describe, expect, it } from "vitest";
import { TerminalDisplay, WebglBudget, type WebglRenderer } from "../terminalDisplay";

class FakeWebgl implements WebglRenderer {
  disposed = false;
  private listeners: Array<() => void> = [];
  onContextLoss(listener: () => void) {
    this.listeners.push(listener);
    return { dispose: () => { this.listeners = this.listeners.filter((l) => l !== listener); } };
  }
  loseContext() {
    for (const l of [...this.listeners]) l();
  }
  dispose() {
    this.disposed = true;
  }
}

function fakeTerminal(shown: boolean, budget = new WebglBudget(4)) {
  const state = { shown, fits: 0, started: [] as FakeWebgl[] };
  const display = new TerminalDisplay({
    isShown: () => state.shown,
    fit: () => { state.fits++; },
    startWebgl: () => {
      const webgl = new FakeWebgl();
      state.started.push(webgl);
      return webgl;
    },
    budget,
  });
  const live = () => state.started.filter((w) => !w.disposed);
  const show = (on: boolean) => {
    state.shown = on;
    display.refresh();
  };
  return { state, display, live, show };
}

function tabs(count: number, budget: WebglBudget) {
  return Array.from({ length: count }, () => fakeTerminal(false, budget));
}

/** Brings one tab to the front of a pane, hiding the others, the way a tab bar does. */
function bringToFront(all: ReturnType<typeof tabs>, index: number) {
  all.forEach((tab, i) => tab.show(i === index));
}

const liveCount = (all: ReturnType<typeof tabs>) => all.flatMap((t) => t.live()).length;

describe("TerminalDisplay", () => {
  it("draws a shown terminal with WebGL and fits it to its box", () => {
    const { state, display, live } = fakeTerminal(true);
    display.refresh();
    expect(live()).toHaveLength(1);
    expect(state.fits).toBe(1);
  });

  it("never fits a hidden terminal, so a tab in the back keeps its size", () => {
    const { state, display } = fakeTerminal(false);
    display.refresh();
    display.fit();
    expect(state.fits).toBe(0);
  });

  it("starts a terminal opened in a hidden tab without WebGL", () => {
    const { display, live } = fakeTerminal(false);
    display.refresh();
    expect(live()).toHaveLength(0);
  });

  it("keeps WebGL for tabs shown recently, so switching back is quick", () => {
    const all = tabs(3, new WebglBudget(4));
    bringToFront(all, 0);
    bringToFront(all, 1);
    bringToFront(all, 0);
    expect(all[0].state.started).toHaveLength(1);
    expect(liveCount(all)).toBe(2);
  });

  it("never holds more WebGL contexts than the budget, however many tabs are open", () => {
    const all = tabs(25, new WebglBudget(4));
    for (let i = 0; i < 25; i++) {
      bringToFront(all, i);
      expect(liveCount(all)).toBeLessThanOrEqual(4);
    }
    expect(all[24].live()).toHaveLength(1);
  });

  it("gives up the context of the tab shown longest ago first", () => {
    const all = tabs(5, new WebglBudget(4));
    [0, 1, 2, 3, 0, 4].forEach((i) => bringToFront(all, i));
    expect(all[1].live()).toHaveLength(0);
    expect(all[0].live()).toHaveLength(1);
    expect(all[4].live()).toHaveLength(1);
  });

  it("never takes WebGL away from a terminal on screen", () => {
    const budget = new WebglBudget(2);
    const onScreen = [fakeTerminal(true, budget), fakeTerminal(true, budget), fakeTerminal(true, budget)];
    for (const t of onScreen) t.display.refresh();
    expect(onScreen.every((t) => t.live().length === 1)).toBe(true);
  });

  it("after a lost context keeps drawing without WebGL until the terminal is shown again", () => {
    const { state, display, live, show } = fakeTerminal(true);
    display.refresh();
    state.started[0].loseContext();
    expect(live()).toHaveLength(0);
    display.refresh();
    expect(state.started).toHaveLength(1);
    show(false);
    show(true);
    expect(live()).toHaveLength(1);
    expect(state.started).toHaveLength(2);
  });

  it("draws a terminal whose context was lost in the back with WebGL again once shown", () => {
    const { state, live, show } = fakeTerminal(true);
    show(true);
    show(false);
    state.started[0].loseContext();
    show(true);
    expect(live()).toHaveLength(1);
  });

  it("frees the budget a lost context held", () => {
    const budget = new WebglBudget(1);
    const a = fakeTerminal(true, budget);
    a.display.refresh();
    a.state.started[0].loseContext();
    a.show(false);
    const b = fakeTerminal(true, budget);
    b.display.refresh();
    expect(b.live()).toHaveLength(1);
  });

  it("draws without WebGL when the machine cannot make a WebGL context", () => {
    const fits: number[] = [];
    const display = new TerminalDisplay({
      isShown: () => true,
      fit: () => { fits.push(1); },
      startWebgl: () => { throw new Error("WebGL2 not supported"); },
      budget: new WebglBudget(4),
    });
    expect(() => display.refresh()).not.toThrow();
    expect(fits).toHaveLength(1);
  });

  it("releases WebGL and its budget when the terminal is closed", () => {
    const budget = new WebglBudget(1);
    const a = fakeTerminal(true, budget);
    a.display.refresh();
    a.display.dispose();
    expect(a.live()).toHaveLength(0);
    const b = fakeTerminal(true, budget);
    b.display.refresh();
    a.show(false);
    expect(b.live()).toHaveLength(1);
  });

  it("never starts WebGL or fits again once the terminal is closed", () => {
    const { state, display } = fakeTerminal(true);
    display.dispose();
    display.refresh();
    display.fit();
    expect(state.started).toHaveLength(0);
    expect(state.fits).toBe(0);
  });
});
