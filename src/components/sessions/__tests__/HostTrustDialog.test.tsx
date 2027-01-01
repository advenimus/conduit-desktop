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
    expect(screen.getByRole("button", { name: "Trust the new one" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("host_trust_respond", { request_id: "q2", answer: "cancel" }));
  });

  it("says when the old one was trusted, and leaves the date out when the saved one cannot be read", () => {
    const { unmount } = render(<HostTrustDialog />);
    ask({ ...CHANGED_RDP, previous: { ...CHANGED_RDP.previous, trusted_at: "2026-01-02T12:00:00.000Z" } });
    expect(document.body.textContent).toMatch(/is not the one you trusted on \S.*2026\. This happens/);
    unmount();
    render(<HostTrustDialog />);
    ask({ ...CHANGED_RDP, previous: { ...CHANGED_RDP.previous, trusted_at: "" } });
    expect(document.body.textContent).toContain("is not the one you trusted. This happens");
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

it("a timeout cannot redirect a click to the next host, which can still be answered by keyboard", async () => {
  const place = vi.spyOn(HTMLButtonElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(30, 300, 100, 32));
  try {
    render(<HostTrustDialog />);
    ask(NEW_SSH);
    ask({ ...NEW_SSH, request_id: "next", host: "web-02.example" });
    act(() => listeners.get(TRUST_PROMPT_RESOLVED_EVENT)!({ payload: { request_id: "q1" } }));
    const trust = screen.getByRole("button", { name: "Always trust" });
    fireEvent.click(trust, { detail: 1 });
    expect(invoke).not.toHaveBeenCalledWith("host_trust_respond", expect.anything());
    await act(async () => void fireEvent.click(trust, { detail: 0 }));
    expect(invoke).toHaveBeenCalledWith("host_trust_respond", { request_id: "next", answer: "always" });
  } finally {
    place.mockRestore();
  }
});
