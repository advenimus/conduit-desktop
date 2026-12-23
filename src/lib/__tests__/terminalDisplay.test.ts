import { afterEach, describe, expect, it, vi } from "vitest";
import { TerminalDisplay, WebglBudget, type WebglRenderer } from "../terminalDisplay";

class FakeWebgl implements WebglRenderer {
  disposed = false;
  dropped = false;
  private listeners: Array<() => void> = [];
  onContextLoss(listener: () => void) {
    this.listeners.push(listener);
    return { dispose: () => { this.listeners = this.listeners.filter((l) => l !== listener); } };
  }
  loseContext() {
    for (const l of [...this.listeners]) l();
  }
  dropContext() {
    this.dropped = true;
  }
  dispose() {
    this.disposed = true;
  }
}

function fakeTerminal(shown: boolean, budget = new WebglBudget(4)) {
  const state = { shown, opens: 0, fits: 0, inBox: false, unparks: 0, attempts: 0, webgl: true, started: [] as FakeWebgl[] };
  const display = new TerminalDisplay({
    isShown: () => state.shown,
    open: () => { state.opens++; state.inBox = true; },
    park: () => { state.inBox = false; },
    unpark: () => { state.inBox = true; state.unparks++; },
    fit: () => { state.fits += state.inBox ? 1 : 0; },
    startWebgl: () => {
      state.attempts++;
      if (!state.webgl) throw new Error("WebGL2 not supported");
      const webgl = new FakeWebgl();
      state.started.push(webgl);
      return webgl;
    },
    budget,
  });
  const live = () => state.started.filter((w) => !w.disposed && !w.dropped);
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

afterEach(() => vi.restoreAllMocks());

describe("TerminalDisplay", () => {
  it("attaches a terminal to the page only when its box is first shown, and only once", () => {
    const { state, display, show } = fakeTerminal(false);
    display.refresh();
    display.fit();
    expect(state.opens).toBe(0);
    show(true);
    expect(state.opens).toBe(1);
    show(false);
    show(true);
    expect(state.opens).toBe(1);
  });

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

  it("never holds more WebGL contexts than its limit, however many tabs are open", () => {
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

  it("keeps the idle renderer of a hidden terminal that gives up its context, and replaces it once shown", () => {
    const all = tabs(2, new WebglBudget(1));
    bringToFront(all, 0);
    bringToFront(all, 1);
    const [idle] = all[0].state.started;
    expect(all[0].live()).toHaveLength(0);
    expect(idle.disposed).toBe(false);
    bringToFront(all, 0);
    expect(idle.disposed).toBe(true);
    expect(all[0].live()).toHaveLength(1);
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

  it("changes nothing when the browser takes a hidden terminal's context, until the terminal is shown", () => {
    const { state, live, show } = fakeTerminal(true);
    show(true);
    show(false);
    const [lost] = state.started;
    lost.loseContext();
    expect(lost.disposed).toBe(false);
    expect(state.started).toHaveLength(1);
    show(true);
    expect(lost.disposed).toBe(true);
    expect(live()).toHaveLength(1);
  });

  it("ignores the late report of a context it gave up itself, so the terminal comes back with WebGL", () => {
    const budget = new WebglBudget(1);
    const back = fakeTerminal(true, budget);
    const front = fakeTerminal(false, budget);
    back.display.refresh();
    back.state.shown = false;
    front.show(true);
    // On screen again, but its box's change has not been reported yet.
    front.show(false);
    back.state.shown = true;
    back.state.started[0].loseContext();
    back.display.refresh();
    expect(back.live()).toHaveLength(1);
  });

  it("frees the place a lost context held", () => {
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
      open: () => {},
      park: () => {},
      unpark: () => {},
      fit: () => { fits.push(1); },
      startWebgl: () => { throw new Error("WebGL2 not supported"); },
      budget: new WebglBudget(4),
    });
    expect(() => display.refresh()).not.toThrow();
    expect(fits).toHaveLength(1);
  });

  it("takes a hidden terminal without WebGL out of its box, and puts it back before fitting it", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { state, show } = fakeTerminal(false);
    state.webgl = false;
    show(true);
    expect(state).toMatchObject({ inBox: true, fits: 1 });
    show(false);
    expect(state.inBox).toBe(false);
    show(true);
    expect(state).toMatchObject({ inBox: true, fits: 2, opens: 1 });
  });

  it("puts a terminal back in its box when it is fitted before its box's change is reported", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { state, display, show } = fakeTerminal(false);
    state.webgl = false;
    show(true);
    show(false);
    state.shown = true;
    display.fit();
    expect(state).toMatchObject({ inBox: true, fits: 2 });
  });

  it("takes a terminal that lost its context on screen out of its box once hidden, and draws it with WebGL again once shown", () => {
    const { state, live, show } = fakeTerminal(false);
    show(true);
    state.started[0].loseContext();
    show(false);
    expect(state.inBox).toBe(false);
    show(true);
    expect(state.inBox).toBe(true);
    expect(live()).toHaveLength(1);
  });

  it("leaves a hidden terminal with an idle renderer in its box", () => {
    const all = tabs(2, new WebglBudget(1));
    bringToFront(all, 0);
    bringToFront(all, 1);
    all[0].display.refresh();
    expect(all[0].live()).toHaveLength(0);
    expect(all[0].state.inBox).toBe(true);
  });

  it("releases WebGL and gives its place back when the terminal is closed", () => {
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

  it("never fits a terminal that was shown and is hidden now", () => {
    const { state, display, show } = fakeTerminal(false);
    show(true);
    show(false);
    display.fit();
    expect(state.fits).toBe(1);
  });

  it("starts no WebGL before the terminal is attached", () => {
    const { state, display } = fakeTerminal(true);
    display.showOrHide();
    expect(state).toMatchObject({ attempts: 0, opens: 0 });
  });

  it("moves a terminal only when it was taken out of its box", () => {
    const { state, display, show } = fakeTerminal(false);
    show(true);
    display.fit();
    display.showOrHide();
    expect(state.unparks).toBe(0);
  });

  it("takes a hidden terminal without WebGL out of its box every time", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { state, show } = fakeTerminal(false);
    state.webgl = false;
    [true, false, true, false].forEach(show);
    expect(state.inBox).toBe(false);
  });

  it("tries a WebGL that cannot start once each time the terminal comes on screen", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { state, display, show } = fakeTerminal(false);
    state.webgl = false;
    show(true);
    display.refresh();
    display.refresh();
    expect(state.attempts).toBe(1);
  });

  it("keeps the renderer that replaced a lost one, and drops it when its context is lost too", () => {
    const { state, display, live, show } = fakeTerminal(false);
    show(true);
    state.started[0].loseContext();
    show(false);
    show(true);
    display.refresh();
    expect(state.started).toHaveLength(2);
    state.started[1].loseContext();
    expect(live()).toHaveLength(0);
  });

  it("is not disturbed by a late report from a renderer it has replaced", () => {
    const all = tabs(2, new WebglBudget(1));
    [0, 1, 0].forEach((i) => bringToFront(all, i));
    all[0].state.started[0].loseContext();
    expect(all[0].live()).toHaveLength(1);
  });

  it("keeps as many hidden renderers as the limit allows", () => {
    const all = tabs(3, new WebglBudget(3));
    [0, 1, 2].forEach((i) => bringToFront(all, i));
    expect(liveCount(all)).toBe(3);
  });

  it("counts no place for a terminal on screen that lost its context", () => {
    const budget = new WebglBudget(2);
    const lost = fakeTerminal(false, budget);
    lost.show(true);
    lost.state.started[0].loseContext();
    const [back, front] = tabs(2, budget);
    back.show(true);
    back.show(false);
    front.show(true);
    expect(back.live()).toHaveLength(1);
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
