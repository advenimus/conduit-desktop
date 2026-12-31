import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import PickerCredentialList from "../PickerCredentialList";
import { META, inVault, stubScrollIntoView } from "./fixtures";
import type { PickerCredential } from "../pickerCredential";

const WORK_LOGINS = inVault(META, "L-work", "Work");

stubScrollIntoView();

afterEach(cleanup);

function mount(credentials: PickerCredential[] = WORK_LOGINS) {
  const onSelect = vi.fn();
  const view = render(<PickerCredentialList credentials={credentials} onSelect={onSelect} />);
  return { onSelect, ...view };
}

function rows(): HTMLButtonElement[] {
  return screen.getAllByRole("button") as HTMLButtonElement[];
}

describe("PickerCredentialList", () => {
  it("focuses the search field, a TextInput with today's placeholder and no added clear button", () => {
    mount();
    const search = screen.getByPlaceholderText("Search credentials...");
    expect(search).toHaveFocus();
    expect(search).toHaveClass("h-control", "bg-input");
    fireEvent.change(search, { target: { value: "dom" } });
    expect(screen.queryByRole("button", { name: /clear/i })).toBeNull();
  });

  it("renders each credential as a ListRow button with today's texts", () => {
    mount();
    expect(rows().map((r) => r.textContent)).toEqual([
      "Domain Adminadmin·ACME#prod#ad#tier0Work",
      "Deploy KeydeploySSH keyWork",
      "Lab BoxWork",
    ]);
    const [admin, deploy, lab] = rows();
    expect(admin).toHaveAttribute("type", "button");
    expect(admin).not.toHaveTextContent("#extra");
    expect(within(deploy).getByText("SSH key").tagName).toBe("SPAN");
    expect(admin).toHaveClass("h-row-2line");
    expect(deploy).toHaveClass("h-row-2line");
    expect(lab).toHaveClass("min-h-row-lg");
    for (const row of rows()) expect(row.querySelector(".text-entry-credential, .text-entry-sshkey")).not.toBeNull();
  });

  it("does not spread the hyphens of a user name or a vault name as it does digits", () => {
    mount(inVault([{ ...META[0], username: "svc-admin" }], "L-acme", "acme-prod"));
    expect(screen.getByText("svc-admin").closest(".tabular-nums")).toBeNull();
    expect(screen.getByText("acme-prod")).toHaveClass("normal-nums");
  });

  it("marks the keyboard selection with data-selected and moves it with the arrows", () => {
    const { onSelect } = mount();
    const search = screen.getByPlaceholderText("Search credentials...");
    expect(rows()[0]).toHaveAttribute("data-selected");
    expect(rows()[0]).toHaveClass("bg-selected");
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(rows()[0]).not.toHaveAttribute("data-selected");
    expect(rows()[1]).toHaveAttribute("data-selected");
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith("c2", "L-work");
    fireEvent.mouseEnter(rows()[2]);
    expect(rows()[2]).toHaveAttribute("data-selected");
    fireEvent.click(rows()[0]);
    expect(onSelect).toHaveBeenLastCalledWith("c1", "L-work");
  });

  it("filters by name, username, domain and tag, and shows the empty texts", () => {
    mount();
    const search = screen.getByPlaceholderText("Search credentials...");
    fireEvent.change(search, { target: { value: "tier0" } });
    expect(rows().map((r) => r.textContent?.startsWith("Domain Admin"))).toEqual([true]);
    fireEvent.change(search, { target: { value: "zzz" } });
    expect(screen.getByText("No matches")).toBeInTheDocument();
    cleanup();
    mount([]);
    expect(screen.getByText("No credentials")).toBeInTheDocument();
  });

  it("names each login's vault, and search matches the vault name", () => {
    const lab = { ...META[2], id: "x1", name: "Lab Router" };
    mount([...WORK_LOGINS, ...inVault([lab], "L-home", "Home lab")]);
    expect([...document.querySelectorAll("[data-cv-picker-vault]")].map((e) => e.textContent)).toEqual(["Work", "Work", "Work", "Home lab"]);
    const search = screen.getByPlaceholderText("Search credentials...");
    fireEvent.change(search, { target: { value: "home lab" } });
    expect(rows().map((r) => r.textContent)).toEqual(["Lab RouterHome lab"]);
    fireEvent.change(search, { target: { value: "work" } });
    expect(rows()).toHaveLength(3);
  });

  it("selects a login with the id of the vault it is in, even when two vaults hold the same id", () => {
    const { onSelect } = mount([...inVault([META[0]], "L-work", "Work"), ...inVault([META[0]], "L-home", "Home")]);
    expect(rows()).toHaveLength(2);
    fireEvent.click(rows()[1]);
    expect(onSelect).toHaveBeenLastCalledWith("c1", "L-home");
    fireEvent.keyDown(screen.getByPlaceholderText("Search credentials..."), { key: "Enter" });
    expect(onSelect).toHaveBeenLastCalledWith("c1", "L-work");
  });

  it("carries no legacy accent or palette classes", () => {
    const { container } = mount();
    expect(container.innerHTML).not.toMatch(/conduit-\d|text-\[10px\]|uppercase|hover:bg-well/);
  });
});
