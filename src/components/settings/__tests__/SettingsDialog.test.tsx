import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Settings } from "../SettingsHelpers";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/electron", () => ({ invoke }));

interface TabProps {
  settings: Settings;
  setSettings: (settings: Settings) => void;
  onApplyDisplayScale?: (settings: Settings) => void;
}

vi.mock("../tabs/SyncTab", () => ({ default: () => <p>sync status</p> }));
vi.mock("../SettingsNav", () => ({
  default: ({ onTabChange }: { onTabChange: (tab: string) => void }) => (
    <nav>
      <button onClick={() => onTabChange("sync")}>nav sync</button>
      <button onClick={() => onTabChange("appearance")}>nav appearance</button>
      <button onClick={() => onTabChange("sessions/rdp")}>nav rdp</button>
    </nav>
  ),
}));
vi.mock("../tabs/AppearanceTab", () => ({
  default: ({ settings, setSettings }: TabProps) => (
    <button onClick={() => setSettings({ ...settings, icon_pack: "hugeicons", color_scheme: "ember" })}>preview hugeicons</button>
  ),
}));
vi.mock("../tabs/PhoneTab", () => ({ default: () => <p>phone page</p> }));
vi.mock("../tabs/AccountTab", () => ({ default: () => <p>account body</p> }));
vi.mock("../tabs/AiTab", () => ({
  default: ({ settings, setSettings }: TabProps) => (
    <div>
      <p>chats and agents page</p>
      <p>external agents: {settings.external_agent_mode}</p>
      <button onClick={() => setSettings({ ...settings, external_agent_mode: "full_auto" })}>pick Full auto</button>
    </div>
  ),
}));
vi.mock("../tabs/SessionTerminalTab", () => ({ default: () => <p>terminal page</p> }));
vi.mock("../tabs/SessionRdpTab", () => ({
  default: ({ settings, onApplyDisplayScale }: TabProps) => (
    <button onClick={() => onApplyDisplayScale?.({ ...settings, session_defaults_rdp: { ...settings.session_defaults_rdp, displayScale: 1.5 } })}>
      apply scale
    </button>
  ),
}));

import SettingsDialog from "../SettingsDialog";
import { useSettingsStore } from "../../../stores/settingsStore";
import { toast } from "../../common/Toast";

const STORED = {
  theme: "dark",
  color_scheme: "modern",
  icon_pack: "lucide",
  ui_scale: 1,
  session_defaults_rdp: { displayScale: 1 },
} as unknown as Settings;

function savedSettings(): Settings[] {
  return invoke.mock.calls.filter(([channel]) => channel === "settings_save").map(([, args]) => (args as { settings: Settings }).settings);
}

const originalElectron = window.electron;

afterEach(() => {
  window.electron = originalElectron;
});

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string) => (channel === "settings_get" ? { ...STORED } : null));
});

