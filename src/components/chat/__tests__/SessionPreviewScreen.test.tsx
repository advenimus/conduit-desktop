// A session card follows a remote desktop whose own tab is in the back, about once a second.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PREVIEW_INTERVAL_MS } from "../../../lib/sessionPreview";

vi.mock("../../sessions/TerminalView", () => ({ terminalPicture: () => null }));
const { default: SessionPreview } = await import("../SessionPreview");

let screenChanged = false;
/** What the main process last drew into the session's canvas, and what the card drew from it. */
let onCanvas = "first";
const drawn: string[] = [];
const asked: unknown[][] = [];

const bridge = {
  on: () => () => undefined,
  invoke: async (...call: unknown[]) => {
    asked.push(call);
    if (!screenChanged) return false;
    screenChanged = false;
    onCanvas = "new";
    return true;
  },
};

beforeEach(() => {
  vi.useFakeTimers();
  drawn.length = 0;
  asked.length = 0;
  screenChanged = false;
  onCanvas = "first";
  vi.stubGlobal("electron", bridge);
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(320);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(132);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: () => drawn.push(onCanvas) } as unknown as CanvasRenderingContext2D as never);
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(PREVIEW_INTERVAL_MS); });

function openView(sessionId: string): void {
  const canvas = document.createElement("canvas");
  canvas.dataset.cvSessionScreen = sessionId;
  document.body.append(canvas);
}

describe.each(["rdp", "vnc"])("a session card's %s picture", (protocol) => {
  it("asks once a tick, and shows a new picture as soon as one was sent", async () => {
    openView("s1");
    await act(async () => void render(<SessionPreview sessionId="s1" connectionType={protocol} />));
    expect(asked).toEqual([[`${protocol}_card_picture`, { sessionId: "s1" }]]);
    expect(drawn).toEqual(["first"]);

    screenChanged = true;
    await tick();
    expect(asked).toHaveLength(2);
    expect(drawn[drawn.length - 1]).toBe("new");
  });

  it("does not ask for a picture while there is no view to draw it", async () => {
    await act(async () => void render(<SessionPreview sessionId="s1" connectionType={protocol} />));
    await tick();
    expect(asked).toEqual([]);
  });
});
