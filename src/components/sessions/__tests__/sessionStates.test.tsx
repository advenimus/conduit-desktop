import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

const invoke = vi.hoisted(() => vi.fn(async (_cmd: string, _args?: unknown): Promise<unknown> => null));

vi.mock("../../../lib/electron", () => ({
  invoke,
  listen: vi.fn(async () => () => undefined),
  listenSync: vi.fn(() => () => undefined),
}));

vi.mock("../../../hooks/useRemoteClipboard", () => ({ useRemoteClipboard: () => undefined }));

import ConnectionError from "../ConnectionError";
import RdpView from "../RdpView";
import WebCertWarning from "../web/WebCertWarning";
import { SessionConnecting, SessionError } from "../SessionStates";
import SessionStatusDot from "../SessionStatusDot";
import { resetPanelSettings, setAddressOnRight } from "../../vault-panel/panelSettings";
import { useEntryStore } from "../../../stores/entryStore";
import { useSessionStore, type Session } from "../../../stores/sessionStore";

const LEGACY = ".bg-canvas, .bg-panel, .bg-raised, .text-red-400, .bg-conduit-600, .animate-spin.border-b-2";

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(null);
});

describe("ConnectionError (restyle)", () => {
  async function setup(props: Partial<Parameters<typeof ConnectionError>[0]> = {}) {
    const reconnectSession = vi.fn(async () => undefined);
    const closeSession = vi.fn(async () => undefined);
    useEntryStore.setState({ reconnectSession } as never);
    useSessionStore.setState({ closeSession } as never);
    const view = render(<ConnectionError sessionId="s1" entryId="e1" error="boom" sessionType="ssh" {...props} />);
    await act(async () => undefined);
    return { ...view, reconnectSession, closeSession };
  }

  it("sits on the sheet with a red mark and title and no legacy classes", async () => {
    const { container } = await setup();
    expect(container.firstElementChild).toHaveClass("bg-sheet");
    const title = screen.getByText("Connection error");
    expect(title).toHaveClass("text-danger");
    expect(title.querySelector("svg")).not.toBeNull();
    expect(container.querySelector(LEGACY)).toBeNull();
  });

  it("keeps Reconnect (primary) then Close, and each still calls its store action", async () => {
    const { container, reconnectSession, closeSession } = await setup();
    const buttons = [...container.querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["Reconnect", "Close"]);
    expect(buttons[0]).toHaveClass("bg-btn-primary");
    fireEvent.click(buttons[0]);
    fireEvent.click(buttons[1]);
    expect(reconnectSession).toHaveBeenCalledWith("s1");
    expect(closeSession).toHaveBeenCalledWith("s1");
  });

  it("leaves Reconnect out without an entry", async () => {
    const { container } = await setup({ entryId: undefined });
    expect([...container.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Close"]);
  });

  it("shows the local network block as a warning callout with Open settings", async () => {
    invoke.mockImplementation(async (cmd: string) => (cmd === "local_network_status" ? "denied" : null));
    const { container } = await setup({ error: "connect EHOSTUNREACH 192.168.1.10:22" });
    const title = screen.getByText("macOS is blocking local network access");
    expect(title.closest(".bg-waiting")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open settings" }));
    expect(invoke).toHaveBeenCalledWith("open_local_network_settings");
    expect(container.querySelector(".bg-yellow-500\\/10, .text-yellow-300")).toBeNull();
  });

  it("shows the technical line under friendlier words, to select and copy", async () => {
    await setup({ error: "connect ECONNREFUSED 10.0.10.2:22" });
    expect(screen.getByText("Connection refused. The service may not be running on this port.")).toBeInTheDocument();
    expect(screen.getByText("connect ECONNREFUSED 10.0.10.2:22")).toHaveClass("allow-select", "font-mono");
  });

  it("never blames macOS for a sign-in failure, even when the permission check says denied", async () => {
    invoke.mockImplementation(async (cmd: string) => (cmd === "local_network_status" ? "denied" : null));
    await setup({ error: "All configured authentication methods failed" });
    expect(screen.queryByText("macOS is blocking local network access")).toBeNull();
    expect(invoke).not.toHaveBeenCalledWith("local_network_status");
  });
});

describe("whose session a page is about", () => {
  const ENTRY = { id: "e1", name: "api-01", entry_type: "ssh", host: "10.0.10.12", username: null, icon: null, color: null };
  const openTab = (over: Partial<Session> = {}) =>
    useSessionStore.setState({ sessions: [{ id: "s1", type: "ssh", title: "deploy@api-01: ~", status: "connecting", entryId: "e1", vaultId: null, ...over }] });
  const line = (container: HTMLElement) => container.querySelector("[data-connecting]");

  beforeEach(() => {
    useEntryStore.setState({ entries: [ENTRY] as never, byVault: {} });
    setAddressOnRight(true);
  });

  afterEach(() => {
    useSessionStore.setState({ sessions: [] });
    useEntryStore.setState({ entries: [], byVault: {} });
    resetPanelSettings();
  });

  it("names the entry, its address and what is going on, with the line around its chip", () => {
    openTab();
    const { container } = render(<SessionConnecting sessionId="s1" />);
    expect(container.firstElementChild).toHaveClass("bg-sheet");
    expect(container.textContent).toBe("api-0110.0.10.12Connecting to api-01...");
    expect(line(container)).not.toBeNull();
  });

  it("says when it is connecting again", () => {
    openTab({ metadata: { reconnecting: true } });
    render(<SessionConnecting sessionId="s1" />);
    expect(screen.getByText("Reconnecting to api-01...")).toBeInTheDocument();
  });

  it("keeps the address to itself for a person who hides addresses", () => {
    setAddressOnRight(false);
    openTab();
    const { container } = render(<SessionConnecting sessionId="s1" />);
    expect(container.textContent).toBe("api-01Connecting to api-01...");
  });

  it("takes the entry from the session's own vault", () => {
    useEntryStore.setState({ byVault: { "v-2": { entries: [{ ...ENTRY, name: "api-01 in Berlin" }], hiddenEntries: [], folders: [] } } as never });
    openTab({ vaultId: "v-2" });
    render(<SessionConnecting sessionId="s1" />);
    expect(screen.getByText("Connecting to api-01 in Berlin...")).toBeInTheDocument();
  });

  it("goes by the tab's name without an entry, which for a quick connection is the address", () => {
    openTab({ type: "rdp", title: "192.168.4.20", entryId: undefined });
    const { container } = render(<SessionConnecting sessionId="s1" />);
    expect(container.textContent).toBe("192.168.4.20Connecting to 192.168.4.20...");
    expect(container.querySelector(".text-entry-rdp")).not.toBeNull();
  });

  it("stands still on an error, and stays see-through when asked, over a web page's frozen picture", () => {
    openTab({ status: "disconnected" });
    const { container } = render(<SessionError sessionId="s1" surface={false} title="Failed to load web session" message="x" />);
    expect(container.firstElementChild).not.toHaveClass("bg-sheet");
    expect(line(container)).toBeNull();
  });
});

describe("SessionStatusDot", () => {
  const command = { type: "command", status: "disconnected" } as const;

  it("has no red mark for a command that ran to its end, and says why for one that failed", () => {
    const { container, rerender } = render(<SessionStatusDot session={command} />);
    expect(container.firstElementChild).toHaveAttribute("data-cv-state", "idle");
    expect(container.firstElementChild).toHaveAttribute("title", "Finished");
    rerender(<SessionStatusDot session={{ ...command, error: "Exited (3)" }} />);
    expect(container.firstElementChild).toHaveAttribute("data-cv-state", "disconnected");
    expect(container.firstElementChild).toHaveAttribute("title", "Disconnected: Exited (3)");
  });

  it("marks any other session that dropped", () => {
    const { container } = render(<SessionStatusDot session={{ type: "ssh", status: "disconnected" }} />);
    expect(container.firstElementChild).toHaveAttribute("data-cv-state", "disconnected");
  });
});

describe("RdpView states (restyle)", () => {
  const base = { sessionId: "r1", width: 800, height: 600 };

  it("connecting names the session, and reconnecting says what it waits for", () => {
    useSessionStore.setState({ sessions: [{ id: "r1", type: "rdp", title: "DC-01", status: "connecting" }] });
    const { container, rerender } = render(<RdpView {...base} status="connecting" />);
    expect(container.textContent).toBe("DC-01Connecting to DC-01...");
    expect(container.firstElementChild).toHaveClass("bg-sheet");
    rerender(<RdpView {...base} status="connecting" reconnecting />);
    expect(container.textContent).toBe("DC-01Reconnecting...Waiting for server to release previous session");
    expect(container.querySelector(LEGACY)).toBeNull();
  });

  it("names the gateway while connecting through one", () => {
    useSessionStore.setState({
      sessions: [{
        id: "r1", type: "rdp", title: "app", status: "connecting",
        metadata: { gatewayId: "g1", gatewayName: "Office gateway", gatewayHost: "gw.example.com" },
      }],
    });
    const { container, rerender } = render(<RdpView {...base} status="connecting" />);
    expect(container.textContent).toBe("appConnecting through gateway Office gatewaygw.example.com");
    rerender(<RdpView {...base} status="connecting" reconnecting />);
    expect(container.textContent).toBe("appReconnecting...Waiting for server to release previous session");
    useSessionStore.setState({ sessions: [] });
  });

  it("explains a gateway login failure for a session that used a gateway", () => {
    useSessionStore.setState({
      sessions: [{ id: "r1", type: "rdp", title: "app", status: "disconnected", metadata: { gatewayId: "g1", gatewayName: "Office gateway", gatewayHost: "gw.example.com" } }],
    });
    render(<RdpView {...base} status="disconnected" connectionError="Access denied. [rdp-error code=0x00020016 phase=gateway]" />);
    expect(screen.getByText(/The gateway did not accept the login/)).toBeInTheDocument();
    expect(screen.getByText("Access denied.")).toBeInTheDocument();
    expect(screen.queryByText(/rdp-error/)).toBeNull();
    useSessionStore.setState({ sessions: [] });
  });

  it("does not blame the gateway when the computer behind it denied access", () => {
    useSessionStore.setState({
      sessions: [{ id: "r1", type: "rdp", title: "app", status: "disconnected", metadata: { gatewayId: "g1", gatewayName: "Office gateway", gatewayHost: "gw.example.com" } }],
    });
    render(<RdpView {...base} status="disconnected" connectionError="Access denied. [rdp-error code=0x00020016 phase=target]" />);
    expect(screen.queryByText(/gateway/i)).toBeNull();
    expect(screen.getByText("Access denied.")).toBeInTheDocument();
    useSessionStore.setState({ sessions: [] });
  });

  it("the error state is the same page as for every other kind, with Reconnect and Close", () => {
    const onClose = vi.fn();
    const { container } = render(<RdpView {...base} entryId="e1" status="disconnected" connectionError="raw failure" onClose={onClose} />);
    expect(screen.getByText("Connection error")).toHaveClass("text-danger");
    expect(screen.getByRole("button", { name: "Reconnect" })).toHaveClass("bg-btn-primary");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
    expect(container.querySelector(LEGACY)).toBeNull();
  });

  it("says Session disconnected for a session the server ended without a reason", () => {
    render(<RdpView {...base} status="disconnected" connectionError={null} />);
    expect(screen.getByText("Session disconnected")).toBeInTheDocument();
  });

  it("the external FreeRDP state keeps Disconnect", () => {
    const onClose = vi.fn();
    render(<RdpView {...base} rdpMode="xfreerdp" onClose={onClose} />);
    expect(screen.getByText("RDP session open in its own window")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("the live canvas container is on the sheet and keeps its keyboard hook", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const { container } = render(<RdpView {...base} />);
    const root = container.querySelector("[data-session-keyboard]")!;
    expect(root).toHaveClass("bg-sheet");
    expect(root).toHaveAttribute("tabindex", "0");
  });
});

describe("WebCertWarning", () => {
  it("keeps every text and Proceed anyway on primitives", () => {
    const onProceed = vi.fn();
    const { container } = render(
      <WebCertWarning sessionId="s1" certWarning={{ id: "w1", url: "https://x", error: "ERR_CERT", issuer: "Me", subject: "x" }} onProceed={onProceed} />,
    );
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Your connection is not private");
    expect([...container.querySelectorAll("dl > div")].map((fact) => fact.textContent)).toEqual(["ErrorERR_CERT", "IssuerMe", "Subjectx"]);
    expect(container.textContent).toContain('enable "Ignore certificate errors" in the entry settings.');
    fireEvent.click(screen.getByRole("button", { name: "Proceed anyway" }));
    expect(onProceed).toHaveBeenCalled();
    expect(container.querySelector(".bg-panel, .bg-yellow-600, .text-yellow-500")).toBeNull();
  });
});
