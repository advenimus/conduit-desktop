import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../lib/electron", () => ({
  invoke: vi.fn(async (cmd: string) => (cmd === "secret_ref_copy" ? true : null)),
  listenSync: vi.fn(() => () => undefined),
}));

const { useEntryStore } = await import("../../../stores/entryStore");
const { useVaultStore } = await import("../../../stores/vaultStore");
const { default: MarkdownRenderer } = await import("../MarkdownRenderer");
const { invoke } = await import("../../../lib/electron");

const ID = "11111111-2222-4333-8444-555555555555";
const secret = {
  id: ID, name: "Local admin (renamed)", entry_type: "credential", folder_id: null, parent_entry_id: "a1", sort_order: 0,
  host: null, port: null, credential_id: null, username: null, domain: null, icon: null, color: null,
  config: { embedded: { owner_id: "a1", label: "Local admin" } }, tags: [], is_favorite: false, notes: null,
  credential_type: null, created_at: "x", updated_at: "x",
};

beforeEach(() => {
  act(() => useEntryStore.setState({ entries: [], hiddenEntries: [secret as never] }));
  act(() => useVaultStore.setState({ openVaults: [{ id: "lin-A", kind: "personal", name: null, teamId: null, unlocked: true, lockedReason: null }], activeVaultId: "lin-A" }));
  vi.mocked(invoke).mockClear();
});

describe("secret chips", () => {
  it("shows the secret's current name and offers no way to show the value", () => {
    render(<MarkdownRenderer content={`Admin pw: {{secret:${ID}|Local admin}}`} />);
    expect(screen.getByText("Local admin (renamed)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Reveal/ })).not.toBeInTheDocument();
  });

  it("copies the value in the main process, which never sends it to the window", async () => {
    render(<MarkdownRenderer content={`Admin pw: {{secret:${ID}|Local admin}}`} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy Local admin (renamed)" }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("secret_ref_copy", { ref: { kind: "secret", id: ID, field: null, pending: false }, vaultId: "lin-A" }),
    );
    expect(invoke).not.toHaveBeenCalledWith("entry_get", expect.anything());
  });

  it("shows a check on Copy once the value is copied, and keeps its name", async () => {
    render(<MarkdownRenderer content={`Admin pw: {{secret:${ID}|Local admin}}`} />);
    const copy = screen.getByRole("button", { name: "Copy Local admin (renamed)" });
    expect(copy).toHaveAttribute("title", "Copy");
    expect(copy).not.toHaveClass("text-success");
    fireEvent.click(copy);
    await waitFor(() => expect(copy).toHaveClass("text-success"));
    expect(copy).toHaveAttribute("title", "Copy");
  });

  it("marks a ref whose secret is gone", () => {
    act(() => useEntryStore.setState({ hiddenEntries: [] }));
    render(<MarkdownRenderer content={`{{secret:${ID}|Old label}}`} />);
    expect(screen.getByText("Old label")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Copy/ })).not.toBeInTheDocument();
  });

  it("still renders a !!secret!! the user is typing blurred", () => {
    const { container } = render(<MarkdownRenderer content="old: !!plain!!" />);
    expect(container.querySelector(".blur-sm")?.textContent).toBe("plain");
  });

  it("shows a plain-text secret the main process hid as a token, without a value", () => {
    const { container } = render(<MarkdownRenderer content="db: [SECRET_1] and [SECRET_2]" />);
    expect(container.querySelectorAll("[data-cv-hidden-secret]")).toHaveLength(2);
    expect(container.textContent).not.toContain("[SECRET_1]");
    expect(screen.getAllByText("Unencrypted secret")).toHaveLength(2);
  });
});
