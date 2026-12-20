import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const newChat = vi.hoisted(() => vi.fn(async () => {}));
const ensurePinnedTabs = vi.hoisted(() => vi.fn());
const focusSession = vi.hoisted(() => vi.fn());
const info = vi.hoisted(() => vi.fn());

vi.mock("../../../lib/electron", () => ({ invoke: vi.fn(async () => ({})), listenSync: vi.fn(() => () => undefined) }));
vi.mock("../../../stores/chatStore", () => ({ useChatStore: { getState: () => ({ newChat }) } }));
vi.mock("../../../lib/openHome", () => ({ ensurePinnedTabs }));
vi.mock("../../../lib/focusSession", () => ({ focusSession }));
vi.mock("../../common/Toast", () => ({ toast: { info, success: vi.fn(), error: vi.fn() } }));

import MigrationBanner from "../MigrationBanner";
import { CHAT_SESSION_ID } from "../../../lib/dashboardSessions";
import type { EntryMeta } from "../../../types/entry";

const ENTRY = { id: "e-1", name: "web-01", notes: "# Overview\nNginx front end", config: {} } as unknown as EntryMeta;

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => {}) } });
});

describe("Ask the agent on the notes banner", () => {
  it("copies the prompt and opens a new chat in the Chat tab", async () => {
    render(<MigrationBanner entry={ENTRY} ownArticles={0} />);
    fireEvent.click(screen.getByRole("button", { name: "Ask the agent" }));
    await waitFor(() => expect(focusSession).toHaveBeenCalledWith(CHAT_SESSION_ID));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining('The notes on "web-01"'));
    expect(newChat).toHaveBeenCalledTimes(1);
    expect(ensurePinnedTabs).toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith("Prompt copied", "Paste it into the new chat.");
  });
});
