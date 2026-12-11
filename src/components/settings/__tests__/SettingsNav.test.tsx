import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import SettingsNav from "../SettingsNav";

const TOP_LEVEL = ["General", "Appearance", "Chats and agents", "Agent activity", "Vaults", "All vaults", "Security", "Backup", "Sync", "Sessions", "Phone app", "Paired phones", "Team", "Account"];

function nav(): HTMLElement {
  const el = document.querySelector<HTMLElement>("[data-cv-settings-nav]");
  if (!el) throw new Error("no settings nav");
  return el;
}

describe("SettingsNav on NavList (spec 3.12, 4.7, B2)", () => {
  it("keeps w-52, carries the harness hook and lists today's rows with Vaults open and Sessions closed", () => {
    render(<SettingsNav activeTab="general" onTabChange={vi.fn()} />);
    expect(nav().className).toContain("w-52");
    expect(nav()).not.toHaveAttribute("aria-label");
    expect(within(nav()).getAllByRole("button").map((b) => b.textContent)).toEqual(TOP_LEVEL);
    expect(within(nav()).getByRole("button", { name: "Sessions" })).toHaveAttribute("aria-expanded", "false");
    expect(within(nav()).getByRole("button", { name: "Vaults" })).toHaveAttribute("aria-expanded", "true");
  });

  it("selects the Vaults pages by their ids: All vaults is vaults, the others keep security, backup and sync", () => {
    const onTabChange = vi.fn();
    render(<SettingsNav activeTab="general" onTabChange={onTabChange} />);
    for (const [label, id] of [["All vaults", "vaults"], ["Security", "security"], ["Backup", "backup"], ["Sync", "sync"]] as const) {
      fireEvent.click(within(nav()).getByRole("button", { name: label }));
      expect(onTabChange).toHaveBeenLastCalledWith(id);
    }
  });

  it("opens the Sessions group in place, then selects a child", () => {
    const onTabChange = vi.fn();
    const { rerender } = render(<SettingsNav activeTab="general" onTabChange={onTabChange} />);
    fireEvent.click(within(nav()).getByRole("button", { name: "Sessions" }));
    const labels = within(nav()).getAllByRole("button").map((b) => b.textContent);
    expect(labels.slice(9, 15)).toEqual(["Sessions", "Terminal", "SSH", "RDP", "VNC", "Web"]);
    expect(onTabChange).not.toHaveBeenCalled();

    fireEvent.click(within(nav()).getByRole("button", { name: "RDP" }));
    expect(onTabChange).toHaveBeenCalledWith("sessions/rdp");
    rerender(<SettingsNav activeTab="sessions/rdp" onTabChange={onTabChange} />);
    const rdp = within(nav()).getByRole("button", { name: "RDP" });
    expect(rdp).toHaveAttribute("data-selected");
    expect(rdp).toHaveAttribute("aria-current", "page");
    expect(rdp.className).toContain("bg-selected");
  });

  it("maps Chats and agents to its ai/agent tab and marks only the current row", () => {
    const onTabChange = vi.fn();
    render(<SettingsNav activeTab="backup" onTabChange={onTabChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Chats and agents" }));
    expect(onTabChange).toHaveBeenCalledWith("ai/agent");
    expect(nav().querySelectorAll("[data-selected]")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Backup" })).toHaveAttribute("data-selected");
  });
});
