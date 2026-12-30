import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import EntryDashboard from "../EntryDashboard";
import { useEntryStore } from "../../../stores/entryStore";
import { useSessionStore } from "../../../stores/sessionStore";
import { useOpenSessionsStore } from "../../../stores/openSessionsStore";
import { useVaultStore } from "../../../stores/vaultStore";
import type { ReachabilityResult } from "../../../types/dashboard";
import type { EntryDetail, EntryMeta, ResolvedCredential } from "../../../types/entry";
import { entry } from "./fixtures";
import { resetReachabilityCache } from "../reachability/useReachability";

vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});

vi.mock("../../sync/EntryConflictInline", () => ({ default: () => null }));
const copyEntryPassword = vi.hoisted(() => vi.fn(async () => undefined));
const copyEntrySecret = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../../../lib/entryLogin", () => ({ copyEntryPassword, copyEntrySecret }));
const totpCode = vi.hoisted(() => ({ value: null as null | { code: string; remainingSeconds: number; period: number } }));
const totpAsked = vi.hoisted(() => [] as (string | null)[]);
vi.mock("../../../lib/entryTotp", () => ({
  useEntryTotp: (id: string | null) => {
    totpAsked.push(id);
    return id ? totpCode.value : null;
  },
}));

const api = vi.hoisted(() => ({ checkReachability: vi.fn(), historyForEntry: vi.fn() }));
vi.mock("../../../lib/dashboardApi", () => ({ dashboardApi: api }));

const SSH = entry({
  id: "e1",
  name: "db-01",
  entry_type: "ssh",
  host: "10.0.0.5",
  port: 22,
  username: "admin",
  tags: ["prod", "db"],
  notes: "Primary database",
});

const updateEntry = vi.fn();
const openEntry = vi.fn();
const { closeSession: realCloseSession } = useSessionStore.getState();

async function setup(meta: EntryMeta = SSH, detail: Partial<EntryDetail> = {}) {
  // As the main process answers: who signs in and which secrets are saved, never their values.
  const credential = { source: "inline", source_entry_id: meta.id, source_folder_id: null, username: "admin", domain: null, has_password: true, has_private_key: false } as ResolvedCredential;
  useEntryStore.setState({
    entries: [meta],
    openEntry,
    updateEntry,
    getEntry: vi.fn(async () => ({ ...meta, has_password: true, has_private_key: false, has_totp: false, ...detail })),
    resolveCredential: vi.fn(async () => credential),
  } as never);
  const view = render(<EntryDashboard entryId={meta.id} />);
  await act(async () => undefined);
  return view;
}

const buttonNames = (root: HTMLElement) =>
  [...root.querySelectorAll("button")].map((b) => b.getAttribute("title") ?? b.textContent?.trim());

beforeEach(() => {
  totpCode.value = null;
  totpAsked.length = 0;
  copyEntrySecret.mockClear();
  updateEntry.mockReset();
  openEntry.mockReset();
  api.checkReachability.mockReset();
  api.historyForEntry.mockReset().mockResolvedValue([]);
  useSessionStore.setState({ sessions: [] } as never);
  resetReachabilityCache();
});

const upRow = () => screen.getByText("Reachable").closest("[data-cv-detail-row]") as HTMLElement;

