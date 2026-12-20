import { describe, expect, it } from "vitest";
import { actionLabel, agentLabel, answeredByLabel, askedReason, chatLabel, dayLabel, groupByDay, timeLabel, whereLabel } from "../activityLabels";

describe("agent activity in plain words", () => {
  it("names what a tool did, and reads an unknown one from its name", () => {
    expect(actionLabel("terminal_execute")).toBe("Ran a command");
    expect(actionLabel("chat.send")).toBe("Sent a message");
    expect(actionLabel("brand_new_tool")).toBe("Brand new tool");
    expect(actionLabel("SomethingNew")).toBe("Something new");
  });

  it("writes a time with no leading zero on the hour, like the chat list", () => {
    expect(timeLabel(new Date(2026, 11, 15, 6, 10, 31).getTime())).not.toMatch(/^0/);
  });

  it("says why it asked", () => {
    expect(askedReason({ asked: null })).toBeNull();
    expect(askedReason({ asked: { kind: "always_ask", about: "reveal", mode: null } })).toMatch(/Showing a secret/);
    expect(askedReason({ asked: { kind: "normal", about: "tool_call", mode: "ask_for_changes" } })).toBe("The chat's Ask for changes mode asks before this kind of action.");
  });

  it("says who answered and how, naming Face ID only for a signed phone answer", () => {
    expect(answeredByLabel(null)).toBeNull();
    expect(answeredByLabel({ via: "window", phone: null, verified: false })).toBe("You, in Conduit");
    expect(answeredByLabel({ via: "phone", phone: "Pocket", verified: true })).toBe("You, on Pocket, with Face ID, Touch ID or the passcode");
    expect(answeredByLabel({ via: "phone", phone: "Pocket", verified: false })).toBe("You, on Pocket");
  });

  it("marks who acted", () => {
    expect(agentLabel({ agent: { caller: "outside", name: "Cursor", self_declared: true } })).toBe("Cursor (self-declared)");
    expect(agentLabel({ agent: { caller: "remote", name: "Pocket", self_declared: false } })).toBe("Pocket (paired phone)");
    expect(agentLabel({ agent: { caller: "conduit", name: "Claude", self_declared: false } })).toBe("Claude");
  });

  it("names the chat as it is now, else as it was, else as deleted", () => {
    expect(chatLabel({ chat_title: "Now", chat_name: "Then", chat_id: "c" })).toBe("Now");
    expect(chatLabel({ chat_title: null, chat_name: "Then", chat_id: "c" })).toBe("Then");
    expect(chatLabel({ chat_title: null, chat_name: null, chat_id: "c" })).toBe("A chat that was deleted");
    expect(chatLabel({ chat_title: null, chat_name: null, chat_id: null })).toBeNull();
  });

  it("names the asset and vault", () => {
    expect(whereLabel({ asset: { id: "e", name: "web-01", session_id: null }, vault: { id: "v", name: "Work", kind: "personal" } })).toBe("web-01, Work");
    expect(whereLabel({ asset: null, vault: null })).toBe("No vault open");
  });
});

describe("days", () => {
  const now = new Date(2026, 11, 13, 15, 0).getTime();

  it("reads today and yesterday by name", () => {
    expect(dayLabel(new Date(2026, 11, 13, 0, 1).getTime(), now)).toBe("Today");
    expect(dayLabel(new Date(2026, 11, 12, 23, 59).getTime(), now)).toBe("Yesterday");
    expect(dayLabel(new Date(2026, 11, 1).getTime(), now)).not.toMatch(/2026/);
    expect(dayLabel(new Date(2025, 11, 1).getTime(), now)).toMatch(/2025/);
  });

  it("groups newest-first records by day", () => {
    const at = (d: number, h: number) => ({ at: new Date(2026, 11, d, h).getTime() });
    expect(groupByDay([at(13, 9), at(13, 8), at(12, 22), at(10, 1)]).map((g) => g.items.length)).toEqual([2, 1, 1]);
  });
});
