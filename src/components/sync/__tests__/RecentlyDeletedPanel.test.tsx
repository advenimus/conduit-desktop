import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import RecentlyDeletedPanel from "../RecentlyDeletedPanel";
import type { RecentlyDeletedItem } from "../../../types/sync";

const invoke = vi.fn<(channel: string, args?: unknown) => Promise<unknown>>();

function item(id: string, redacted: boolean): RecentlyDeletedItem {
  return { row: { tbl: 1, rowId: id }, title: `item ${id}`, entryType: "ssh", credentialType: null, diedMs: Date.now() - 60_000, deviceName: null, redacted };
}

function showList(items: readonly RecentlyDeletedItem[]): void {
  invoke.mockImplementation(async (channel) => (channel === "sync_recently_deleted" ? items : null));
  render(<RecentlyDeletedPanel />);
}

const eraseAll = () => screen.getByRole("button", { name: "Delete all permanently" });

beforeEach(() => {
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => {}), removeListener: vi.fn() };
});

afterEach(() => {
  cleanup();
  invoke.mockReset();
});

describe("RecentlyDeletedPanel", () => {
  it("disables Delete all permanently when every row is already erased", async () => {
    showList([item("a", true), item("b", true)]);
    expect(await screen.findByText("item a")).toBeInTheDocument();
    expect(eraseAll()).toBeDisabled();
  });

  it("enables it while one row can still be erased", async () => {
    showList([item("a", true), item("b", false)]);
    expect(await screen.findByText("item b")).toBeInTheDocument();
    expect(eraseAll()).toBeEnabled();
  });

  it("calls a deleted gateway RD Gateway, not Credential", async () => {
    showList([{ ...item("gw", false), entryType: "credential", credentialType: "rd_gateway" }]);
    expect(await screen.findByText(/· RD Gateway$/)).toBeInTheDocument();
    expect(screen.queryByText(/Credential/)).not.toBeInTheDocument();
  });

  it("draws a deleted gateway's chip in the gateway color, not the credential color", async () => {
    showList([{ ...item("gw", false), entryType: "credential", credentialType: "rd_gateway" }]);
    await screen.findByText("item gw");
    expect(document.querySelector(".text-entry-rdp")).not.toBeNull();
    expect(document.querySelector(".text-entry-credential")).toBeNull();
  });

  it.each([
    ["a folder", { row: { tbl: 2 as const, rowId: "f" }, entryType: null }, /^Deleted 1 minute ago$/],
    ["an erased entry", { entryType: null, redacted: true }, /^Erased permanently$/],
  ])("names no type for %s, and draws it plain", async (_, fields, detail) => {
    showList([{ ...item("a", false), ...fields }]);
    await screen.findByText("item a");
    expect(document.querySelector("[data-cv-row-detail]")?.textContent).toMatch(detail);
    expect(document.querySelector("[class*='text-entry-']")).toBeNull();
    expect(document.querySelector(".size-chip.text-ink-muted svg")).not.toBeNull();
  });

  it("disables it for an empty list", async () => {
    showList([]);
    expect(await screen.findByText("Nothing was deleted recently")).toBeInTheDocument();
    expect(eraseAll()).toBeDisabled();
  });
});