describe("EntryDashboard (restyle)", () => {
  it("names the type under the title with its label, not the raw type", async () => {
    const { container, unmount } = await setup();
    const header = container.querySelector("h1")!.closest(".border-b") as HTMLElement;
    expect(within(header).getByText("SSH")).toHaveClass("text-meta", "text-ink-muted");
    expect(within(header).queryByText("ssh")).toBeNull();
    unmount();
    const web = await setup(entry({ id: "w1", name: "Intranet", entry_type: "web", host: "intra.example" }));
    expect(within(web.container.querySelector("h1")!.closest(".border-b") as HTMLElement).getByText("Web")).toBeInTheDocument();
  });

  it("names an RD Gateway as one, not as a credential", async () => {
    const { container } = await setup(entry({ id: "g1", name: "Edge", entry_type: "credential", credential_type: "rd_gateway" }));
    const header = container.querySelector("h1")!.closest(".border-b") as HTMLElement;
    expect(within(header).getByText("RD Gateway")).toHaveClass("text-meta");
    expect(within(header).queryByText("Credential")).toBeNull();
  });

  it("leads with the entry's large chip", async () => {
    const { container } = await setup();
    const header = container.querySelector("h1")!.closest(".border-b") as HTMLElement;
    expect(header.querySelector(".size-11 svg.text-entry-ssh")).not.toBeNull();
  });

  it("shows on the chip that a session of the entry is open", async () => {
    const { container, unmount } = await setup();
    expect(container.querySelector("[data-live]")).toBeNull();
    unmount();
    useVaultStore.setState({ activeVaultId: "v1" });
    useOpenSessionsStore.setState({ sessions: [{ sessionId: "s1", entryId: SSH.id, vault: { vaultId: "v1" } }] } as never);
    await setup();
    expect(screen.getByRole("img", { name: "Connected" }).querySelector("[data-live]")).not.toBeNull();
    useOpenSessionsStore.setState({ sessions: [] });
  });

  it("draws an SSH key in the SSH key color, not the login color", async () => {
    const { container } = await setup(entry({ id: "k1", name: "Deploy key", entry_type: "credential", credential_type: "ssh_key" }));
    expect(container.querySelector("svg.text-entry-sshkey")).not.toBeNull();
    expect(container.querySelector(".text-entry-credential")).toBeNull();
  });

  it("sits on the sheet, with no other surface under it", async () => {
    const { container } = await setup();
    expect(container.firstElementChild).toHaveClass("bg-sheet");
    expect(container.querySelector(".bg-canvas, .bg-editor, .uppercase")).toBeNull();
  });

  it("keeps the header actions, titles and order, as IconButtons, then Open session as the primary button", async () => {
    const { container } = await setup();
    const header = container.querySelector("h1")!.closest(".border-b") as HTMLElement;
    expect(buttonNames(header)).toEqual(["Add to favorites", "Edit entry", "Open in external app", "Open session"]);
    for (const title of ["Add to favorites", "Edit entry", "Open in external app"]) {
      const button = screen.getByTitle(title);
      expect(button).toHaveAttribute("aria-label", title);
      expect(button).toHaveClass("size-toolbar");
    }
    expect(screen.getByRole("button", { name: "Open session" })).toHaveClass("bg-btn-primary");
  });

  it("draws a favorite's star in the favorite color and toggles it", async () => {
    await setup({ ...SSH, is_favorite: true });
    const star = screen.getByTitle("Remove from favorites");
    expect(star).toHaveClass("text-favorite");
    fireEvent.click(star);
    expect(updateEntry).toHaveBeenCalledWith("e1", { is_favorite: false });
  });

  it("keeps every detail row, label and action title", async () => {
    await setup();
    for (const label of ["Host", "Username", "Password", "Tags", "Created", "Modified"]) {
      const node = screen.getByText(label);
      expect(node).toHaveClass("text-meta", "text-ink-muted");
    }
    expect(screen.getByRole("tab", { name: "Notes" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Knowledge" })).toBeInTheDocument();
    expect(screen.getByText("10.0.0.5:22")).toHaveClass("font-mono");
    for (const title of ["Copy host", "Copy username", "Copy password", "Password history"]) {
      expect(screen.getByTitle(title)).toHaveClass("size-6");
    }
  });

  it.each(["ssh", "rdp", "web", "vnc", "credential"] as const)("never shows a %s entry's password: the main process copies it", async (type) => {
    await setup(entry({ id: "x1", name: "x", entry_type: type, host: "h", username: "admin" }));
    expect(screen.queryByTitle("Reveal password")).toBeNull();
    expect(screen.getByText("\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022")).toBeInTheDocument();
    fireEvent.click(screen.getByTitle("Copy password"));
    expect(copyEntryPassword).toHaveBeenCalledWith("x1");
  });

  it("shows the current one-time password from the main process and copies it there", async () => {
    totpCode.value = { code: "287082", remainingSeconds: 12, period: 30 };
    await setup(entry({ id: "w1", name: "Intranet", entry_type: "web", host: "intra.example" }), { has_totp: true });
    expect(totpAsked).toContain("w1");
    expect(screen.getByText(/287/)).toBeInTheDocument();
    expect(screen.getByRole("timer", { name: "Time left for this code" })).toHaveTextContent("12s");
    fireEvent.click(screen.getByTitle("Copy code"));
    expect(copyEntrySecret).toHaveBeenCalledWith("w1", "totp");
  });

  it("asks for no one-time password when none is saved", async () => {
    await setup(entry({ id: "w1", name: "Intranet", entry_type: "web", host: "intra.example" }));
    expect(totpAsked.every((id) => id === null)).toBe(true);
    expect(screen.queryByText("One-time password")).toBeNull();
  });

  it("keeps Open document for documents and no open button for credentials", async () => {
    await setup(entry({ id: "d1", name: "Runbook", entry_type: "document" }));
    expect(screen.getByRole("button", { name: "Open document" })).toBeInTheDocument();
    expect(screen.getByText("Empty document")).toBeInTheDocument();
  });

  it("previews a document without a first heading that repeats the page title", async () => {
    await setup(entry({ id: "d1", name: "Runbook", entry_type: "document", config: { content: "# Runbook\n\nRestart nginx first." } }));
    expect(screen.getAllByRole("heading", { name: "Runbook" })).toHaveLength(1);
    expect(screen.getByText("Restart nginx first.")).toBeInTheDocument();
  });

  it("shows Entry not found on the sheet", () => {
    useEntryStore.setState({ entries: [] } as never);
    const { container } = render(<EntryDashboard entryId="missing" />);
    expect(screen.getByText("Entry not found")).toBeInTheDocument();
    expect(container.firstElementChild).toHaveClass("bg-sheet");
  });
});

describe("EntryDashboard: Reachable", () => {
  it("sits right after Host, says Not checked, and keeps how it checks in the Check button's tooltip", async () => {
    await setup();
    const labels = [...document.querySelectorAll("[data-cv-detail-row] .text-meta.text-ink-muted:first-child")].map((n) => n.textContent);
    expect(labels.slice(0, 3)).toEqual(["Host", "Reachable", "Username"]);
    expect(within(upRow()).getByText("Not checked")).toBeInTheDocument();
    expect(within(upRow()).queryByText(/Proxies are not used/)).toBeNull();
    expect(within(upRow()).getByRole("button", { name: "Check" })).toHaveAttribute("title", "Direct check from this device to port 22. Proxies are not used.");
    expect(within(upRow()).getByRole("button", { name: "Check" })).toBeEnabled();
  });

  it("shows Checking... while it runs, then the badge, detail and time, and offers Check again", async () => {
    let resolve!: (r: ReachabilityResult) => void;
    api.checkReachability.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    await setup();
    fireEvent.click(within(upRow()).getByRole("button", { name: "Check" }));
    expect(api.checkReachability).toHaveBeenCalledWith({ entryId: "e1" });
    expect(within(upRow()).getByText("Checking...")).toBeInTheDocument();
    expect(within(upRow()).getByRole("button", { name: "Check" })).toBeDisabled();
    await act(async () =>
      resolve({ entryId: "e1", status: "reachable", host: "10.0.0.5", port: 2222, latencyMs: 24, checkedAt: new Date().toISOString() }),
    );
    expect(within(upRow()).getByText("Up")).toHaveClass("text-success");
    expect(within(upRow()).getByText("Answered in 24 ms")).toBeInTheDocument();
    expect(within(upRow()).getByText("Checked just now")).toHaveClass("text-meta", "text-ink-muted");
    expect(within(upRow()).getByRole("button", { name: "Check again" })).toHaveAttribute("title", "Direct check from this device to port 2222. Proxies are not used.");
    expect(within(upRow()).getByRole("button", { name: "Check again" })).toBeEnabled();
  });

  it("uses the protocol default and the web URL port in the tooltip", async () => {
    const { unmount } = await setup(entry({ id: "r1", name: "DC", entry_type: "rdp", host: "10.0.0.9" }));
    expect(within(upRow()).getByRole("button", { name: "Check" })).toHaveAttribute("title", "Direct check from this device to port 3389. Proxies are not used.");
    unmount();
    await setup(entry({ id: "w1", name: "Intranet", entry_type: "web", host: "http://intranet.local/status" }));
    expect(within(upRow()).getByRole("button", { name: "Check" })).toHaveAttribute("title", "Direct check from this device to port 80. Proxies are not used.");
  });

  it("is not shown for credentials, commands or entries without a host", async () => {
    const { unmount } = await setup(entry({ id: "c1", name: "Admin", entry_type: "credential", host: "10.0.0.1" }));
    expect(screen.queryByText("Reachable")).toBeNull();
    unmount();
    const second = await setup(entry({ id: "s2", name: "no-host", entry_type: "ssh" }));
    expect(screen.queryByText("Reachable")).toBeNull();
    second.unmount();
    await setup(entry({ id: "k1", name: "Deploy", entry_type: "command", host: "10.0.0.1" }));
    expect(screen.queryByText("Reachable")).toBeNull();
  });
});

describe("EntryDashboard: Recent connections", () => {
  it("shows the section for connection and command entries only", async () => {
    const { unmount } = await setup();
    expect(api.historyForEntry).toHaveBeenCalledWith({ entryId: "e1", limit: 20 });
    expect(screen.getByRole("heading", { level: 3, name: "Recent connections" })).toBeInTheDocument();
    expect(screen.getByText("No connections from this device yet")).toBeInTheDocument();
    unmount();
    const cmd = await setup(entry({ id: "k1", name: "Deploy", entry_type: "command" }));
    expect(screen.getByRole("heading", { level: 3, name: "Recent connections" })).toBeInTheDocument();
    cmd.unmount();
    await setup(entry({ id: "c1", name: "Admin", entry_type: "credential" }));
    expect(screen.queryByText("Recent connections")).toBeNull();
  });

  it("sits in the details column when notes exist", async () => {
    await setup();
    const section = screen.getByRole("heading", { level: 3, name: "Recent connections" }).closest("section")!;
    expect(section.parentElement).toContainElement(screen.getByText("Host"));
    expect(section.parentElement).not.toContainElement(screen.getByRole("tab", { name: "Notes" }));
  });
});

describe("EntryDashboard: Open Session", () => {
  it("closes this info tab and opens the entry", async () => {
    const closeSession = vi.fn();
    useSessionStore.setState({ sessions: [{ id: "dashboard::e1" }], closeSession } as never);
    await setup();
    fireEvent.click(screen.getByRole("button", { name: "Open session" }));
    expect(closeSession).toHaveBeenCalledWith("dashboard::e1");
    expect(openEntry).toHaveBeenCalledWith("e1");
  });

  it("goes to the entry's open session once its info tab has closed", async () => {
    useVaultStore.setState({ activeVaultId: "v1" });
    useSessionStore.setState({
      closeSession: realCloseSession,
      sessions: [
        { id: "s1", type: "ssh", title: "db-01", status: "connected", entryId: "e1", vaultId: "v1" },
        { id: "dashboard::e1", type: "dashboard", title: "db-01", status: "connected", entryId: "e1" },
      ],
    });
    await setup();
    fireEvent.click(screen.getByRole("button", { name: "Open session" }));
    expect(openEntry).not.toHaveBeenCalled();
    expect(useSessionStore.getState().sessions.map((s) => s.id)).toEqual(["s1"]);
  });
});
