import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { act } from "react";

vi.mock("../../stores/needsYouStore", () => ({ useNeedsYouFeed: vi.fn() }));

import { paneReport, useMenuReport } from "../useMenuReport";
import { CHATS_PANE_WIDTH, useShellStore } from "../../stores/shellStore";

const send = vi.fn();

beforeEach(() => {
  send.mockReset();
  (window as unknown as { electron: unknown }).electron = { send };
  useShellStore.setState({ chatsOpen: true, vaultsOpen: true, railView: "chats", vaultWidth: 288, viewportWidth: 2000 });
});

describe("which panes the menu is told are shown", () => {
  it("both when the window is wide and both are open", () => {
    expect(paneReport(useShellStore.getState())).toEqual({ chatsShown: true, vaultsShown: true });
  });

  it("only the one that is open", () => {
    useShellStore.setState({ chatsOpen: false });
    expect(paneReport(useShellStore.getState())).toEqual({ chatsShown: false, vaultsShown: true });
  });

  it("only the view the shared rail shows in a narrow window", () => {
    useShellStore.setState({ viewportWidth: CHATS_PANE_WIDTH + 288 + 100, railView: "vaults" });
    expect(paneReport(useShellStore.getState())).toEqual({ chatsShown: false, vaultsShown: true });
    useShellStore.setState({ railView: "chats" });
    expect(paneReport(useShellStore.getState())).toEqual({ chatsShown: true, vaultsShown: false });
  });
});

describe("reporting to the menu", () => {
  it("sends the panes at once and again only when they change", () => {
    renderHook(() => useMenuReport());
    expect(send).toHaveBeenCalledWith("menu_report", { chatsShown: true, vaultsShown: true });
    act(() => useShellStore.setState({ vaultWidth: 300 }));
    expect(send).toHaveBeenCalledTimes(1);
    act(() => useShellStore.setState({ chatsOpen: false }));
    expect(send).toHaveBeenLastCalledWith("menu_report", { chatsShown: false, vaultsShown: true });
    expect(send).toHaveBeenCalledTimes(2);
  });
});
