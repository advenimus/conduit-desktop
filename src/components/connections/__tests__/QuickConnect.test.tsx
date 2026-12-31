import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import QuickConnect from "../QuickConnect";
import { useVaultStore } from "../../../stores/vaultStore";
import { useSessionStore } from "../../../stores/sessionStore";
import { clickScrim, closeButton, pressEscape, topPanel } from "../../common/__tests__/dialogClose";

const invoke = vi.fn<(channel: string, args?: unknown) => Promise<unknown>>();
const initialVault = useVaultStore.getState();

beforeEach(() => {
  invoke.mockResolvedValue(null);
  vi.stubGlobal("electron", { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => {}), removeListener: vi.fn() });
  useVaultStore.setState({
    isUnlocked: true,
    credentials: [{ id: "c1", name: "Domain Admin", username: "admin" }] as never,
    loadCredentials: vi.fn(async () => {}),
  });
});

afterEach(() => {
  cleanup();
  invoke.mockReset();
  vi.unstubAllGlobals();
  useVaultStore.setState(initialVault, true);
});

/** The controls of INVENTORY shot 31, in order: tag and visible text, placeholder or title. */
function inventory(): string[] {
  const out: string[] = [];
  for (const el of topPanel().querySelectorAll<HTMLElement>("h2,button,input,select,label")) {
    const tag = el.tagName.toLowerCase();
    const own = tag === "label" ? (el.querySelector("span")?.textContent ?? "") : tag === "select" ? "" : (el.textContent ?? "");
    out.push(`${tag}:${own.trim() || el.getAttribute("placeholder") || el.getAttribute("title") || ""}`);
  }
  return out;
}

