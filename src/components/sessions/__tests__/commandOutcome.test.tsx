/** How a run of a saved command ends: what its tab says, and what the connection history keeps of it. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createConnectionHistoryRecorder } from "../../../lib/connectionHistoryRecorder";
import { useSessionStore, type Session } from "../../../stores/sessionStore";
import CommandView, { disposeCommandEntry } from "../CommandView";
import SessionStatusDot from "../SessionStatusDot";

type Listener = (payload: unknown) => void;

const RUN = "deploy";
const listeners = new Map<string, Listener>();
let started: () => void;
let ends: string[];
let stopRecorder: () => void;

const settled = () => act(async () => {});
const tab = (): Session => useSessionStore.getState().sessions.find((s) => s.id === RUN)!;
const tell = (channel: string, payload: object) => act(async () => listeners.get(channel)?.({ sessionId: RUN, ...payload }));

function dotTitle(): string | null | undefined {
  const { container, unmount } = render(<SessionStatusDot session={tab()} />);
  const title = container.firstElementChild?.getAttribute("title");
  unmount();
  return title;
}

beforeEach(async () => {
  ends = [];
  vi.stubGlobal("electron", {
    on: (channel: string, listener: Listener) => {
      listeners.set(channel, listener);
      return () => void listeners.delete(channel);
    },
    invoke: (command: string) => (command === "command_execute" ? new Promise<void>((resolve) => (started = resolve)) : Promise.resolve({})),
  });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  useSessionStore.setState({ sessions: [{ id: RUN, type: "command", title: "Deploy", status: "connecting", entryId: "e1", vaultId: "work" }] });
  let rows = 0;
  stopRecorder = createConnectionHistoryRecorder(useSessionStore, {
    historyInterruptOpen: async () => ({ interrupted: 0 }),
    historyStart: async () => ({ id: `row-${(rows += 1)}` }),
    historyEnd: async ({ id, outcome }) => void ends.push(`${id} ${outcome}`),
  });
  render(<CommandView sessionId={RUN} entryId="e1" isActive={false} />);
  await settled();
});

afterEach(() => {
  stopRecorder();
  cleanup();
  disposeCommandEntry(RUN);
  listeners.clear();
  useSessionStore.setState({ sessions: [] });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a run of a saved command", () => {
  it("that only starts another program, so its end is told before its start, is not kept as a failed connection", async () => {
    await tell("command:exit", { exitCode: 0, status: "exited" });
    await act(async () => started());
    expect(tab().status).toBe("disconnected");
    expect(dotTitle()).toBe("Finished");
    expect(ends).toEqual(["row-1 closed"]);
  });

  it("that the person stops has no error", async () => {
    await act(async () => started());
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await tell("command:exit", { exitCode: -1, status: "exited" });
    expect(tab().error).toBeNull();
    expect(screen.getByText("Stopped")).toBeInTheDocument();
    expect(dotTitle()).toBe("Finished");
    expect(ends).toEqual(["row-1 closed"]);
  });

  it("that fails by itself says so, also right after a stopped one", async () => {
    await act(async () => started());
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await tell("command:exit", { exitCode: -1, status: "exited" });
    fireEvent.click(screen.getByRole("button", { name: "Re-run" }));
    await act(async () => started());
    await tell("command:exit", { exitCode: 3, status: "exited" });
    expect(screen.getByText("Exited (3)")).toBeInTheDocument();
    expect(dotTitle()).toBe("Disconnected: Exited (3)");
    expect(ends).toEqual(["row-1 closed", "row-2 dropped"]);
  });

  it("that could not start is a failed one", async () => {
    await tell("command:error", { error: "no such file" });
    expect(dotTitle()).toBe("Disconnected: no such file");
    expect(ends).toEqual(["row-1 failed"]);
  });
});
