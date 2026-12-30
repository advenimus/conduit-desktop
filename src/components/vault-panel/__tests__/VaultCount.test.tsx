import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import VaultCount from "../VaultCount";
import { useOpenSessionsStore } from "../../../stores/openSessionsStore";

const session = (sessionId: string, entryId: string, vaultId = "v1") => ({ sessionId, name: entryId, connectionType: "ssh", vault: { vaultId, name: "Acme" }, entryId, openedBy: { kind: "manual" }, takenOver: false });
const open = (...sessions: ReturnType<typeof session>[]) => act(() => useOpenSessionsStore.setState({ sessions } as never));
const words = (entries: number | null) => render(<VaultCount vaultId="v1" entries={entries} />).container.textContent;

afterEach(() => {
  cleanup();
  open();
});

describe("the counts under a vault's name", () => {
  it("counts the entries, and the open ones only while something is open", () => {
    expect(words(19)).toBe("19 entries");
    cleanup();
    open(session("s1", "e1"), session("s2", "e2"), session("s3", "e9", "other vault"));
    expect(words(19)).toBe("19 entries, 2 open");
  });

  it("says one entry and no entries in words that fit", () => {
    expect(words(1)).toBe("1 entry");
    cleanup();
    expect(words(0)).toBe("0 entries");
  });

  it("keeps its line, and claims nothing, while the entries are still being read", () => {
    expect(words(null)).toBe("\u00a0");
  });
});
