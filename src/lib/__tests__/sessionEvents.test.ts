import { beforeEach, describe, expect, it, vi } from "vitest";
import { onSessionEvent } from "../sessionEvents";

const main = vi.hoisted(() => ({ send: (_payload: unknown) => {}, stopped: 0 }));

vi.mock("../electron", () => ({
  listenSync: (_name: string, listener: (event: { payload: unknown }) => void) => {
    main.send = (payload) => listener({ payload });
    return () => {
      main.stopped += 1;
      main.send = () => {};
    };
  },
}));

beforeEach(() => {
  main.stopped = 0;
});

describe("messages of one session", () => {
  it("still reach the views of a session when one of them stops listening", () => {
    const first = vi.fn();
    const second = vi.fn();
    const elsewhere = vi.fn();
    const offFirst = onSessionEvent("data", "a", first);
    const offSecond = onSessionEvent("data", "a", second);
    const offElsewhere = onSessionEvent("data", "b", elsewhere);
    offFirst();
    main.send({ sessionId: "a" });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    expect(elsewhere).not.toHaveBeenCalled();
    offSecond();
    offElsewhere();
    expect(main.stopped).toBe(1);
  });

  it("arrive again for a view that listens after all the others have left", () => {
    onSessionEvent("exit", "a", vi.fn())();
    const later = vi.fn();
    const off = onSessionEvent("exit", "a", later);
    main.send({ sessionId: "a" });
    expect(later).toHaveBeenCalledTimes(1);
    off();
  });
});
