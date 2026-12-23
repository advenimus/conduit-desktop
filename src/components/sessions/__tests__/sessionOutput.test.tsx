// Open session views over a fake window bridge that counts what Electron copies: a message is copied
// once for each listener on its channel, whichever session it is for.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CommandView, { disposeCommandEntry } from "../CommandView";
import RdpView from "../RdpView";
import TerminalView, { disposeTerminalEntry, terminalScreenLines } from "../TerminalView";
import VncView from "../VncView";

type Listener = (payload: unknown) => void;

const SESSIONS = ["s1", "s2", "s3"];

const bridge = {
  listeners: new Map<string, Set<Listener>>(),
  calls: [] as string[],
  on(channel: string, listener: Listener): () => void {
    bridge.calls.push(`listen ${channel}`);
    const own = bridge.listeners.get(channel) ?? new Set<Listener>();
    bridge.listeners.set(channel, own.add(listener));
    return () => void own.delete(listener);
  },
  invoke: vi.fn(async (command: string): Promise<unknown> => {
    bridge.calls.push(command);
    return {};
  }),
};

const listenersOn = (channel: string): number => bridge.listeners.get(channel)?.size ?? 0;
const send = (channel: string, payload: unknown) => act(async () => [...(bridge.listeners.get(channel) ?? [])].forEach((l) => l(payload)));
const settled = () => act(async () => {});

/** The session whose canvas each picture was drawn into, in order. */
const drawnInto: (string | undefined)[] = [];

function fakeCanvas(): void {
  vi.stubGlobal("ImageData", class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    const session = this.closest<HTMLElement>("[data-test-session]")?.dataset.testSession;
    return { putImageData: () => drawnInto.push(session) } as unknown as CanvasRenderingContext2D;
  } as never);
}

const picture = (sessionId: string) => ({ sessionId, width: 2, height: 2, regions: [{ x: 0, y: 0, width: 2, height: 2, data: new Uint8Array(16) }] });

beforeEach(() => {
  bridge.listeners.clear();
  bridge.calls.length = 0;
  bridge.invoke.mockClear();
  drawnInto.length = 0;
  vi.stubGlobal("electron", bridge);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  SESSIONS.forEach(disposeTerminalEntry);
  SESSIONS.forEach(disposeCommandEntry);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the output of open terminals", () => {
  const views = (ids: string[]) => <>{ids.map((id) => <TerminalView key={id} sessionId={id} isActive={false} />)}</>;
  const open = () => render(views(SESSIONS));

  it("reaches the one view it is for, through one listener", async () => {
    open();
    await settled();
    expect(listenersOn("terminal:data")).toBe(1);
    await send("terminal:data", { sessionId: "s2", data: "deploy done" });
    await vi.waitFor(() => expect(terminalScreenLines("s2", 1)).toEqual(["deploy done"]));
    expect(terminalScreenLines("s1", 1)).toEqual([]);
    expect(terminalScreenLines("s3", 1)).toEqual([]);
  });

  it("is listened for before the shell is told to start", async () => {
    open();
    await settled();
    const order = bridge.calls.filter((call) => call === "listen terminal:data" || call === "terminal_start");
    expect(order).toEqual(["listen terminal:data", "terminal_start", "terminal_start", "terminal_start"]);
  });

  it("still reaches the views that stay when one closes, and is let go with the last", async () => {
    const view = open();
    await settled();
    view.rerender(views(["s2", "s3"]));
    expect(bridge.calls.filter((call) => call === "listen terminal:data")).toHaveLength(1);
    await send("terminal:data", { sessionId: "s2", data: "still here" });
    await vi.waitFor(() => expect(terminalScreenLines("s2", 1)).toEqual(["still here"]));
    view.unmount();
    expect(listenersOn("terminal:data")).toBe(0);
  });

  it("reaches a view opened again after all were closed", async () => {
    open().unmount();
    open();
    await settled();
    expect(listenersOn("terminal:data")).toBe(1);
    await send("terminal:data", { sessionId: "s1", data: "back" });
    await vi.waitFor(() => expect(terminalScreenLines("s1", 1)).toEqual(["back"]));
  });
});

describe("the output of open commands", () => {
  const open = () => render(<>{SESSIONS.map((id) => <CommandView key={id} sessionId={id} entryId="e1" isActive={false} />)}</>);

  it("reaches the one view it is for, through one listener for each kind", async () => {
    const { container } = open();
    await settled();
    expect(["command:data", "command:exit", "command:error"].map(listenersOn)).toEqual([1, 1, 1]);
    await send("command:exit", { sessionId: "s2", exitCode: 3, status: "exited" });
    await send("command:error", { sessionId: "s3", error: "no route" });
    const states = [...container.children].map((view) => /Running|Exited \(\d+\)|Error/.exec(view.textContent ?? "")?.[0]);
    expect(states).toEqual(["Running", "Exited (3)", "Error"]);
  });
});

describe("the pictures of open remote desktops", () => {
  beforeEach(fakeCanvas);

  it("reach the one RDP view they are for, through one listener for each kind", async () => {
    render(<>{SESSIONS.map((id) => <div key={id} data-test-session={id}><RdpView sessionId={id} width={2} height={2} isActive={false} /></div>)}</>);
    await settled();
    expect(["rdp:frame", "rdp:status", "rdp:resize", "rdp:cursor"].map(listenersOn)).toEqual([1, 1, 1, 1]);
    await send("rdp:frame", picture("s2"));
    expect(drawnInto).toEqual(["s2"]);
  });

  it("reach the one VNC view they are for, through one listener", async () => {
    render(<>{SESSIONS.map((id) => <div key={id} data-test-session={id}><VncView sessionId={id} isActive={false} /></div>)}</>);
    await settled();
    expect(listenersOn("vnc:frame")).toBe(1);
    await send("vnc:frame", picture("s3"));
    expect(drawnInto).toEqual(["s3"]);
  });
});
