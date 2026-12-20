import { beforeEach, describe, expect, it } from "vitest";
import { openDashboardForEntry } from "../openDashboard";
import { useSessionStore } from "../../stores/sessionStore";
import { useEntryStore } from "../../stores/entryStore";
import { entryInfoSessionId } from "../dashboardSessions";

beforeEach(() => {
  useSessionStore.getState().clearAll();
  useEntryStore.setState({ entries: [{ id: "e1", name: "web-01", entry_type: "ssh" }] as never });
});

describe("an entry's info tab", () => {
  it("is titled with the entry's name alone", () => {
    openDashboardForEntry("e1");
    const tab = useSessionStore.getState().sessions.find((s) => s.id === entryInfoSessionId("e1"));
    expect(tab?.title).toBe("web-01");
  });
});