describe("QuickConnect", () => {
  it("keeps every control of shot 31 in today's order", () => {
    render(<QuickConnect onClose={() => {}} />);
    expect(inventory()).toEqual([
      "h2:Quick Connect",
      "button:Close",
      "button:SSH",
      "button:RDP",
      "button:VNC",
      "button:Web",
      "label:Host",
      "input:hostname or IP",
      "label:Port",
      "input:22",
      "label:Saved login",
      "select:",
      "label:Username",
      "input:username",
      "label:Password",
      "input:password",
      "button:Password generator",
      "button:Show password",
      "button:Cancel",
      "button:Connect",
    ]);
    expect(topPanel()).toHaveStyle({ maxWidth: "448px" });
    expect(screen.getByLabelText("Host")).toHaveFocus();
  });

  it("names the password field by its label alone, not by the buttons inside it", () => {
    render(<QuickConnect onClose={() => {}} />);
    expect(screen.getByPlaceholderText("password")).toHaveAccessibleName("Password");
  });

  it("switches the type with the segmented control and keeps the URL field for Web", () => {
    render(<QuickConnect onClose={() => {}} />);
    const web = screen.getByRole("radio", { name: "Web" });
    fireEvent.click(web);
    expect(web).toHaveAttribute("aria-checked", "true");
    expect(screen.getByPlaceholderText("https://example.com")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect" })).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "RDP" }));
    expect(screen.getByPlaceholderText("3389")).toBeInTheDocument();
  });

  it("shows a connection error as a danger callout", async () => {
    invoke.mockRejectedValueOnce(new Error("Host unreachable"));
    render(<QuickConnect onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("Host"), { target: { value: "10.0.0.1" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    });
    expect(document.querySelector("[data-cv-error]")).toHaveTextContent("Host unreachable");
  });

  const sshArgs = () => invoke.mock.calls.find((c) => c[0] === "ssh_session_create")?.[1] as Record<string, unknown>;

  it("an SSH login typed by hand names no vault", async () => {
    useVaultStore.setState({ openVaults: [{ id: "lin-A", kind: "personal", name: null, teamId: null, unlocked: true, lockedReason: null }], activeVaultId: "lin-A" });
    render(<QuickConnect onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("Host"), { target: { value: "10.0.0.1" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    });
    expect(sshArgs()).toMatchObject({ host: "10.0.0.1", credentialId: null });
    expect(sshArgs().vaultId ?? null).toBeNull();
  });

  it("an SSH session with a stored login names the vault the login is in", async () => {
    useVaultStore.setState({ openVaults: [{ id: "tv-clinic", kind: "team", name: null, teamId: null, unlocked: true, lockedReason: null }], activeVaultId: "tv-clinic" });
    render(<QuickConnect onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("Host"), { target: { value: "10.0.0.1" } });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "c1" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    });
    expect(sshArgs()).toMatchObject({ host: "10.0.0.1", credentialId: "c1", vaultId: "tv-clinic" });
  });

  /** Starts a remote desktop whose connect waits for `answer`. */
  async function connectDesktop() {
    let answer!: (value: unknown) => void;
    invoke.mockImplementation((channel) => (channel === "rdp_connect" ? new Promise((resolve) => (answer = resolve)) : Promise.resolve(null)));
    render(<QuickConnect onClose={() => {}} />);
    fireEvent.click(screen.getByRole("radio", { name: "RDP" }));
    fireEvent.change(screen.getByLabelText("Host"), { target: { value: "10.0.0.1" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    });
    const tab = useSessionStore.getState().sessions.find((s) => s.type === "rdp")!;
    return { tab, answers: () => act(async () => answer({ width: 800, height: 600 })) };
  }

  it("marks the remote desktop tab connected once the server answers", async () => {
    useSessionStore.getState().clearAll();
    const { tab, answers } = await connectDesktop();
    invoke.mockClear();

    await answers();

    expect(useSessionStore.getState().sessions).toEqual([expect.objectContaining({ id: tab.id, status: "connected" })]);
    expect(invoke).not.toHaveBeenCalledWith("rdp_disconnect", expect.anything());
  });

  it("does not bring back a remote desktop tab closed while it was connecting, and closes the session", async () => {
    const other = { id: "shell", type: "local_shell" as const, title: "Terminal", status: "connected" as const };
    useSessionStore.getState().clearAll();
    useSessionStore.getState().addSession(other);
    const { tab, answers } = await connectDesktop();
    await act(() => useSessionStore.getState().closeSession(tab.id));
    invoke.mockClear();

    await answers();

    expect(useSessionStore.getState().sessions).toEqual([other]);
    expect(invoke.mock.calls).toEqual([["rdp_disconnect", { sessionId: tab.id }]]);
  });

  /** Mounted only while open, as App mounts it. */
  function OpenDialog({ onClose }: { onClose: () => void }) {
    const [open, setOpen] = useState(true);
    const close = () => {
      onClose();
      setOpen(false);
    };
    return open ? <QuickConnect onClose={close} /> : null;
  }

  /** Presses Connect, under StrictMode as in dev, with `channel` left waiting for `answer` or `fail`. */
  async function connectWaitingFor(channel: string, type: "SSH" | "VNC" | "Web") {
    let answer!: (value: unknown) => void;
    let fail!: (reason: Error) => void;
    invoke.mockImplementation((called) =>
      called === channel ? new Promise((resolve, reject) => ([answer, fail] = [resolve, reject])) : Promise.resolve(null),
    );
    useSessionStore.getState().clearAll();
    const onClose = vi.fn();
    render(<OpenDialog onClose={onClose} />, { reactStrictMode: true });
    fireEvent.click(screen.getByRole("radio", { name: type }));
    if (type === "Web") fireEvent.change(screen.getByPlaceholderText("https://example.com"), { target: { value: "https://10.0.0.1" } });
    else fireEvent.change(screen.getByLabelText("Host"), { target: { value: "10.0.0.1" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    });
    return {
      onClose,
      cancel: () => fireEvent.click(screen.getByRole("button", { name: "Cancel" })),
      answers: (value: unknown) => act(async () => answer(value)),
      fails: () => act(async () => fail(new Error("Host unreachable"))),
    };
  }

  const waitingConnects = [
    { type: "SSH", channel: "ssh_session_create", answer: "late-ssh", release: "terminal_close" },
    { type: "VNC", channel: "vnc_connect", answer: null, release: "vnc_disconnect" },
    { type: "Web", channel: "web_session_create", answer: "late-web", release: "web_session_close" },
  ] as const;

  /** The id the main process knows the session by: its answer, or for VNC the one the dialog sent. */
  const sessionIdOf = (channel: string, answer: string | null) =>
    answer ?? (invoke.mock.calls.find((c) => c[0] === channel)?.[1] as { sessionId: string }).sessionId;

  it.each(waitingConnects)("ends a $type session that connects after Cancel, and adds no tab", async ({ type, channel, answer, release }) => {
    const { onClose, cancel, answers } = await connectWaitingFor(channel, type);
    const sessionId = sessionIdOf(channel, answer);
    cancel();
    invoke.mockClear();

    await answers(answer);

    expect(useSessionStore.getState().sessions).toEqual([]);
    expect(invoke.mock.calls).toEqual([[release, { sessionId }]]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each(waitingConnects)("adds the $type tab and closes the dialog when it is still open", async ({ type, channel, answer, release }) => {
    const { onClose, answers } = await connectWaitingFor(channel, type);
    const sessionId = sessionIdOf(channel, answer);

    await answers(answer);

    expect(useSessionStore.getState().sessions).toEqual([expect.objectContaining({ id: sessionId, status: "connected" })]);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(invoke).not.toHaveBeenCalledWith(release, expect.anything());
  });

  it("stays silent when a connect fails after Cancel", async () => {
    const { onClose, cancel, fails } = await connectWaitingFor("ssh_session_create", "SSH");
    cancel();
    invoke.mockClear();

    await fails();

    expect(useSessionStore.getState().sessions).toEqual([]);
    expect(invoke).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("starts no SSH login when it is cancelled while the saved login's vault is looked up", async () => {
    let found!: () => void;
    const refreshOpenVaults = vi.fn(() => new Promise<void>((resolve) => (found = resolve)));
    useVaultStore.setState({ openVaults: [], activeVaultId: null, refreshOpenVaults });
    // Set apart: with no vault reported, the line above derives a locked state.
    useVaultStore.setState({ isUnlocked: true });
    useSessionStore.getState().clearAll();
    render(<OpenDialog onClose={() => {}} />, { reactStrictMode: true });
    fireEvent.change(screen.getByLabelText("Host"), { target: { value: "10.0.0.1" } });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "c1" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(refreshOpenVaults).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await act(async () => found());

    expect(sshArgs()).toBeUndefined();
    expect(useSessionStore.getState().sessions).toEqual([]);
  });

  it("closes on Escape and its close button, not on a scrim click (3.12.1)", () => {
    const onClose = vi.fn();
    render(<QuickConnect onClose={onClose} />);
    clickScrim();
    expect(onClose).not.toHaveBeenCalled();
    pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(closeButton() as HTMLButtonElement);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("closes only the password generator on Escape when it is open above", () => {
    const onClose = vi.fn();
    render(<QuickConnect onClose={onClose} />);
    fireEvent.click(screen.getByTitle("Password generator"));
    expect(topPanel().querySelector("h2")).toHaveTextContent("Password generator");
    pressEscape();
    expect(onClose).not.toHaveBeenCalled();
    expect(topPanel().querySelector("h2")).toHaveTextContent("Quick Connect");
  });
});
