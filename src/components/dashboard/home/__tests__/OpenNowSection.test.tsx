import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useOpenSessionsStore, type OpenSession } from "../../../../stores/openSessionsStore";
import { copyEntryPassword } from "../../../../lib/entryLogin";
import { useSessionStore } from "../../../../stores/sessionStore";
import { entry } from "../../__tests__/fixtures";
import OpenNowSection from "../OpenNowSection";
import { showOpenSession } from "../../../../lib/showSession";
import { seedHomeStores } from "./homeTestStores";

vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});
vi.mock("../../../chat/SessionPreview", () => ({
  default: (props: { sessionId: string; connectionType: string; form: string; connecting: boolean }) => <i data-testid="picture">{JSON.stringify(props)}</i>,
}));
vi.mock("../../../../lib/entryLogin", async (original) => ({ ...(await original<typeof import("../../../../lib/entryLogin")>()), copyEntryPassword: vi.fn() }));
vi.mock("../../../../lib/showSession", async (original) => ({ ...(await original<typeof import("../../../../lib/showSession")>()), showOpenSession: vi.fn() }));

const ENTRIES = Array.from({ length: 6 }, (_, i) => entry({ id: `e${i}`, name: `host-${i}`, entry_type: "ssh" }));
const opened = (n: number, over: Partial<OpenSession> = {}): OpenSession => ({
  sessionId: `s${n}`, name: `host-${n}`, connectionType: "ssh", vault: { kind: "personal", vaultId: "L1" }, entryId: `e${n}`, openedBy: { kind: "manual" }, takenOver: false, ...over,
});
const show = (sessions: OpenSession[]) => {
  seedHomeStores({ entries: ENTRIES });
  useOpenSessionsStore.setState({ sessions });
  return render(<OpenNowSection />);
};
const names = () => [...document.querySelectorAll("[data-cv-home-open] [data-home-name]")].map((n) => n.textContent);

beforeEach(() => {
  vi.mocked(showOpenSession).mockClear();
  useOpenSessionsStore.setState({ sessions: [] });
});

describe("OpenNowSection", () => {
  it("is not there while nothing is open", () => {
    expect(show([]).container).toBeEmptyDOMElement();
  });

  it("has a card for each session, newest first, with who uses it and its picture", () => {
    show([opened(0), opened(1, { openedBy: { kind: "chat", chatId: "c", name: "The shop" } })]);
    expect(screen.getByRole("heading", { level: 3, name: "Open now" }).closest("section")).toHaveAttribute("data-cv-home-section", "Open now");
    expect(screen.getByRole("button", { name: /host-1.*A chat is driving/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /host-0.*Opened by you/ })).toBeInTheDocument();
    expect(names()).toEqual(["host-1", "host-0"]);
    expect(JSON.parse(screen.getAllByTestId("picture")[0].textContent!)).toEqual({ sessionId: "s1", connectionType: "ssh", form: "card", connecting: false });
    expect(document.querySelector("[data-home-vault]")).toBeNull();
  });

  it("brings the session forward on a click", () => {
    show([opened(0)]);
    fireEvent.click(screen.getByRole("button", { name: /host-0/ }));
    expect(showOpenSession).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "s0" }));
  });

  it("offers the entry's password and info beside the card, as its row did, and nothing for a session of no entry", () => {
    show([opened(0)]);
    fireEvent.click(screen.getByRole("button", { name: "Copy password" }));
    expect(copyEntryPassword).toHaveBeenCalledWith("e0", "L1");
    expect(screen.getByRole("button", { name: "View info" })).toBeInTheDocument();
    expect(showOpenSession).not.toHaveBeenCalled();
    act(() => useOpenSessionsStore.setState({ sessions: [opened(9, { name: "Terminal", connectionType: "local_shell", vault: null, entryId: null })] }));
    expect(screen.queryByRole("button", { name: "Copy password" })).toBeNull();
  });

  it("shows four, then all, then four again", () => {
    show(ENTRIES.map((_, i) => opened(i)));
    expect(names()).toEqual(["host-5", "host-4", "host-3", "host-2"]);
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(names()).toHaveLength(6);
    fireEvent.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(names()).toHaveLength(4);
  });

  it("offers no more when there are only four", () => {
    show([0, 1, 2, 3].map((i) => opened(i)));
    expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
  });

  it("has the amber dot while connecting, then the green one", () => {
    show([]);
    act(() => useSessionStore.setState({ sessions: [{ id: "t", type: "ssh", title: "host-0", status: "connecting", entryId: "e0", vaultId: "L1" }] }));
    expect(document.querySelector("[data-cv-state]")).toHaveAttribute("data-cv-state", "connecting");
    expect(document.querySelector("[data-cv-state]")).toHaveAttribute("title", "Connecting...");
    act(() => useSessionStore.setState({ sessions: [{ id: "s0", type: "ssh", title: "host-0", status: "connected", entryId: "e0", vaultId: "L1" }] }));
    act(() => useOpenSessionsStore.setState({ sessions: [opened(0)] }));
    expect(document.querySelector("[data-cv-state]")).toHaveAttribute("data-cv-state", "connected");
  });

  it("names a web page opened by its address by the host alone, and any other session as its tab does", () => {
    const page = (n: number, name: string, entryId: string | null = null) => opened(n, { name, connectionType: "web", vault: null, entryId });
    show([page(0, "https://router.example/login?next=1"), page(1, "Router page"), opened(2, { name: "10.0.0.9", vault: null, entryId: null })]);
    expect(names()).toEqual(["10.0.0.9", "Router page", "router.example"]);
  });

  it("names the vault when several are open, and draws a shell of no entry as a plain terminal", () => {
    seedHomeStores({ vaults: [{ id: "L1", name: "Work", entries: ENTRIES }, { id: "L2", name: "Lab", entries: [] }] });
    useOpenSessionsStore.setState({ sessions: [opened(0), opened(9, { name: "Terminal", connectionType: "local_shell", vault: null, entryId: null })] });
    render(<OpenNowSection />);
    expect(screen.getByRole("button", { name: /host-0/ })).toHaveTextContent("Opened by you · Work");
    expect(screen.getByRole("button", { name: /Terminal/ }).textContent).not.toMatch(/Work|Lab/);
    expect(screen.getByRole("button", { name: /Terminal/ }).querySelector("svg")).toHaveClass("text-ink-muted");
  });
});
