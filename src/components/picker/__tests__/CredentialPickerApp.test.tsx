import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import CredentialPickerApp from "../CredentialPickerApp";
import { toast } from "../../common/Toast";
import { setIconPack, useIconPackStore } from "@conduit/design-system/icons";
import type { CredentialMeta } from "../../../types/credential";
import { META, dto, iconMarkup, stubElectron, stubScrollIntoView, type Invoke } from "./fixtures";

stubScrollIntoView();

const CLINIC_LOGINS: CredentialMeta[] = [
  { id: "t1", name: "Clinic Router", username: "root", domain: null, tags: [], credential_type: null, created_at: "" },
  { id: "c1", name: "Front Desk", username: "desk", domain: null, tags: [], credential_type: null, created_at: "" },
];

const BOTH_OPEN = {
  vaults: [
    { id: "lin-A", kind: "personal", name: null, teamId: null, lockReason: null, path: "/v/a.conduit", displayName: "Home lab" },
    { id: "tv-clinic", kind: "team", name: "Clinic", teamId: "team-1", lockReason: null, displayName: "Clinic" },
  ],
  activeId: "tv-clinic",
};

const unlockedVault: Invoke = async (channel, args) => {
  switch (channel) {
    case "credential_list":
      return (args as { vaultId: string }).vaultId === "tv-clinic" ? CLINIC_LOGINS : META;
    case "credential_get":
      return dto();
    case "open_vaults_list":
      return BOTH_OPEN;
    default:
      return null;
  }
};

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  if (useIconPackStore.getState().pack !== "lucide") {
    setIconPack("lucide");
    await waitFor(() => expect(useIconPackStore.getState().pack).toBe("lucide"));
  }
});

async function mount(handler: Invoke = unlockedVault) {
  const invoke = stubElectron(handler);
  const view = render(<CredentialPickerApp />);
  await act(async () => {});
  return { invoke, ...view };
}

function header(): HTMLElement {
  const title = screen.getByText("Credential picker");
  const row = title.parentElement;
  if (!row) throw new Error("no header row");
  return row;
}

