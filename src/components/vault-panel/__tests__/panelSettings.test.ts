import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { preloadPanelSettings, resetPanelSettings, setAddressOnRight, useAddressOnRight } from "../panelSettings";

const saved = new Map<string, unknown>();
const invoke = vi.fn();

/** A new start of the app: what was in memory is gone, what was saved stays. */
async function start() {
  resetPanelSettings();
  preloadPanelSettings();
  await act(async () => undefined);
  return renderHook(() => useAddressOnRight()).result;
}

beforeEach(() => {
  saved.clear();
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string, args: { key: string; value?: unknown }) => {
    if (channel === "ui_state_set") saved.set(args.key, JSON.parse(JSON.stringify(args.value)));
    return saved.get(args.key) ?? null;
  });
  Object.assign(window, { electron: { invoke, on: () => () => undefined } });
  resetPanelSettings();
});

afterEach(() => {
  resetPanelSettings();
  vi.restoreAllMocks();
});

describe("Address on the right", () => {
  it("is on for a person who never chose", async () => {
    expect((await start()).current).toBe(true);
  });

  it("shows no address before the saved choice is read, in either case", async () => {
    let answer: (value: unknown) => void = () => undefined;
    invoke.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { result } = renderHook(() => useAddressOnRight());
    expect(result.current).toBe(false);
    preloadPanelSettings();
    expect(result.current).toBe(false);
    await act(async () => answer(null));
    expect(result.current).toBe(true);
  });

  it("keeps a choice over a restart, both ways", async () => {
    const before = await start();
    act(() => setAddressOnRight(false));
    expect(before.current).toBe(false);
    expect((await start()).current).toBe(false);
    act(() => setAddressOnRight(true));
    expect((await start()).current).toBe(true);
  });

  it("goes by a choice made while the saved one was still being read", async () => {
    let answer: (value: unknown) => void = () => undefined;
    invoke.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const { result } = renderHook(() => useAddressOnRight());
    preloadPanelSettings();
    act(() => setAddressOnRight(false));
    await act(async () => answer({ version: 1, addressOnRight: true }));
    expect(result.current).toBe(false);
  });

  it.each([["words"], [7], [[]], [{}], [{ addressOnRight: "no" }], [{ addressOnRight: null }]])("takes the default for the bad saved value %j", async (bad) => {
    saved.set("vault-panel", bad);
    expect((await start()).current).toBe(true);
  });

  it("stays hidden when the choice cannot be read, says so, and stays hidden over a restart too", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    invoke.mockRejectedValueOnce(new Error("boom"));
    expect((await start()).current).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("addresses"), expect.any(Error));
    expect((await start()).current).toBe(false);
  });

  it("goes by a choice made while the saved one was read and failed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let fail: (err: Error) => void = () => undefined;
    invoke.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    const { result } = renderHook(() => useAddressOnRight());
    preloadPanelSettings();
    act(() => setAddressOnRight(true));
    await act(async () => fail(new Error("boom")));
    expect(result.current).toBe(true);
  });

  it("can still be turned on after the choice could not be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    invoke.mockRejectedValueOnce(new Error("boom"));
    const result = await start();
    act(() => setAddressOnRight(true));
    expect(result.current).toBe(true);
  });

  it("is read once, however often it is asked for", () => {
    preloadPanelSettings();
    preloadPanelSettings();
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
