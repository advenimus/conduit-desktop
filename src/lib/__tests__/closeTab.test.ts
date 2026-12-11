import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});

import { closeActiveTab } from "../closeTab";
import { CHAT_SESSION_ID } from "../dashboardSessions";
import { focusSession } from "../focusSession";
import { useLayoutStore } from "../../stores/layoutStore";
import { useSessionStore, type Session } from "../../stores/sessionStore";

const SHELL: Session = { id: "s-shell", type: "local_shell", title: "Terminal", status: "connected" };
const CHAT: Session = { id: CHAT_SESSION_ID, type: "chat", title: "Chat", status: "connected" };

beforeEach(() => {
  useSessionStore.getState().clearAll();
  useLayoutStore.getState().resetLayout();
});

describe("closing the open tab", () => {
  it("is false with no tab open", () => {
    expect(closeActiveTab()).toBe(false);
  });

  it("leaves a pinned tab alone", () => {
    useSessionStore.getState().addSession(CHAT);
    focusSession(CHAT.id);
    expect(closeActiveTab()).toBe(false);
    expect(useSessionStore.getState().sessions.map((s) => s.id)).toContain(CHAT.id);
  });

  it("closes the session of the open tab", () => {
    useSessionStore.getState().addSession(CHAT);
    useSessionStore.getState().addSession(SHELL);
    focusSession(SHELL.id);
    expect(closeActiveTab()).toBe(true);
  });
});