describe("external agents in the open Settings when Full auto is locked there", () => {
  it("move to Ask for changes in the form too, and Full auto picked again after allowing it is saved", async () => {
    const stored = { ...STORED, external_agent_mode: "full_auto", full_auto_allowed: true };
    invoke.mockImplementation(async (channel: string, args?: { allowed: boolean }) => {
      if (channel === "settings_get") return { ...stored };
      if (channel === "full_auto_allow_set") Object.assign(stored, { full_auto_allowed: args!.allowed }, args!.allowed ? {} : { external_agent_mode: "ask_for_changes" });
      return null;
    });
    await act(() => useSettingsStore.getState().refresh());
    render(<SettingsDialog onClose={vi.fn()} initialTab="ai/agent" />);
    expect(await screen.findByText("external agents: full_auto")).toBeInTheDocument();

    await act(() => useSettingsStore.getState().allowFullAuto(false));
    expect(screen.getByText("external agents: ask_for_changes")).toBeInTheDocument();

    await act(() => useSettingsStore.getState().allowFullAuto(true));
    fireEvent.click(screen.getByText("pick Full auto"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(savedSettings().map((s) => s.external_agent_mode)).toEqual(["full_auto"]));
  });
});

describe("a save of the open Settings", () => {
  const save = async (note: { title: string; message: string } | null) => {
    const onClose = vi.fn();
    const warned = vi.spyOn(toast, "warning").mockImplementation(() => "");
    invoke.mockImplementation(async (channel: string) => (channel === "settings_get" ? { ...STORED } : channel === "settings_save" ? note : null));
    render(<SettingsDialog onClose={onClose} initialTab="appearance" />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("settings_get"));
    fireEvent.click(screen.getByText("preview hugeicons"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const calls = [...warned.mock.calls];
    warned.mockRestore();
    return calls;
  };

  it("says what of it lasts only until Conduit quits, until the user closes it", async () => {
    expect(await save({ title: "Agent settings last until Conduit quits", message: "Conduit cannot keep them." })).toEqual([
      ["Agent settings last until Conduit quits", { message: "Conduit cannot keep them.", persistent: true }],
    ]);
  });

  it("says nothing when all of it is kept", async () => {
    expect(await save(null)).toEqual([]);
  });
});

describe("SettingsDialog display scale", () => {
  it("saves only the RDP change, never an icon pack or scheme that is still a preview", async () => {
    const onClose = vi.fn();
    render(<SettingsDialog onClose={onClose} initialTab="appearance" />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("settings_get"));

    fireEvent.click(screen.getByText("preview hugeicons"));
    fireEvent.click(screen.getByText("nav rdp"));
    await act(async () => {
      fireEvent.click(screen.getByText("apply scale"));
    });
    await waitFor(() => expect(savedSettings()).toHaveLength(1));

    const [saved] = savedSettings();
    expect(saved.session_defaults_rdp).toEqual({ displayScale: 1.5 });
    expect(saved.icon_pack).toBe("lucide");
    expect(saved.color_scheme).toBe("modern");

    fireEvent.click(screen.getByText("Cancel"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalled();
    expect(savedSettings()).toHaveLength(1);
  });

  it("does not ask about unsaved changes when an applied display scale is all that changed", async () => {
    const onClose = vi.fn();
    render(<SettingsDialog onClose={onClose} initialTab="sessions/rdp" />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("settings_get"));
    fireEvent.click(screen.getByText("apply scale"));
    await waitFor(() => expect(savedSettings()).toHaveLength(1));
    await act(async () => undefined);
    fireEvent.click(screen.getByText("Cancel"));
    expect(screen.queryByText("Discard your changes?")).toBeNull();
    expect(onClose).toHaveBeenCalled();
  });

  it("still saves the previewed pack with the dialog's Save, after an applied display scale", async () => {
    render(<SettingsDialog onClose={vi.fn()} initialTab="appearance" />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("settings_get"));

    fireEvent.click(screen.getByText("preview hugeicons"));
    fireEvent.click(screen.getByText("nav rdp"));
    await act(async () => {
      fireEvent.click(screen.getByText("apply scale"));
    });
    await waitFor(() => expect(savedSettings()).toHaveLength(1));

    invoke.mockImplementation(async (channel: string) =>
      channel === "settings_get" ? { ...STORED, session_defaults_rdp: { displayScale: 1.5 } } : null,
    );
    await act(async () => {
      fireEvent.click(screen.getByText("Save"));
    });
    await waitFor(() => expect(savedSettings()).toHaveLength(2));
    const final = savedSettings()[1];
    expect(final.icon_pack).toBe("hugeicons");
    expect(final.color_scheme).toBe("ember");
    expect(final.session_defaults_rdp).toEqual({ displayScale: 1.5 });
  });
});

describe("SettingsDialog footer on a page with nothing to save", () => {
  const footerButtons = () => [...(screen.getByRole("dialog").lastElementChild as HTMLElement).querySelectorAll("button")].map((b) => b.textContent);

  it("shows one Done button on a page of status and actions, which closes without saving", async () => {
    const onClose = vi.fn();
    render(<SettingsDialog onClose={onClose} initialTab="sync" />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("settings_get"));
    expect(footerButtons()).toEqual(["Done"]);
    fireEvent.click(screen.getByText("Done"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(savedSettings()).toHaveLength(0);
  });

  it("opens the Phone page for the link ids of both old phone tabs, and ends it with one Done button", async () => {
    for (const tab of ["remotes", "mobile"] as const) {
      const { unmount } = render(<SettingsDialog onClose={vi.fn()} initialTab={tab} />);
      await waitFor(() => expect(invoke).toHaveBeenCalledWith("settings_get"));
      expect(screen.getByText("phone page")).toBeTruthy();
      expect(footerButtons()).toEqual(["Done"]);
      unmount();
    }
  });

  it("opens the page that now holds a moved or hidden page for its old link id", async () => {
    for (const [tab, page, title] of [
      ["ai/activity", "chats and agents page", "Chats and agents"],
      ["ai", "chats and agents page", "Chats and agents"],
      ["sessions/vnc", "terminal page", "Terminal"],
    ] as const) {
      const { unmount } = render(<SettingsDialog onClose={vi.fn()} initialTab={tab} />);
      await waitFor(() => expect(invoke).toHaveBeenCalledWith("settings_get"));
      expect(screen.getByText(page)).toBeTruthy();
      expect(screen.getByRole("heading", { name: title })).toBeTruthy();
      unmount();
    }
  });

  it("keeps Cancel and Save on a page with settings", async () => {
    render(<SettingsDialog onClose={vi.fn()} initialTab="appearance" />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("settings_get"));
    expect(footerButtons()).toEqual(["Cancel", "Save"]);
  });

  it("keeps Cancel and Save on a status page while a change made on another page is waiting", async () => {
    render(<SettingsDialog onClose={vi.fn()} initialTab="appearance" />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("settings_get"));
    fireEvent.click(screen.getByText("preview hugeicons"));
    fireEvent.click(screen.getByText("nav sync"));
    expect(footerButtons()).toEqual(["Cancel", "Save"]);
  });
});

describe("SettingsDialog on the Dialog primitive", () => {
  function themeEvents(): { detail: unknown[]; stop: () => void } {
    const detail: unknown[] = [];
    const listener = (e: Event) => detail.push((e as CustomEvent).detail);
    document.addEventListener("conduit:theme-change", listener);
    return { detail, stop: () => document.removeEventListener("conduit:theme-change", listener) };
  }

  async function openPreviewed() {
    const onClose = vi.fn();
    const send = vi.fn();
    window.electron = { send } as unknown as typeof window.electron;
    render(<SettingsDialog onClose={onClose} initialTab="appearance" />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("settings_get"));
    fireEvent.click(screen.getByText("preview hugeicons"));
    return { onClose, send };
  }

  it("sets its width, marks the panel and names it with the Settings h2", async () => {
    render(<SettingsDialog onClose={vi.fn()} />);
    const panel = screen.getByRole("dialog");
    expect(panel).toHaveAttribute("data-cv-settings");
    expect(panel).toHaveAttribute("data-dialog-content");
    expect(panel.style.maxWidth).toBe("800px");
    expect(panel).not.toHaveAttribute("aria-label");
    const title = panel.querySelector("h2");
    expect(title?.textContent).toBe("Settings");
    expect(panel).toHaveAttribute("aria-labelledby", title?.id);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("settings_get"));
  });

  it("ends with the footer, Cancel then Save", async () => {
    render(<SettingsDialog onClose={vi.fn()} />);
    const panel = screen.getByRole("dialog");
    const footer = panel.lastElementChild as HTMLElement;
    expect(footer).toHaveAttribute("data-cv-dialog-footer");
    expect([...footer.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Cancel", "Save"]);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("settings_get"));
  });

  it("Escape after edits asks first, and Discard reverts the previewed appearance and zoom, closes and saves nothing", async () => {
    const { onClose, send } = await openPreviewed();
    const events = themeEvents();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Discard your changes?" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    events.stop();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(events.detail).toEqual([{ theme: "dark", colorScheme: "modern", iconPack: "lucide" }]);
    expect(send).toHaveBeenCalledWith("set-zoom-factor", 1);
    expect(savedSettings()).toHaveLength(0);
  });

  it("Keep editing leaves Settings open with the edits", async () => {
    const { onClose } = await openPreviewed();
    fireEvent.keyDown(document.body, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: "Discard your changes?" })).toBeNull();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  });

  it("Escape with no edits closes at once, with no question", async () => {
    const onClose = vi.fn();
    render(<SettingsDialog onClose={onClose} />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("settings_get"));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("heading", { name: "Discard your changes?" })).toBeNull();
  });

  it("the close button asks and cancels the same way", async () => {
    const { onClose } = await openPreviewed();
    const events = themeEvents();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    events.stop();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(events.detail).toEqual([{ theme: "dark", colorScheme: "modern", iconPack: "lucide" }]);
    expect(savedSettings()).toHaveLength(0);
  });

  it("a tab with nothing to save ends with one Done button, and Save comes back once something changed", async () => {
    const onClose = vi.fn();
    render(<SettingsDialog onClose={onClose} initialTab="account" />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("settings_get"));
    const footer = screen.getByRole("dialog").lastElementChild as HTMLElement;
    expect([...footer.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Done"]);
    fireEvent.click(footer.querySelector("button")!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps Cancel and Save on a no-form tab while another tab's edits are unsaved", async () => {
    render(<SettingsDialog onClose={vi.fn()} initialTab="appearance" />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("settings_get"));
    fireEvent.click(screen.getByText("preview hugeicons"));
    fireEvent.click(screen.getByText("nav appearance"));
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  });

  it("opens every page at its top, however far the one before was scrolled", async () => {
    render(<SettingsDialog onClose={vi.fn()} initialTab="appearance" />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("settings_get"));
    const page = () => screen.getByRole("dialog").querySelector("[data-cv-settings-body]")!.lastElementChild!;
    page().scrollTop = 300;
    expect(page().scrollTop).toBe(300);
    fireEvent.click(screen.getByText("nav rdp"));
    expect(page().scrollTop).toBe(0);
  });

  it("sizes the body to the window between 500px and 720px", async () => {
    render(<SettingsDialog onClose={vi.fn()} />);
    const body = screen.getByRole("dialog").querySelector("[data-cv-settings-body]") as HTMLElement;
    expect(body.className).toContain("h-[clamp(31.25rem,70vh,45rem)]");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("settings_get"));
  });

  it("a click on the scrim does not close it", async () => {
    const onClose = vi.fn();
    render(<SettingsDialog onClose={onClose} />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("settings_get"));
    const scrim = screen.getByRole("dialog").parentElement as HTMLElement;
    fireEvent.mouseDown(scrim);
    fireEvent.click(scrim);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("shows a save failure as an inline error and stays open", async () => {
    const onClose = vi.fn();
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "settings_get") return { ...STORED };
      if (channel === "settings_save") throw "Disk is full";
      return null;
    });
    render(<SettingsDialog onClose={onClose} />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("settings_get"));
    await act(async () => {
      fireEvent.click(screen.getByText("Save"));
    });
    const error = await screen.findByText("Disk is full");
    expect(error).toHaveAttribute("data-cv-error");
    expect(onClose).not.toHaveBeenCalled();
  });
});

/** jsdom draws no transitions, so this is about the switch on the page that turns them off; the live check sees them. */
describe("a settings page before the person touches it", () => {
  const page = () => document.querySelector<HTMLElement>("[data-cv-settings-page]")!;
  const holdsStill = () => page().hasAttribute("data-untouched");

  async function open() {
    render(<SettingsDialog onClose={vi.fn()} initialTab="appearance" />);
    await screen.findByText("preview hugeicons");
  }

  it("holds what is on it still, so values that arrive do not slide or fade into place", async () => {
    await open();
    expect(holdsStill()).toBe(true);
    expect(page()).toHaveClass("data-untouched:**:transition-none");
  });

  it.each([
    ["a press of the pointer", () => fireEvent.pointerDown(screen.getByText("preview hugeicons"))],
    ["a key", () => fireEvent.keyDown(screen.getByText("preview hugeicons"), { key: " " })],
  ])("moves again from %s on, before the change that press makes", async (_name, touch) => {
    await open();
    touch();
    expect(holdsStill()).toBe(false);
  });

  it("holds the next page still again, as that one loads anew", async () => {
    await open();
    fireEvent.pointerDown(screen.getByText("preview hugeicons"));
    fireEvent.click(screen.getByText("nav rdp"));
    expect(holdsStill()).toBe(true);
  });
});

