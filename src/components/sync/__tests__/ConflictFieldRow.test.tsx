import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import ConflictFieldRow from "../ConflictFieldRow";
import type { ConflictVersion, FieldConflict } from "../../../types/sync";

function version(id: string, value: string | null, extra: Partial<ConflictVersion> = {}): ConflictVersion {
  return {
    id,
    source: { kind: "device", deviceUuid: id, deviceName: id === "a" ? "MacBook" : "iPhone" },
    timeMs: 0,
    value,
    masked: false,
    provisional: id === "a",
    undecryptable: false,
    redacted: false,
    olderApp: false,
    ...extra,
  };
}

function field(reg: string, label: string, secret: boolean, keepBoth: boolean, versions: ConflictVersion[]): FieldConflict {
  return { key: { tbl: 1, rowId: "e1", reg }, label, cls: "prompt", secret, versions, staleRevert: false, keepBothOffered: keepBoth, invariantGuard: false, snoozeKey: "s" };
}

beforeEach(() => {
  window.electron = { platform: "darwin", invoke: vi.fn(), send: vi.fn(), on: vi.fn(() => () => {}), removeListener: vi.fn() };
});

afterEach(cleanup);

describe("ConflictFieldRow (spec 7.2, 7.3)", () => {
  it("shows long notes in full, so versions that differ late can be told apart", () => {
    const head = `Runbook: ${"x".repeat(130)}`;
    render(<ConflictFieldRow field={field("notes", "Notes", false, true, [version("a", `${head} restart nginx`), version("b", `${head} reboot the server`)])} itemTitle="Prod" />);
    expect(screen.getByText(`${head} restart nginx`)).toBeInTheDocument();
    expect(screen.getByText(`${head} reboot the server`)).toBeInTheDocument();
  });

  it("never points at a Keep both button that a private key does not have", () => {
    render(<ConflictFieldRow field={field("private_key", "Private key", true, false, [version("a", null, { masked: true }), version("b", null, { masked: true })])} itemTitle="Prod" />);
    expect(screen.queryByText(/Keep both/)).toBeNull();
    expect(screen.getByText(/Copy any key you still need/)).toBeInTheDocument();
  });

  it("copies a secret version in the main process and never shows it", async () => {
    vi.mocked(window.electron.invoke).mockResolvedValue({ copied: true });
    render(<ConflictFieldRow field={field("password", "Password", true, false, [version("a", null, { masked: true }), version("b", null, { masked: true })])} itemTitle="Prod" />);
    expect(screen.queryByRole("button", { name: "Show" })).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Copy" })[1]);
    await waitFor(() =>
      expect(window.electron.invoke).toHaveBeenCalledWith("sync_copy_secret", expect.objectContaining({ key: { tbl: 1, rowId: "e1", reg: "password" }, versionId: "b" })),
    );
  });

  it("labels a document by its text, not its JSON", () => {
    const doc = { ...field("config.content", "Document", false, true, [version("a", JSON.stringify("# Steps\n1. ssh in"))]) };
    const { container } = render(<ConflictFieldRow field={doc} itemTitle="Runbook" />);
    expect(container.querySelector("pre")?.textContent).toBe("# Steps\n1. ssh in");
  });

  it("marks the version in use by words on it, not by its line alone", () => {
    const { container } = render(<ConflictFieldRow field={field("host", "Host", false, false, [version("a", "10.0.0.5"), version("b", "10.0.0.9")])} itemTitle="Prod" />);
    const [inUse, other] = [...container.querySelectorAll("[data-cv-review-version]")];
    expect(inUse).toHaveTextContent("In use now");
    expect(other).not.toHaveTextContent("In use now");
  });

  it("sets what a person would type in the code font, and our own words for nothing in quiet text", () => {
    const { container } = render(<ConflictFieldRow field={field("username", "Username", false, false, [version("a", "svc-admin"), version("b", "")])} itemTitle="Prod" />);
    const [typed, empty] = [...container.querySelectorAll("[data-cv-review-value]")];
    expect(typed).toHaveClass("font-mono");
    expect(empty).toHaveTextContent("(empty)");
    expect(empty).toHaveClass("text-ink-muted");
    expect(empty).not.toHaveClass("font-mono");
  });
});
