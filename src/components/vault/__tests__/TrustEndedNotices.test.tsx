import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import TrustEndedNotices from "../TrustEndedNotices";
import { isTrustEndedNotice, trustEndedReason, VAULT_TRUST_ENDED_EVENT } from "../trustEnded";
import { useVaultStore } from "../../../stores/vaultStore";
import { useTeamStore } from "../../../stores/teamStore";
import { toast } from "../../common/Toast";

vi.mock("../../common/Toast", () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));

const handlers = new Map<string, (payload: unknown) => void>();
const send = (payload: unknown) => handlers.get(VAULT_TRUST_ENDED_EVENT)?.(payload);

beforeEach(() => {
  handlers.clear();
  vi.mocked(toast.info).mockClear();
  window.electron = {
    platform: "darwin",
    invoke: vi.fn(),
    send: vi.fn(),
    on: vi.fn((channel: string, cb: (payload: unknown) => void) => {
      handlers.set(channel, cb);
      return () => handlers.delete(channel);
    }),
    removeListener: vi.fn(),
  };
  useVaultStore.setState({
    openVaults: [{ id: "L-lab", kind: "personal", name: null, teamId: null, path: "/v/lab.conduit", displayName: "Lab", unlocked: true, lockedReason: null }],
  });
  useTeamStore.setState({ teamVaults: [{ id: "tv-clinic", name: "Birchwood Clinic" }] } as never);
});

afterEach(cleanup);

const lab = { vaultId: "L-lab", kind: "personal", path: "/v/lab.conduit" };
const clinic = { vaultId: "tv-clinic", kind: "team", path: null };

describe("a vault whose trust ended by itself tells the user", () => {
  it("shows one notice per vault, naming it and the reason, until dismissed", () => {
    render(<TrustEndedNotices />);
    send({ cause: "unused", vaults: [lab, clinic] });
    expect(toast.info).toHaveBeenCalledTimes(2);
    expect(toast.info).toHaveBeenNthCalledWith(1, "Lab is no longer trusted", {
      message: "No agent used it for 30 days. Agents ask you to unlock it again.",
      persistent: true,
    });
    expect(toast.info).toHaveBeenNthCalledWith(2, "Birchwood Clinic is no longer trusted", {
      message: "No agent used it for 30 days. Agents ask you to unlock it again.",
      persistent: true,
    });
  });

  it("names a vault that is not open by its file", () => {
    render(<TrustEndedNotices />);
    send({ cause: "password-change", vaults: [{ vaultId: "L-gone", kind: "personal", path: "/v/Old servers.conduit" }] });
    expect(toast.info).toHaveBeenCalledWith("Old servers is no longer trusted", expect.objectContaining({ message: "Its master password changed. Agents ask you to unlock it again." }));
  });

  it("says the reason of each cause", () => {
    expect(trustEndedReason("unused")).toBe("No agent used it for 30 days.");
    expect(trustEndedReason("password-change")).toBe("Its master password changed.");
    expect(trustEndedReason("lost-rights")).toBe("Your team no longer allows agents to be trusted with it.");
    expect(trustEndedReason("sign-out")).toBe("A different Conduit account is signed in.");
  });

  it("ignores a payload that is not a trust-ended notice, and stops listening when it goes away", () => {
    const { unmount } = render(<TrustEndedNotices />);
    send({ cause: "bogus", vaults: [lab] });
    send({ cause: "unused" });
    send(null);
    expect(toast.info).not.toHaveBeenCalled();
    expect(isTrustEndedNotice({ cause: "unused", vaults: [] })).toBe(true);
    unmount();
    expect(handlers.has(VAULT_TRUST_ENDED_EVENT)).toBe(false);
  });
});