describe("CredentialPickerApp", () => {
  it("keeps a header as high as the app's own top bar, with its title and a named close button that closes the window", async () => {
    const { invoke } = await mount();
    expect(header()).toHaveClass("h-tabstrip");
    const close = screen.getByRole("button", { name: "Close" });
    expect(close).toHaveAttribute("title", "Close");
    fireEvent.click(close);
    expect(invoke).toHaveBeenCalledWith("picker_close", undefined);
  });

  it("marks the header as the window's drag region and its close button as outside it", () => {
    // jsdom drops -webkit-app-region, so read React's own markup.
    stubElectron(unlockedVault);
    const html = renderToStaticMarkup(<CredentialPickerApp />);
    expect(html).toMatch(/<div class="[^"]*h-tabstrip[^"]*" style="-webkit-app-region:drag">/);
    expect(html).toMatch(/<button[^>]*aria-label="Close"[^>]*style="-webkit-app-region:no-drag"/);
  });

  it("draws one solid line around the window, round like a dialog and square on Windows", async () => {
    const { container } = await mount();
    const root = container.firstElementChild as HTMLElement;
    expect(root).toHaveClass("on-overlay", "bg-overlay", "border-overlay-line", "rounded-dialog", "[[data-os=windows]_&]:rounded-none");
    expect(root.className).not.toMatch(/bg-panel|border-stroke/);
    expect(header()).toHaveClass("border-hairline");
  });

  it("opens a credential with Enter, goes back with Escape, and closes the window with a second Escape", async () => {
    const { invoke } = await mount();
    fireEvent.keyDown(screen.getByPlaceholderText("Search credentials..."), { key: "Enter" });
    await screen.findByText("Username");
    expect(invoke).toHaveBeenCalledWith("credential_get", { id: "c1", vaultId: "lin-A" });

    fireEvent.keyDown(window, { key: "Escape" });
    await screen.findByPlaceholderText("Search credentials...");
    expect(invoke).not.toHaveBeenCalledWith("picker_close", undefined);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(invoke).toHaveBeenCalledWith("picker_close", undefined);
  });

  it("goes back, not closes, on an Escape pressed the moment the credential shows", async () => {
    const { invoke } = await mount();
    const pressedOnShow = new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        if (!screen.queryByText("Username")) return;
        observer.disconnect();
        fireEvent.keyDown(window, { key: "Escape" });
        resolve();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    fireEvent.keyDown(screen.getByPlaceholderText("Search credentials..."), { key: "Enter" });
    await pressedOnShow;
    expect(invoke).not.toHaveBeenCalledWith("picker_close", undefined);
    expect(await screen.findByPlaceholderText("Search credentials...")).toBeInTheDocument();
  });

  it("lists the logins of every unlocked vault, each row naming its vault", async () => {
    const { invoke } = await mount();
    expect(invoke).toHaveBeenCalledWith("credential_list", { vaultId: "lin-A" });
    expect(invoke).toHaveBeenCalledWith("credential_list", { vaultId: "tv-clinic" });
    const rows = screen.getAllByRole("button").filter((b) => b.querySelector("[data-cv-picker-vault]"));
    expect(rows.map((r) => [r.textContent?.match(/^(Domain Admin|Deploy Key|Lab Box|Clinic Router|Front Desk)/)?.[0], r.querySelector("[data-cv-picker-vault]")?.textContent])).toEqual([
      ["Domain Admin", "Home lab"],
      ["Deploy Key", "Home lab"],
      ["Lab Box", "Home lab"],
      ["Clinic Router", "Clinic"],
      ["Front Desk", "Clinic"],
    ]);
  });

  it("opens a login with the id of the vault of that row, also when another vault holds the same id", async () => {
    const { invoke } = await mount();
    fireEvent.click(screen.getByText("Clinic Router"));
    await screen.findByText("Username");
    expect(invoke).toHaveBeenCalledWith("credential_get", { id: "t1", vaultId: "tv-clinic" });
    fireEvent.keyDown(window, { key: "Escape" });
    await screen.findByPlaceholderText("Search credentials...");
    fireEvent.click(screen.getAllByText("Domain Admin")[0]);
    await screen.findByText("Username");
    expect(invoke).toHaveBeenLastCalledWith("credential_get", { id: "c1", vaultId: "lin-A" });
    fireEvent.keyDown(window, { key: "Escape" });
    await screen.findByPlaceholderText("Search credentials...");
    fireEvent.click(screen.getByText("Front Desk"));
    await screen.findByText("Username");
    expect(invoke).toHaveBeenLastCalledWith("credential_get", { id: "c1", vaultId: "tv-clinic" });
  });

  it("finds a login by the name of its vault", async () => {
    await mount();
    fireEvent.change(screen.getByPlaceholderText("Search credentials..."), { target: { value: "clinic" } });
    expect(screen.getByText("Clinic Router")).toBeInTheDocument();
    expect(screen.queryByText("Lab Box")).toBeNull();
  });

  it("lists a vault that is open and unlocked even when it is not the one in front, and leaves out a locked one", async () => {
    const { invoke } = await mount(async (channel, args) => {
      if (channel === "open_vaults_list") {
        return {
          vaults: [
            { id: "lin-A", kind: "personal", name: null, teamId: null, lockReason: "open_elsewhere", path: "/v/a.conduit", displayName: "Home lab" },
            BOTH_OPEN.vaults[1],
          ],
          activeId: "lin-A",
        };
      }
      return unlockedVault(channel, args);
    });
    expect(invoke).not.toHaveBeenCalledWith("credential_list", { vaultId: "lin-A" });
    expect(screen.getByText("Clinic Router")).toBeInTheDocument();
    expect(screen.queryByText("Lab Box")).toBeNull();
  });

  it("reloads when the window is shown again, so a vault opened or locked meanwhile shows", async () => {
    let open: typeof BOTH_OPEN = { ...BOTH_OPEN, vaults: [BOTH_OPEN.vaults[1]] };
    await mount(async (channel, args) => (channel === "open_vaults_list" ? open : unlockedVault(channel, args)));
    expect(screen.queryByText("Lab Box")).toBeNull();
    open = BOTH_OPEN;
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(await screen.findByText("Lab Box")).toBeInTheDocument();
    expect(screen.getByText("Clinic Router")).toBeInTheDocument();
  });

  it("shows the unlock prompt of the last vault file when no vault is open", async () => {
    const { invoke } = await mount(async (channel) => {
      switch (channel) {
        case "open_vaults_list":
          return { vaults: [], activeId: null };
        case "vault_get_path":
          return "/v/a.conduit";
        case "vault_exists":
          return true;
        default:
          return null;
      }
    });
    expect(invoke).toHaveBeenCalledWith("vault_exists", { filePath: "/v/a.conduit" });
    expect(invoke.mock.calls.map(([channel]) => channel)).not.toContain("credential_list");
    expect(screen.getByText("Vault is locked")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Enter master password...")).toHaveAttribute("type", "password");
  });

  it("shows the unlock prompt when every open vault is locked (the soft-locked one lists nothing)", async () => {
    const { invoke } = await mount(async (channel) => {
      switch (channel) {
        case "open_vaults_list":
          return { vaults: [{ id: "lin-A", kind: "personal", name: null, teamId: null, lockReason: "open_elsewhere", path: "/v/a.conduit" }], activeId: "lin-A" };
        case "vault_get_path":
          return "/v/a.conduit";
        case "vault_exists":
          return true;
        default:
          return null;
      }
    });
    expect(invoke.mock.calls.map(([channel]) => channel)).not.toContain("credential_list");
    expect(screen.getByText("Vault is locked")).toBeInTheDocument();
  });

  it("draws every icon from the active icon pack (spec 3.15)", async () => {
    const { container } = await mount();
    const lucide = iconMarkup(container);
    expect(lucide.length).toBeGreaterThanOrEqual(3);

    await act(async () => {
      setIconPack("tabler");
      await waitFor(() => expect(useIconPackStore.getState().pack).toBe("tabler"));
    });
    const tabler = iconMarkup(container);
    expect(tabler).toHaveLength(lucide.length);
    tabler.forEach((markup, i) => expect(markup).not.toBe(lucide[i]));
  });

  it("sends its toasts to the picker's own overlay window, which draws them (notification.md)", async () => {
    await mount();
    act(() => {
      toast.success("Password copied");
    });
    const send = window.electron.send as ReturnType<typeof vi.fn>;
    expect(send).toHaveBeenLastCalledWith("overlay:push-state", {
      toasts: [expect.objectContaining({ type: "success", title: "Password copied" })],
      update: null,
    });
    expect(document.querySelector("[data-toast]")).toBeNull();
  });
});
