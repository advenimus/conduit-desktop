import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import RemotesTab from "../RemotesTab";
import type { PairingView } from "../../../../lib/pairing";

const invoke = vi.fn();
let push: ((view: PairingView) => void) | null = null;
vi.mock("../../../../lib/electron", () => ({
  invoke: (...args: unknown[]) => invoke(...args),
  listenSync: (_event: string, handler: (e: { payload: PairingView }) => void) => {
    push = (view) => handler({ payload: view });
    return () => {
      push = null;
    };
  },
}));
vi.mock("../../../../stores/authStore", () => ({
  useAuthStore: (pick: (s: { user: { email: string } }) => unknown) => pick({ user: { email: "sam@example.test" } }),
}));

const QR = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h1v1H0z"/></svg>';

function send(view: PairingView) {
  act(() => push!(view));
}

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "pairing_start") return { phase: "showing", qrSvg: QR, expiresAt: Date.now() + 272_000 };
    return { phase: "idle" };
  });
});

describe("Settings, Remotes", () => {
  it("explains what a remote is and offers to pair one", () => {
    render(<RemotesTab />);
    expect(screen.getByText("A paired remote can read and answer this computer's chats.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pair a remote" })).toBeTruthy();
  });

  it("shows the QR code as a picture with the account and the time left, and cancels when closed", async () => {
    render(<RemotesTab />);
    fireEvent.click(screen.getByRole("button", { name: "Pair a remote" }));
    const img = (await screen.findByRole("img", { name: "Pairing code to scan with Conduit on your phone" })) as HTMLImageElement;
    expect(img.src.startsWith("data:image/svg+xml,")).toBe(true);
    expect(screen.getByText(/Signed in as sam@example\.test\. The code expires in 4:3\d\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(invoke).toHaveBeenCalledWith("pairing_cancel");
  });

  it("asks to check the code, and sends the user's answer", async () => {
    render(<RemotesTab />);
    fireEvent.click(screen.getByRole("button", { name: "Pair a remote" }));
    await screen.findByRole("img");
    send({ phase: "comparing", code: "418 207", remoteName: "Sam's iPhone", hostConfirmed: false });
    expect(screen.getByText("418 207")).toBeTruthy();
    expect(screen.getByText("Does Sam's iPhone show the same code?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Codes match" }));
    expect(invoke).toHaveBeenCalledWith("pairing_confirm", { match: true });
    send({ phase: "comparing", code: "418 207", remoteName: "Sam's iPhone", hostConfirmed: true });
    expect(screen.getByText("Waiting for your phone to confirm the code too.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Codes match" })).toBeNull();
  });

  it("stops when the codes differ", async () => {
    render(<RemotesTab />);
    fireEvent.click(screen.getByRole("button", { name: "Pair a remote" }));
    await screen.findByRole("img");
    send({ phase: "comparing", code: "418 207", remoteName: null, hostConfirmed: false });
    expect(screen.getByText("Does your phone show the same code?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "They differ" }));
    expect(invoke).toHaveBeenCalledWith("pairing_confirm", { match: false });
  });

  it("says when the phone is paired, and closing then cancels nothing", async () => {
    render(<RemotesTab />);
    fireEvent.click(screen.getByRole("button", { name: "Pair a remote" }));
    await screen.findByRole("img");
    send({ phase: "paired", remoteName: "Sam's iPhone" });
    expect(screen.getByText("Sam's iPhone is paired")).toBeTruthy();
    expect(screen.getByText(/never sees passwords and cannot take over a session/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(invoke).not.toHaveBeenCalledWith("pairing_cancel");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows why pairing stopped and lets the user start again", async () => {
    render(<RemotesTab />);
    fireEvent.click(screen.getByRole("button", { name: "Pair a remote" }));
    await screen.findByRole("img");
    send({ phase: "failed", reason: "expired", message: "The code expired. Start again for a new one." });
    expect(screen.getByText("The code expired. Start again for a new one.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start again" }));
    expect(invoke.mock.calls.filter(([cmd]) => cmd === "pairing_start")).toHaveLength(2);
  });

  it("shows a refusal at the start, such as no safe key store", async () => {
    invoke.mockImplementation(async () => ({ phase: "failed", reason: "key-store", message: "This computer's key store can't keep pairing keys safe, so Conduit can't pair a phone here." }));
    render(<RemotesTab />);
    fireEvent.click(screen.getByRole("button", { name: "Pair a remote" }));
    expect(await screen.findByText(/key store can't keep pairing keys safe/)).toBeTruthy();
  });
});
