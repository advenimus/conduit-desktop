import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

const startChatAboutAsset = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../../../lib/startChatAboutAsset", async (real) => ({ ...(await real<object>()), startChatAboutAsset }));

import ManualSessionBar from "../ManualSessionBar";
import { useOpenSessionsStore, type OpenSession } from "../../../stores/openSessionsStore";
import { useVaultStore } from "../../../stores/vaultStore";

const NAS: OpenSession = {
  sessionId: "s-nas", name: "nas-01", connectionType: "ssh",
  vault: { kind: "personal", vaultId: "lineage-1" }, entryId: "e-1", openedBy: { kind: "manual" }, takenOver: false,
};
const DC: OpenSession = {
  sessionId: "s-dc", name: "hd-dc01", connectionType: "rdp",
  vault: { kind: "team", vaultId: "tv-1" }, entryId: "e-2", openedBy: { kind: "external_agent", name: "Claude Code" }, takenOver: false,
};
const SHELL: OpenSession = {
  sessionId: "s-shell", name: "Terminal", connectionType: "local_shell", vault: null, entryId: null, openedBy: { kind: "manual" }, takenOver: false,
};

beforeEach(() => {
  startChatAboutAsset.mockClear();
  useOpenSessionsStore.setState({ sessions: [NAS, DC, SHELL] });
  useVaultStore.setState({
    openVaults: [
      { id: "lineage-1", kind: "personal", name: null, teamId: null, path: "/v/Work.conduit", unlocked: true, lockedReason: null },
      { id: "tv-1", kind: "team", name: "Birchwood Clinic", teamId: "org-1", unlocked: true, lockedReason: null },
    ],
  });
});

describe("the bar over a manual session", () => {
  it("says no chat owns it and starts a chat about its asset", () => {
    render(<ManualSessionBar sessionId="s-nas" />);
    expect(screen.getByText("Opened by you")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Start a chat about nas-01" }));
    expect(startChatAboutAsset).toHaveBeenCalledWith({ asset: { id: "e-1", name: "nas-01", type: "ssh" }, vault: { id: "lineage-1", name: "Work" } });
  });

  it("keeps the machine name whole and lets the meta give way first; the extras drop in a narrow pane", () => {
    const { container } = render(<ManualSessionBar sessionId="s-nas" />);
    const bar = container.querySelector("[data-cv-manual-session-bar]")!;
    expect(bar).toHaveClass("@container");
    expect(container.querySelector("[data-cv-session-name]")).toHaveClass("shrink-0", "max-w-3/5", "truncate");
    const meta = container.querySelector("[data-cv-session-meta]")!;
    expect(meta).toHaveClass("truncate");
    expect(meta).not.toHaveClass("shrink-0");
    expect(container.querySelector("[data-cv-session-opener]")).toHaveClass("hidden", "@lg:inline");
    const start = screen.getByRole("button", { name: "Start a chat about nas-01" });
    expect(start).toHaveAttribute("title", "Start a chat about nas-01");
    expect(start.querySelector("span.hidden")).toHaveClass("@xl:inline");
  });

  it("cuts a very long name in the button's words instead of running past the bar, after the meta gave way", () => {
    const name = "reporting-db-01.branch-office.acme.example";
    useOpenSessionsStore.setState({ sessions: [{ ...NAS, name }] });
    const { container } = render(<ManualSessionBar sessionId="s-nas" />);
    const start = screen.getByRole("button", { name: `Start a chat about ${name}` });
    expect(start).toHaveClass("min-w-0");
    expect(start).not.toHaveClass("shrink-0");
    expect(start).toHaveAttribute("title", `Start a chat about ${name}`);
    expect(within(start).getByText(`Start a chat about ${name}`)).toHaveClass("truncate", "min-w-0");
    expect(container.querySelector("[data-cv-session-meta]")).toHaveClass("shrink-9999");
  });

  it("is not over a session an agent opened, or one of no asset", () => {
    const { container } = render(<><ManualSessionBar sessionId="s-dc" /><ManualSessionBar sessionId="s-shell" /><ManualSessionBar sessionId="s-gone" /></>);
    expect(container).toBeEmptyDOMElement();
  });
});
