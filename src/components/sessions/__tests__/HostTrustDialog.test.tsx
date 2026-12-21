import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const listeners = new Map<string, (event: { payload: unknown }) => void>();
vi.mock("../../../lib/electron", () => ({
  invoke: vi.fn(async (cmd: string) => (cmd === "host_trust_list_pending" ? [] : true)),
  listenSync: vi.fn((event: string, handler: (event: { payload: unknown }) => void) => {
    listeners.set(event, handler);
    return () => listeners.delete(event);
  }),
}));

const { invoke } = await import("../../../lib/electron");
const { default: HostTrustDialog, TRUST_PROMPT_EVENT, TRUST_PROMPT_RESOLVED_EVENT } = await import("../HostTrustDialog");

const NEW_SSH = {
  request_id: "q1",
  protocol: "ssh",
  kind: "new",
  hop: "target",
  host: "web-01.example",
  port: 22,
  connection_name: "Web server",
  fingerprint: "SHA256:CxiSOQZPidrPbPSfQ0yuEtkoeSZcKjvloMaDy/CbxCc",
  description: "ssh-ed25519",
  certificate: null,
  previous: null,
};

const CHANGED_RDP = {
  ...NEW_SSH,
  request_id: "q2",
  protocol: "rdp",
  kind: "changed",
  host: "desk.example",
  port: 3389,
  fingerprint: "AA:BB",
  description: "CN=desk.example",
  certificate: {
    issuer: "CN=Corp CA",
    self_signed: false,
    valid_from: "2020-06-15T12:00:00.000Z",
    valid_to: "2021-06-15T12:00:00.000Z",
    problems: ["other_name", "expired"],
  },
  previous: { fingerprint: "CC:DD", description: "CN=desk.example", trusted_at: "2026-01-02T00:00:00.000Z" },
};

function ask(question: unknown) {
  act(() => listeners.get(TRUST_PROMPT_EVENT)!({ payload: question }));
}

beforeEach(() => {
  listeners.clear();
  vi.mocked(invoke).mockClear();
});

describe("HostTrustDialog", () => {
  it("shows a new SSH host key with its fingerprint and sends Always trust", async () => {
    render(<HostTrustDialog />);
    ask(NEW_SSH);
    expect(screen.getByText("Trust this host key?")).toBeTruthy();
    expect(screen.getByText(NEW_SSH.fingerprint)).toBeTruthy();
    expect(screen.getByText("ssh-ed25519")).toBeTruthy();
    expect(screen.getByText(/Conduit has no trusted host key for/).textContent).toBe(
      "Conduit has no trusted host key for web-01.example:22 (Web server) on this device yet.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Always trust" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("host_trust_respond", { request_id: "q1", answer: "always" }));
    await waitFor(() => expect(screen.queryByText("Trust this host key?")).toBeNull());
  });

  it("warns about a changed certificate, shows both fingerprints, and cancels by default", async () => {
    render(<HostTrustDialog />);
    ask(CHANGED_RDP);
    expect(screen.getByText("The certificate changed")).toBeTruthy();
    expect(screen.getByText("AA:BB")).toBeTruthy();
    expect(screen.getByText("CC:DD")).toBeTruthy();
    expect(screen.getByText("New SHA-256 fingerprint")).toBeTruthy();
    expect(screen.getByText("Trusted SHA-256 fingerprint")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Trust the new one" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("host_trust_respond", { request_id: "q2", answer: "cancel" }));
  });

  it("says who issued a certificate, when it is valid and what is wrong with it", () => {
    render(<HostTrustDialog />);
    ask(CHANGED_RDP);
    expect(screen.getByText("CN=desk.example")).toBeTruthy();
    expect(screen.getByText("CN=Corp CA")).toBeTruthy();
    expect(screen.getByText(/2020.* to .*2021/)).toBeTruthy();
    expect(screen.getByText(/issued to a name other than desk\.example/)).toBeTruthy();
    expect(screen.getByText("It has expired.")).toBeTruthy();
  });

  it("shows hidden characters in a name the server picked, below the fingerprint", () => {
    render(<HostTrustDialog />);
    ask({ ...CHANGED_RDP, description: "CN=desk\u202Eelpmaxe" });
    const name = screen.getByText(/CN=desk/);
    expect(name.textContent).not.toContain("\u202E");
    expect(screen.getByText("AA:BB").compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("closes a question the main process ended", () => {
    render(<HostTrustDialog />);
    ask(NEW_SSH);
    act(() => listeners.get(TRUST_PROMPT_RESOLVED_EVENT)!({ payload: { request_id: "q1" } }));
    expect(screen.queryByText("Trust this host key?")).toBeNull();
  });
  it("leaves out a question that timed out while the waiting list was on its way", async () => {
    let land!: () => void;
    vi.mocked(invoke).mockImplementationOnce((cmd: string) =>
      cmd === "host_trust_list_pending" ? new Promise((resolve) => (land = () => resolve([NEW_SSH]))) : Promise.resolve(true),
    );
    render(<HostTrustDialog />);
    act(() => listeners.get(TRUST_PROMPT_RESOLVED_EVENT)!({ payload: { request_id: NEW_SSH.request_id } }));
    await act(async () => land());
    expect(screen.queryByText("Trust this host key?")).toBeNull();
  });
});
